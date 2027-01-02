#!/usr/bin/env node
/**
 * QimmaDrive Web v9.6-web — Surgical PBR Material Polisher for the 8 Target Vehicles + Draco (quantizePosition: 14)
 *
 * Guarantees for ALL 8 cars (both Player .glb and Traffic _lod.glb):
 *   1. Matte black rubber tires (#181a1e, roughness 0.85, metallic 0.0, ZERO white/spotted textures!)
 *   2. fortuner_2021: clean matte black tires, crisp silver rims
 *   3. hilux_2026: matte black tires (#181a1e) + matte black front bumper & grille (#1e2024)
 *   4. l200_pickup: matte black tires (#181a1e) + crisp metallic rims
 *   5. rav4_trd: matte black tires (#181a1e, separating outer tire Rim_Mat_1 from alloy Rim_Mat_2/3)
 *   6. camry_xv70: strip dotted windshield Decals + clean dark PBR glass (#10151c, r=0.08, m=0.15, a=0.82) + matte black tires
 *   7. maybach_2022: matte black tires (#181a1e), calm gold/metallic paint (r=0.25), chrome rims/trim
 *   8. toyota_hilux_classic (تويوتا هايلكس أوف رود 4x4): desert sand beige Body_Paint (#d6c7a9, r=0.28),
 *      matte rough black offroad accessories (#1b1d21, r=0.78), matte black tires (#181a1e), dark metallic gray rims (#3a3f47), dark PBR glass
 *   9. corolla_2017: cleanly separated silver Body_Paint, dark PBR glass, matte black tires (#181a1e), chrome grille, natural lights!
 *  10. Draco compression (quantizePosition: 14), exact metric length, centered X/Z, minY = 0.000, SkinnedMesh = 0!
 */
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup,
  draco,
  flatten,
  join,
  normals,
  prune,
  simplify,
  textureCompress,
  transformMesh,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

await MeshoptDecoder.ready;
await MeshoptSimplifier.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
    'meshopt.decoder': MeshoptDecoder,
  });

const OUT_DIR = path.resolve('public/models/sketchfab');
const RAW_PROC = path.resolve('tmp_raw_cars/processed_tmp');

// sRGB hex -> linear [r, g, b, a]
function hexToLinear(hex, alpha = 1.0) {
  const s = hex.replace('#', '');
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const r = toLin(parseInt(s.slice(0, 2), 16) / 255);
  const g = toLin(parseInt(s.slice(2, 4), 16) / 255);
  const b = toLin(parseInt(s.slice(4, 6), 16) / 255);
  return [r, g, b, alpha];
}

// Exact v9.6 PBR Color Constants (linear)
const COL_TIRE = hexToLinear('#181a1e', 1.0);
const COL_GRILLE_MATTE = hexToLinear('#1e2024', 1.0);
const COL_OFFROAD_BLACK = hexToLinear('#1b1d21', 1.0);
const COL_DARK_RIM = hexToLinear('#3a3f47', 1.0);
const COL_SILVER_RIM = hexToLinear('#c2c8d0', 1.0);
const COL_GLASS_DARK = hexToLinear('#10151c', 0.82);
const COL_DESERT_BEIGE = hexToLinear('#d6c7a9', 1.0);
const COL_COROLLA_SILVER = hexToLinear('#cfd6df', 1.0);
const COL_MAYBACH_GOLD = hexToLinear('#c8ae74', 1.0);

function countTris(doc) {
  let t = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      t += idx ? Math.floor(idx.getCount() / 3) : pos ? Math.floor(pos.getCount() / 3) : 0;
    }
  }
  return t;
}

function computeBounds(doc) {
  const mn = [Infinity, Infinity, Infinity];
  const mx = [-Infinity, -Infinity, -Infinity];
  for (const n of doc.getRoot().listNodes()) {
    const m = n.getMesh();
    if (!m) continue;
    const mat = n.getWorldMatrix();
    for (const p of m.listPrimitives()) {
      const pos = p.getAttribute('POSITION');
      if (!pos) continue;
      for (let i = 0; i < pos.getCount(); i++) {
        const v = pos.getElement(i, [0, 0, 0]);
        const wx = mat[0] * v[0] + mat[4] * v[1] + mat[8] * v[2] + mat[12];
        const wy = mat[1] * v[0] + mat[5] * v[1] + mat[9] * v[2] + mat[13];
        const wz = mat[2] * v[0] + mat[6] * v[1] + mat[10] * v[2] + mat[14];
        if (wx < mn[0]) mn[0] = wx;
        if (wy < mn[1]) mn[1] = wy;
        if (wz < mn[2]) mn[2] = wz;
        if (wx > mx[0]) mx[0] = wx;
        if (wy > mx[1]) mx[1] = wy;
        if (wz > mx[2]) mx[2] = wz;
      }
    }
  }
  return { mn, mx };
}

function stripTexturesFromMat(m) {
  m.setBaseColorTexture(null);
  m.setMetallicRoughnessTexture(null);
  m.setNormalTexture(null);
  m.setOcclusionTexture(null);
  m.setEmissiveTexture(null);
}

function makeCleanMat(doc, name, rgba, metal, rough, emissive = [0, 0, 0], alpha = 'OPAQUE') {
  const m = doc.createMaterial(name);
  m.setBaseColorFactor(rgba);
  m.setMetallicFactor(metal);
  m.setRoughnessFactor(rough);
  if (emissive[0] || emissive[1] || emissive[2]) m.setEmissiveFactor(emissive);
  if (alpha !== 'OPAQUE') m.setAlphaMode(alpha);
  return m;
}

async function encodeDracoAndValidate(doc, outPath, isLod) {
  if (doc.getRoot().listTextures().length > 0) {
    await doc.transform(
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: isLod ? [512, 512] : [1024, 1024],
        quality: 84,
      })
    );
  }
  await doc.transform(
    draco({
      method: 'edgebreaker',
      encodeSpeed: 5,
      decodeSpeed: 5,
      quantizePosition: 14,
      quantizeNormal: 10,
      quantizeTexcoord: 12,
      quantizeColor: 8,
    }),
    prune()
  );
  await io.write(outPath, doc);

  const vdoc = await io.read(outPath);
  const vb = computeBounds(vdoc);
  const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
  console.log(
    `  [OK v9.6] ${path.basename(outPath).padEnd(28)} | W=${(vb.mx[0] - vb.mn[0]).toFixed(2)} H=${(vb.mx[1] - vb.mn[1]).toFixed(2)} L=${(vb.mx[2] - vb.mn[2]).toFixed(2)} minY=${vb.mn[1].toFixed(3)} | tris=${String(countTris(vdoc)).padStart(5)} | skins=${vdoc.getRoot().listSkins().length} | ${kb.padStart(6)} KB`
  );
}

// =========================================================================
// A) IN-PLACE PBR POLISH FOR ALREADY-NORMALIZED DRACO MODELS:
//    fortuner_2021, hilux_2026, l200_pickup, rav4_trd, camry_xv70
// =========================================================================
async function polishExistingDraco(slug, customizer) {
  for (const isLod of [false, true]) {
    const filePath = path.join(OUT_DIR, isLod ? `${slug}_lod.glb` : `${slug}.glb`);
    const doc = await io.read(filePath);
    customizer(doc, isLod);
    await doc.transform(dedup(), prune());
    await encodeDracoAndValidate(doc, filePath, isLod);
  }
}

// 1. fortuner_2021: Strip spotted texture on tires/decals -> matte black rubber #181a1e (r=0.85, m=0.0)
console.log('1) Polishing fortuner_2021...');
await polishExistingDraco('fortuner_2021', (doc) => {
  const tireMat = makeCleanMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
  const darkTrim = makeCleanMat(doc, 'Trim_Dark', COL_GRILLE_MATTE, 0.08, 0.72);
  const rimMat = makeCleanMat(doc, 'Rim_Mat', COL_SILVER_RIM, 0.85, 0.22);

  // Inspect Wheel_* nodes: primitives reaching y < 0.08m are rubber tires; inner spokes are Rim_Mat!
  for (const n of doc.getRoot().listNodes()) {
    const m = n.getMesh();
    if (!m) continue;
    const nnm = n.getName() || '';
    const isWheel = nnm.startsWith('Wheel_');
    const wm = n.getWorldMatrix();
    for (const p of m.listPrimitives()) {
      const mat = p.getMaterial();
      const mnm = (mat?.getName() || '').toLowerCase();
      if (isWheel) {
        const pos = p.getAttribute('POSITION');
        let minY = 99, maxY = -99;
        if (pos) {
          for (let i = 0; i < pos.getCount(); i++) {
            const v = pos.getElement(i, [0, 0, 0]);
            const wy = wm[1] * v[0] + wm[5] * v[1] + wm[9] * v[2] + wm[13];
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
          }
        }
        // Outer tire rubber touches ground (minY < 0.07) or has tire/black material
        if (mnm.includes('tire') || mnm.includes('black_metallic') || mnm.includes('decal') || (minY < 0.065 && maxY - minY > 0.60)) {
          p.setMaterial(tireMat);
        } else if (mnm.includes('rim')) {
          p.setMaterial(rimMat);
        }
      } else if (mnm.includes('tire')) {
        p.setMaterial(tireMat);
      } else if (mnm.includes('black_metallic') || mnm.includes('decal_int')) {
        p.setMaterial(darkTrim);
      }
    }
  }
  for (const mat of doc.getRoot().listMaterials()) {
    const nm = (mat.getName() || '').toLowerCase();
    if (nm.includes('tire')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_TIRE);
      mat.setRoughnessFactor(0.85);
      mat.setMetallicFactor(0.0);
    }
  }
});

// 2. hilux_2026: Matte black rubber tires #181a1e + clean matte black bumper/grille #1e2024
console.log('2) Polishing hilux_2026...');
await polishExistingDraco('hilux_2026', (doc) => {
  for (const mat of doc.getRoot().listMaterials()) {
    const nm = (mat.getName() || '').toLowerCase();
    if (nm.includes('tire')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_TIRE);
      mat.setRoughnessFactor(0.85);
      mat.setMetallicFactor(0.0);
    } else if (nm.includes('trim_dark')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_GRILLE_MATTE);
      mat.setRoughnessFactor(0.76);
      mat.setMetallicFactor(0.06);
    } else if (nm.includes('glass')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_GLASS_DARK);
      mat.setRoughnessFactor(0.08);
      mat.setMetallicFactor(0.15);
      mat.setAlphaMode('BLEND');
    } else if (nm.includes('body_paint')) {
      mat.setRoughnessFactor(0.26);
      mat.setMetallicFactor(0.38);
    }
  }
});

// 3. l200_pickup: Matte black rubber tires #181a1e + dark clean glass
console.log('3) Polishing l200_pickup...');
await polishExistingDraco('l200_pickup', (doc) => {
  for (const mat of doc.getRoot().listMaterials()) {
    const nm = (mat.getName() || '').toLowerCase();
    if (nm.includes('tire')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_TIRE);
      mat.setRoughnessFactor(0.85);
      mat.setMetallicFactor(0.0);
    } else if (nm.includes('trim_dark')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_GRILLE_MATTE);
      mat.setRoughnessFactor(0.74);
      mat.setMetallicFactor(0.08);
    } else if (nm.includes('glass')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_GLASS_DARK);
      mat.setRoughnessFactor(0.08);
      mat.setMetallicFactor(0.15);
      mat.setAlphaMode('BLEND');
    }
  }
});

// 4. rav4_trd: Separate outer tire tread (reaching minY < 0.06m) -> matte black #181a1e, strip speckled wheel textures!
console.log('4) Polishing rav4_trd...');
await polishExistingDraco('rav4_trd', (doc, isLod) => {
  const tireMat = makeCleanMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
  const rimMat = makeCleanMat(doc, 'Rim_Mat', COL_SILVER_RIM, 0.84, 0.22);
  const glassMat = makeCleanMat(doc, 'Glass', COL_GLASS_DARK, 0.15, 0.08, [0, 0, 0], 'BLEND');

  for (const n of doc.getRoot().listNodes()) {
    const m = n.getMesh();
    if (!m) continue;
    const nnm = n.getName() || '';
    const isWheel = nnm.startsWith('Wheel_');
    const wm = n.getWorldMatrix();
    for (const p of m.listPrimitives()) {
      const mat = p.getMaterial();
      const mnm = (mat?.getName() || '').toLowerCase();
      if (mnm.includes('glass')) {
        p.setMaterial(glassMat);
        continue;
      }
      if (isWheel) {
        const pos = p.getAttribute('POSITION');
        let minY = 99, maxY = -99;
        if (pos) {
          for (let i = 0; i < pos.getCount(); i++) {
            const v = pos.getElement(i, [0, 0, 0]);
            const wy = wm[1] * v[0] + wm[5] * v[1] + wm[9] * v[2] + wm[13];
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
          }
        }
        // In RAV4, outer tire spans y=0.00..0.79 (diameter > 0.70m, touches ground); alloy rim spans y=0.09..0.70!
        if (minY < 0.06 || maxY - minY > 0.71) {
          p.setMaterial(tireMat);
        } else {
          p.setMaterial(rimMat);
        }
      } else if (isLod && mnm.includes('rim')) {
        p.setMaterial(tireMat);
      }
    }
  }
  for (const mat of doc.getRoot().listMaterials()) {
    const nm = (mat.getName() || '').toLowerCase();
    if (nm.includes('rim_mat')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_SILVER_RIM);
      mat.setRoughnessFactor(0.22);
      mat.setMetallicFactor(0.84);
    }
  }
});

// 5. camry_xv70: Strip dotted Decals windshield overlay + clean dark PBR glass (#10151c, r=0.08, m=0.15, a=0.82) + matte black tires!
console.log('5) Polishing camry_xv70...');
await polishExistingDraco('camry_xv70', (doc) => {
  const tireMat = makeCleanMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
  const glassMat = makeCleanMat(doc, 'Glass', COL_GLASS_DARK, 0.15, 0.08, [0, 0, 0], 'BLEND');

  for (const m of doc.getRoot().listMeshes()) {
    for (const p of [...m.listPrimitives()]) {
      const mnm = (p.getMaterial()?.getName() || '').toLowerCase();
      // Remove dotted windshield raindrop/dust Decals primitive completely!
      if (mnm.includes('decal')) {
        p.dispose();
        continue;
      }
      if (mnm.includes('glass')) {
        p.setMaterial(glassMat);
      } else if (mnm.includes('tire') || mnm.includes('tyre')) {
        p.setMaterial(tireMat);
      }
    }
  }
  for (const mat of doc.getRoot().listMaterials()) {
    const nm = (mat.getName() || '').toLowerCase();
    if (nm.includes('tire')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_TIRE);
      mat.setRoughnessFactor(0.85);
      mat.setMetallicFactor(0.0);
    } else if (nm.includes('glass')) {
      stripTexturesFromMat(mat);
      mat.setBaseColorFactor(COL_GLASS_DARK);
      mat.setRoughnessFactor(0.08);
      mat.setMetallicFactor(0.15);
      mat.setAlphaMode('BLEND');
    }
  }
});

// =========================================================================
// B) CLEAN MULTI-MATERIAL REBUILD FROM RAW SOURCES FOR:
//    6. maybach_2022 (separate black tires from chrome rims + calm gold r=0.25)
//    7. toyota_hilux_classic (desert beige body + black offroad armor + black tires + dark metallic gray rims + dark glass)
//    8. corolla_2017 (silver body + dark glass + matte black tires + chrome grille + natural lights)
// =========================================================================
async function rebuildFromRawClean({ slug, src, targetLen, playerTris, lodTris, classifyMat, flipZ = false }) {
  console.log(`Rebuilding ${slug} cleanly from ${src}...`);
  for (const isLod of [false, true]) {
    const outPath = path.join(OUT_DIR, isLod ? `${slug}_lod.glb` : `${slug}.glb`);
    const doc = await io.read(path.resolve(src));

    for (const skin of [...doc.getRoot().listSkins()]) skin.dispose();
    for (const anim of [...doc.getRoot().listAnimations()]) anim.dispose();
    for (const m of doc.getRoot().listMeshes()) {
      for (const p of [...m.listPrimitives()]) {
        if (p.getMode() !== 4) p.dispose();
      }
    }

    const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
    // Strip studio floor/backdrop/pedestal & far outliers
    const nodeStats = [];
    for (const n of [...doc.getRoot().listNodes()]) {
      const nm = (n.getName() || '').toLowerCase();
      if (nm.includes('floor') || nm.includes('backdrop') || nm.includes('shadow_plane') || nm.includes('ground') || nm.includes('studio') || nm.includes('pedestal')) {
        n.dispose();
        continue;
      }
      const m = n.getMesh();
      if (!m) continue;
      const mat = n.getWorldMatrix();
      let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity], tris = 0;
      for (const p of m.listPrimitives()) {
        const pos = p.getAttribute('POSITION');
        if (!pos) continue;
        const idx = p.getIndices();
        tris += idx ? Math.floor(idx.getCount() / 3) : Math.floor(pos.getCount() / 3);
        for (let i = 0; i < pos.getCount(); i++) {
          const v = pos.getElement(i, [0, 0, 0]);
          const wx = mat[0] * v[0] + mat[4] * v[1] + mat[8] * v[2] + mat[12];
          const wy = mat[1] * v[0] + mat[5] * v[1] + mat[9] * v[2] + mat[13];
          const wz = mat[2] * v[0] + mat[6] * v[1] + mat[10] * v[2] + mat[14];
          if (wx < mn[0]) mn[0] = wx;
          if (wy < mn[1]) mn[1] = wy;
          if (wz < mn[2]) mn[2] = wz;
          if (wx > mx[0]) mx[0] = wx;
          if (wy > mx[1]) mx[1] = wy;
          if (wz > mx[2]) mx[2] = wz;
        }
      }
      if (tris > 0 && Number.isFinite(mn[0])) {
        nodeStats.push({ node: n, tris, ctr: [(mn[0] + mx[0]) * 0.5, (mn[1] + mx[1]) * 0.5, (mn[2] + mx[2]) * 0.5] });
      }
    }
    if (nodeStats.length >= 6) {
      let wSum = 0, cx = 0, cy = 0, cz = 0;
      for (const st of nodeStats) { wSum += st.tris; cx += st.ctr[0] * st.tris; cy += st.ctr[1] * st.tris; cz += st.ctr[2] * st.tris; }
      cx /= Math.max(1, wSum); cy /= Math.max(1, wSum); cz /= Math.max(1, wSum);
      const dists = nodeStats.map((st) => Math.hypot(st.ctr[0] - cx, st.ctr[1] - cy, st.ctr[2] - cz)).sort((a, b) => a - b);
      const refDist = Math.max(0.5, dists[Math.floor(dists.length * 0.78)]);
      for (const st of nodeStats) {
        if (Math.hypot(st.ctr[0] - cx, st.ctr[1] - cy, st.ctr[2] - cz) > refDist * 3.0) st.node.setMesh(null);
      }
    }

    // Bake every node's world matrix into its vertices first so we know exact normalized heights!
    const meshNodes = doc.getRoot().listNodes().filter((n) => Boolean(n.getMesh()));
    for (const n of meshNodes) {
      const m = n.getMesh();
      const wm = n.getWorldMatrix();
      const uniqueMesh = m.listParents().filter((p) => p.propertyType === 'Node').length > 1 ? m.clone() : m;
      transformMesh(uniqueMesh, wm);
      uniqueMesh.setName('');
      n.setMesh(uniqueMesh);
      n.setTranslation([0, 0, 0]);
      n.setRotation([0, 0, 0, 1]);
      n.setScale([1, 1, 1]);
      n.setName('');
      scene.addChild(n);
    }

    // Normalize orientation & exact metric scale BEFORE classifying by height/position!
    const { mn, mx } = computeBounds(doc);
    const sx = mx[0] - mn[0];
    const sz = mx[2] - mn[2];
    const cx = (mn[0] + mx[0]) * 0.5;
    const cy = mn[1];
    const cz = (mn[2] + mx[2]) * 0.5;
    const swapXZ = sx > sz * 1.15;
    const curLen = swapXZ ? sx : sz;
    const s = targetLen / Math.max(0.001, curLen);
    const mat = swapXZ
      ? [0, 0, -s, 0, 0, s, 0, 0, s, 0, 0, 0, -s * cz, -s * cy, s * cx, 1]
      : [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, -s * cx, -s * cy, -s * cz, 1];
    for (const m of doc.getRoot().listMeshes()) transformMesh(m, mat);

    if (flipZ) {
      const rotY = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
      for (const m of doc.getRoot().listMeshes()) transformMesh(m, rotY);
    }

    const b2 = computeBounds(doc);
    const fixMat = [
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0,
      -(b2.mn[0] + b2.mx[0]) * 0.5, -b2.mn[1], -(b2.mn[2] + b2.mx[2]) * 0.5, 1,
    ];
    for (const m of doc.getRoot().listMeshes()) transformMesh(m, fixMat);

    // Apply car-specific surgical PBR classification!
    classifyMat(doc, isLod);

    await doc.transform(flatten(), join({ keepNamed: false }), dedup(), prune());

    // Simplify cleanly only if over target triangle budget
    const curTris = countTris(doc);
    const target = isLod ? lodTris : playerTris;
    if (curTris > target * 1.08) {
      for (const m of doc.getRoot().listMeshes()) {
        for (const p of m.listPrimitives()) p.setAttribute('NORMAL', null);
      }
      const ratio = Math.max(0.006, Math.min(1, target / curTris));
      await doc.transform(
        weld({ tolerance: 0.004 }),
        simplify({ simplifier: MeshoptSimplifier, ratio, error: isLod ? 0.12 : 0.055, lockBorder: false }),
        normals({ overwrite: true }),
        dedup(),
        prune()
      );
    }

    // Final exact minY = 0.000 re-grounding
    const b3 = computeBounds(doc);
    const gMat = [
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0,
      -(b3.mn[0] + b3.mx[0]) * 0.5, -b3.mn[1], -(b3.mn[2] + b3.mx[2]) * 0.5, 1,
    ];
    for (const m of doc.getRoot().listMeshes()) transformMesh(m, gMat);

    await encodeDracoAndValidate(doc, outPath, isLod);
  }
}

// 6. maybach_2022: matte black tires #181a1e, calm gold Body_Paint (r=0.25), chrome trim/rims, clean dark glass
console.log('6) Polishing maybach_2022...');
await rebuildFromRawClean({
  slug: 'maybach_2022',
  src: 'tmp_raw_cars/05_979f37a878f04b2a8d888b62ea6027e9/979f37a878f04b2a8d888b62ea6027e9.glb',
  targetLen: 5.38,
  playerTris: 46000,
  lodTris: 16000,
  classifyMat: (doc, isLod) => {
    const matPaint = makeCleanMat(doc, 'Body_Paint', COL_MAYBACH_GOLD, 0.44, 0.25);
    const matGlass = makeCleanMat(doc, 'Glass', COL_GLASS_DARK, 0.15, 0.08, [0, 0, 0], 'BLEND');
    const matTire = makeCleanMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
    const matRim = makeCleanMat(doc, 'Rim_Mat', COL_SILVER_RIM, 0.86, 0.20);
    const matChrome = makeCleanMat(doc, 'Trim_Chrome', hexToLinear('#d2d8e0', 1), 0.90, 0.18);
    const matDark = makeCleanMat(doc, 'Trim_Dark', COL_GRILLE_MATTE, 0.10, 0.72);
    const matFront = makeCleanMat(doc, 'Lamp_Front', [0.95, 0.97, 1.0, 1], 0.1, 0.16, [0.75, 0.8, 0.9]);
    const matRear = makeCleanMat(doc, 'Lamp_Rear', [0.78, 0.05, 0.04, 1], 0.1, 0.20, [0.65, 0.04, 0.03]);

    for (const m of doc.getRoot().listMeshes()) {
      for (const p of [...m.listPrimitives()]) {
        const old = p.getMaterial();
        const nm = (old?.getName() || '').toLowerCase();
        const bc = old ? old.getBaseColorFactor() : [0.5, 0.5, 0.5, 1];
        // Drop invisible alpha=0 helper primitives (Material.004 / Material.005)
        if (bc[3] < 0.05) {
          p.dispose();
          continue;
        }
        // Compute primitive Y bounds to distinguish rubber tires touching ground (minY < 0.10) from upper chrome!
        const pos = p.getAttribute('POSITION');
        let minY = 99, maxY = -99;
        if (pos) {
          for (let i = 0; i < pos.getCount(); i++) {
            const v = pos.getElement(i, [0, 0, 0]);
            if (v[1] < minY) minY = v[1];
            if (v[1] > maxY) maxY = v[1];
          }
        }
        if (nm.includes('glass') && !nm.includes('red')) {
          p.setMaterial(matGlass);
        } else if (nm.includes('red_car_lights') || (bc[0] > 0.5 && bc[1] < 0.15 && bc[2] < 0.15)) {
          p.setMaterial(isLod ? matDark : matRear);
        } else if (nm.includes('car_paint') && !nm.includes('flakes')) {
          p.setMaterial(matPaint);
        } else if (nm.includes('car_chrome') || nm === 'material.006') {
          p.setMaterial(isLod ? matRim : matChrome);
        } else if (nm === 'material_2125663085' || nm === 'material_2125663093') {
          // Maybach bright rims vs lights
          if (minY < 0.72 && maxY < 0.85) p.setMaterial(matRim);
          else p.setMaterial(isLod ? matRim : matFront);
        } else if (minY < 0.08 && maxY < 0.80) {
          // Rubber tires touching ground!
          p.setMaterial(matTire);
        } else {
          p.setMaterial(matDark);
        }
        for (const sem of p.listSemantics()) {
          if (sem !== 'POSITION' && sem !== 'NORMAL') p.setAttribute(sem, null);
        }
      }
    }
  },
});

// 7. toyota_hilux_classic (تويوتا هايلكس أوف رود 4x4):
//    Desert sand beige body (#d6c7a9, r=0.28), matte rough black offroad accessories (#1b1d21, r=0.78),
//    matte black tires (#181a1e, r=0.85), dark metallic gray rims (#3a3f47), dark PBR glass!
console.log('7) Rebuilding toyota_hilux_classic (Offroad 4x4 PBR)...');
await rebuildFromRawClean({
  slug: 'toyota_hilux_classic',
  src: 'tmp_raw_cars/cardo/toyota_hilux.glb',
  targetLen: 5.18,
  playerTris: 50000,
  lodTris: 16500,
  classifyMat: (doc, isLod) => {
    const matPaint = makeCleanMat(doc, 'Body_Paint', COL_DESERT_BEIGE, 0.28, 0.28);
    const matOffroad = makeCleanMat(doc, 'Offroad_Armor', COL_OFFROAD_BLACK, 0.12, 0.78);
    const matTire = makeCleanMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
    const matRim = makeCleanMat(doc, 'Rim_Mat', COL_DARK_RIM, 0.82, 0.26);
    const matGlass = makeCleanMat(doc, 'Glass', COL_GLASS_DARK, 0.15, 0.08, [0, 0, 0], 'BLEND');
    const matChrome = makeCleanMat(doc, 'Trim_Chrome', hexToLinear('#b8bec7', 1), 0.88, 0.20);
    const matFront = makeCleanMat(doc, 'Lamp_Front', [0.96, 0.98, 1.0, 1], 0.1, 0.15, [0.85, 0.9, 1.0]);
    const matRear = makeCleanMat(doc, 'Lamp_Rear', [0.82, 0.06, 0.04, 1], 0.1, 0.20, [0.7, 0.04, 0.03]);

    for (const m of doc.getRoot().listMeshes()) {
      for (const p of m.listPrimitives()) {
        const old = p.getMaterial();
        const nm = (old?.getName() || '').toLowerCase();
        const bc = old ? old.getBaseColorFactor() : [0.5, 0.5, 0.5, 1];
        const lum = bc[0] * 0.299 + bc[1] * 0.587 + bc[2] * 0.114;

        const pos = p.getAttribute('POSITION');
        let minY = 99, maxY = -99, minX = 99, maxX = -99;
        if (pos) {
          for (let i = 0; i < pos.getCount(); i++) {
            const v = pos.getElement(i, [0, 0, 0]);
            if (v[1] < minY) minY = v[1];
            if (v[1] > maxY) maxY = v[1];
            if (v[0] < minX) minX = v[0];
            if (v[0] > maxX) maxX = v[0];
          }
        }
        const spanY = maxY - minY;

        if (bc[3] < 0.86 || nm === 'material_8' || nm === 'color_001_1' || nm.includes('glass')) {
          p.setMaterial(matGlass);
        } else if (nm === 'color_a06_4' || (bc[0] > 0.6 && bc[1] < 0.18 && bc[2] < 0.18)) {
          p.setMaterial(isLod ? matOffroad : matRear);
        } else if (nm === '0046_gold_1' || (bc[0] > 0.7 && bc[1] > 0.6 && bc[2] < 0.15)) {
          p.setMaterial(isLod ? matOffroad : matFront);
        } else if (minY < 0.08 && maxY < 0.96) {
          // Ground-contact wheels/tires!
          if (nm.includes('gainsboro') || nm.includes('color_003') || lum > 0.48) {
            p.setMaterial(matRim);
          } else {
            p.setMaterial(matTire);
          }
        } else if (nm === '0130_gainsboro' || nm === 'color_004') {
          // Rims & silver metallic hardware
          p.setMaterial(matRim);
        } else if (
          nm === 'color_007_1' ||
          nm === 'color_007' ||
          nm.includes('pretozin') ||
          nm.includes('cuero') ||
          nm.includes('darkgray') ||
          nm === 'color_002' ||
          nm === 'color_008_4' ||
          nm === 'material_4' ||
          nm === 'material_36' ||
          lum < 0.36
        ) {
          // Bullbar, snorkel, roof rack, fender flares, dark trim -> matte rough black!
          p.setMaterial(matOffroad);
        } else if (maxY > 1.72 && minY > 1.55) {
          // Roof rack / roof spare tire -> matte black offroad armor / tire
          p.setMaterial(spanY > 0.20 ? matTire : matOffroad);
        } else if (nm === 'material_10' || nm === 'color_003_1' || nm === 'matte__ffcccccc2' || nm === 'oie__prim_env_1' || nm === 'color_000' || lum >= 0.55) {
          // Main Pickup Body Panels -> Desert Sand Beige Body_Paint!
          p.setMaterial(matPaint);
        } else {
          p.setMaterial(isLod ? matOffroad : matChrome);
        }
        for (const sem of p.listSemantics()) {
          if (sem !== 'POSITION' && sem !== 'NORMAL') p.setAttribute(sem, null);
        }
      }
    }
  },
});

// 8. corolla_2017: Cleanly separated silver Body_Paint, dark PBR glass, matte black tires (#181a1e), chrome grille, natural lights!
console.log('8) Rebuilding corolla_2017 (Clean Multi-Material PBR)...');
await rebuildFromRawClean({
  slug: 'corolla_2017',
  src: 'tmp_raw_cars/10_d87af59849814c5cb35a0c233f2c2f19/d87af59849814c5cb35a0c233f2c2f19.glb',
  targetLen: 4.64,
  playerTris: 44000,
  lodTris: 15000,
  classifyMat: (doc, isLod) => {
    const matPaint = makeCleanMat(doc, 'Body_Paint', COL_COROLLA_SILVER, 0.45, 0.24);
    const matGlass = makeCleanMat(doc, 'Glass', COL_GLASS_DARK, 0.15, 0.08, [0, 0, 0], 'BLEND');
    const matTire = makeCleanMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
    const matRim = makeCleanMat(doc, 'Rim_Mat', COL_SILVER_RIM, 0.86, 0.20);
    const matChrome = makeCleanMat(doc, 'Trim_Chrome', hexToLinear('#d6dce4', 1), 0.90, 0.18);
    const matDark = makeCleanMat(doc, 'Trim_Dark', COL_GRILLE_MATTE, 0.10, 0.72);
    const matFront = makeCleanMat(doc, 'Lamp_Front', [0.96, 0.98, 1.0, 1], 0.1, 0.16, [0.82, 0.88, 1.0]);
    const matRear = makeCleanMat(doc, 'Lamp_Rear', [0.82, 0.05, 0.04, 1], 0.1, 0.20, [0.7, 0.04, 0.03]);

    for (const m of doc.getRoot().listMeshes()) {
      for (const p of m.listPrimitives()) {
        const old = p.getMaterial();
        const nm = (old?.getName() || '').toLowerCase();
        const pos = p.getAttribute('POSITION');
        let minY = 99, maxY = -99;
        if (pos) {
          for (let i = 0; i < pos.getCount(); i++) {
            const v = pos.getElement(i, [0, 0, 0]);
            if (v[1] < minY) minY = v[1];
            if (v[1] > maxY) maxY = v[1];
          }
        }
        if (nm === 'e180body') {
          p.setMaterial(matPaint);
        } else if (nm === 'e180_glass' || nm === 'e180_glass_out') {
          p.setMaterial(matGlass);
        } else if (nm === 'e180_glassred' || nm === 'e180_tails' || nm === 'e180_tail' || nm === 'e180_red' || nm === 'e180_lights') {
          p.setMaterial(isLod ? matDark : matRear);
        } else if (nm === 'e180_short' || nm === 'e180_long' || nm === 'e180_fog' || nm === 'e180_rl' || nm === 'e180_povl' || nm === 'e180_povr') {
          p.setMaterial(isLod ? matRim : matFront);
        } else if (nm === 'e180_chrome' || nm === 'mirror') {
          p.setMaterial(isLod ? matRim : matChrome);
        } else if (minY < 0.06 && maxY < 0.72) {
          // Outer rubber tires touching ground -> matte black #181a1e!
          p.setMaterial(matTire);
        } else if (nm === 'e180_white' && minY < 0.65 && maxY < 0.72) {
          p.setMaterial(matRim);
        } else if (nm === 'sunburst' && minY < 0.65 && maxY < 0.72) {
          p.setMaterial(matRim);
        } else if (nm === 'e180_black' || nm === 'e180_gray' || nm.includes('int') || nm.includes('gauge') || nm.includes('display')) {
          p.setMaterial(matDark);
        } else {
          p.setMaterial(matDark);
        }
        for (const sem of p.listSemantics()) {
          if (sem !== 'POSITION' && sem !== 'NORMAL') p.setAttribute(sem, null);
        }
      }
    }
  },
});

console.log('ALL 8 TARGET VEHICLES PBR-POLISHED & DRACO-ENCODED (quantizePosition: 14)!');
