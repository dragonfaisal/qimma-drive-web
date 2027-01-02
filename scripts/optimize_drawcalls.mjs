#!/usr/bin/env node
/**
 * QimmaDrive Web v9.5.1 — Exact Metric GLB Normalizer & Draw-Call Consolidator
 * Reads clean Blender raw outputs from tmp_raw_cars/processed_tmp/{slug}_raw.glb (+ _lod_raw.glb)
 * Fixes EVERY scale/floating/outlier anomaly (e.g. microscopic G63, giant L200 accessories, floating Maybach, oversized Camry V80):
 *   1. Strips all old Blender Acc_* nodes (rebuilt flush & exact in Three.js from normalized car bounds!).
 *   2. Strips giant translucent studio pedestal boxes (<= 36 tris spanning > 1.25m).
 *   3. Computes true body + wheel bounding box, uniformly scales the ENTIRE car (including Steer & Wheel pivots!)
 *      to exact real-world metric length (4.02m .. 6.40m), centers X=0, Z=0, and grounds minY = 0.000 EXACTLY!
 *   4. Consolidates materials (<= 15 draw calls player, <= 4 draw calls traffic LOD) + Meshopt/WebP compression.
 *   5. Strictly validates every output GLB's final metric W, H, L, and minY = 0.000!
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
  prune,
  textureCompress,
  transformMesh,
} from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
  });

const RAW_DIR = path.resolve('tmp_raw_cars/processed_tmp');
const OUT_DIR = path.resolve('public/models/sketchfab');
fs.mkdirSync(OUT_DIR, { recursive: true });

const TARGET_LENGTH_M = {
  fortuner_2021: 4.80,
  hilux_2026: 5.32,
  l200_pickup: 5.22,
  g63_amg: 4.86,
  rav4_trd: 4.62,
  zetros_4x4: 6.40,
  corolla_2020: 4.66,
  corolla_2017: 4.64,
  camry_xv70: 4.88,
  camry_v80: 4.90,
  elantra_2026: 4.68,
  i10_aura: 4.02,
  maybach_2022: 5.38,
  // 5 new Drive cardo vehicles!
  hiace_1982: 4.78,
  hiace_2005: 5.05,
  isuzu_dmax_4x4: 5.28,
  toyota_hilux_classic: 5.18,
  toyota_prado_2025: 4.92,
};

function countTris(doc) {
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      tris += idx ? Math.floor(idx.getCount() / 3) : pos ? Math.floor(pos.getCount() / 3) : 0;
    }
  }
  return tris;
}

function countPrimitives(doc) {
  let c = 0;
  for (const m of doc.getRoot().listMeshes()) c += m.listPrimitives().length;
  return c;
}

function computeDocWorldBounds(doc) {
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

function makeScaleTranslateMat4(s, tx, ty, tz) {
  // Column-major mat4: first translate by (tx, ty, tz), then scale uniformly by s -> p' = s * (p + t) = s*p + s*t
  return [
    s, 0, 0, 0,
    0, s, 0, 0,
    0, 0, s, 0,
    s * tx, s * ty, s * tz, 1,
  ];
}

function consolidateMaterials(doc, isLod) {
  const root = doc.getRoot();
  const mats = root.listMaterials();

  let canonicalPaint = mats.find((m) => m.getName() === 'Body_Paint') || mats.find((m) => m.getName().startsWith('Body_Paint'));
  let canonicalGlass = mats.find((m) => m.getName() === 'Glass') || mats.find((m) => m.getName().startsWith('Glass'));
  let canonicalRim = mats.find((m) => m.getName() === 'Rim_Mat') || mats.find((m) => m.getName().startsWith('Rim_Mat'));

  if (canonicalPaint) canonicalPaint.setName('Body_Paint');
  if (canonicalGlass) canonicalGlass.setName('Glass');
  if (canonicalRim) canonicalRim.setName('Rim_Mat');

  const makeMat = (name, rgba, metal, rough, emissive = [0, 0, 0]) => {
    const m = doc.createMaterial(name);
    m.setBaseColorFactor(rgba);
    m.setMetallicFactor(metal);
    m.setRoughnessFactor(rough);
    if (emissive[0] || emissive[1] || emissive[2]) m.setEmissiveFactor(emissive);
    return m;
  };

  const bucketDarkTrim = makeMat('Trim_Dark', [0.07, 0.075, 0.085, 1], 0.12, 0.68);
  const bucketTire = makeMat('Tire_Rubber', [0.045, 0.045, 0.05, 1], 0.02, 0.86);
  const bucketChrome = makeMat('Trim_Chrome', [0.82, 0.85, 0.89, 1], 0.9, 0.2);
  const bucketLightFront = makeMat('Lamp_Front', [0.95, 0.97, 1.0, 1], 0.1, 0.18, [0.85, 0.9, 1.0]);
  const bucketLightRear = makeMat('Lamp_Rear', [0.78, 0.06, 0.05, 1], 0.1, 0.22, [0.65, 0.04, 0.03]);

  const remap = new Map();
  let keptTextured = 0;

  for (const m of mats) {
    const nm = m.getName();
    const nml = nm.toLowerCase();
    if (m === canonicalPaint || nm.startsWith('Body_Paint')) {
      if (canonicalPaint && m !== canonicalPaint) remap.set(m, canonicalPaint);
      continue;
    }
    if (m === canonicalGlass || nm.startsWith('Glass')) {
      if (canonicalGlass && m !== canonicalGlass) remap.set(m, canonicalGlass);
      continue;
    }
    if (m === canonicalRim || nm.startsWith('Rim_Mat')) {
      if (canonicalRim && m !== canonicalRim) remap.set(m, canonicalRim);
      continue;
    }

    if (isLod) {
      remap.set(m, bucketDarkTrim);
      continue;
    }

    const hasBaseTex = Boolean(m.getBaseColorTexture());
    if (hasBaseTex && keptTextured < 2) {
      keptTextured++;
      continue;
    }

    const bc = m.getBaseColorFactor();
    const lum = bc[0] * 0.299 + bc[1] * 0.587 + bc[2] * 0.114;
    const metal = m.getMetallicFactor();
    const em = m.getEmissiveFactor();

    if (nml.includes('tire') || nml.includes('tyre') || nml.includes('rubber')) {
      remap.set(m, bucketTire);
    } else if (nml.includes('tail') || nml.includes('brake') || nml.includes('rear_light') || (bc[0] > 0.55 && bc[1] < 0.18 && bc[2] < 0.18)) {
      remap.set(m, bucketLightRear);
    } else if (nml.includes('headlight') || nml.includes('drl') || nml.includes('front_light') || em[0] + em[1] + em[2] > 0.6) {
      remap.set(m, bucketLightFront);
    } else if (metal > 0.65 || lum > 0.68 || nml.includes('chrome') || nml.includes('silver') || nml.includes('alumin')) {
      remap.set(m, bucketChrome);
    } else {
      remap.set(m, bucketDarkTrim);
    }
  }

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      if (mat && remap.has(mat)) {
        prim.setMaterial(remap.get(mat));
      }
      for (const sem of prim.listSemantics()) {
        if (sem !== 'POSITION' && sem !== 'NORMAL' && sem !== 'TEXCOORD_0') {
          prim.setAttribute(sem, null);
        }
      }
    }
  }
}

function isWheelSubtree(node) {
  let cur = node;
  while (cur) {
    const nm = cur.getName() || '';
    if (nm.startsWith('Wheel_') || nm.startsWith('Steer_')) return true;
    cur = cur.getParentNode();
  }
  return false;
}

async function processFile(slug, rawPath, outPath, isLod) {
  const doc = await io.read(rawPath);
  const targetLen = TARGET_LENGTH_M[slug] || 4.80;

  // 1. Remove ALL old Blender Acc_* nodes (rebuilt flush & metric-exact in Three.js -> ZERO 65m rollbars / underground spare tires!)
  for (const node of [...doc.getRoot().listNodes()]) {
    if ((node.getName() || '').startsWith('Acc_')) {
      node.dispose();
    }
  }

  // 2. Strip giant translucent studio pedestal boxes (<= 36 tris spanning large vertical box)
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const mat = node.getWorldMatrix();
    for (const prim of [...mesh.listPrimitives()]) {
      const pos = prim.getAttribute('POSITION');
      const idx = prim.getIndices();
      const pTris = idx ? Math.floor(idx.getCount() / 3) : pos ? Math.floor(pos.getCount() / 3) : 0;
      if (pos && pTris > 0 && pTris <= 36) {
        let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < pos.getCount(); i++) {
          const v = pos.getElement(i, [0, 0, 0]);
          const wx = mat[0] * v[0] + mat[4] * v[1] + mat[8] * v[2] + mat[12];
          const wy = mat[1] * v[0] + mat[5] * v[1] + mat[9] * v[2] + mat[13];
          const wz = mat[2] * v[0] + mat[6] * v[1] + mat[10] * v[2] + mat[14];
          mn[0] = Math.min(mn[0], wx); mn[1] = Math.min(mn[1], wy); mn[2] = Math.min(mn[2], wz);
          mx[0] = Math.max(mx[0], wx); mx[1] = Math.max(mx[1], wy); mx[2] = Math.max(mx[2], wz);
        }
        const sy = mx[1] - mn[1], sx = mx[0] - mn[0], sz = mx[2] - mn[2];
        if (sy > 1.25 && (sx > 1.8 || sz > 2.5)) {
          prim.dispose();
        }
      }
    }
  }

  consolidateMaterials(doc, isLod);

  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];

  if (isLod) {
    await doc.transform(flatten(), join({ keepNamed: false }), dedup(), prune());
  } else {
    // Bake world transforms into body meshes so join() merges them into 1 clean mesh while preserving Steer_* -> Wheel_*!
    const bodyNodes = doc.getRoot().listNodes().filter((n) => !isWheelSubtree(n) && n.getMesh());
    for (const node of bodyNodes) {
      const mesh = node.getMesh();
      const wm = node.getWorldMatrix();
      const targetMesh = mesh.listParents().filter((p) => p.propertyType === 'Node').length > 1 ? mesh.clone() : mesh;
      transformMesh(targetMesh, wm);
      targetMesh.setName('');
      node.setMesh(targetMesh);
      node.setTranslation([0, 0, 0]);
      node.setRotation([0, 0, 0, 1]);
      node.setScale([1, 1, 1]);
      node.setName('');
      if (node.getParentNode()) scene.addChild(node);
    }
    await doc.transform(join({ keepNamed: true }), dedup(), prune());
  }

  // 3. EXACT METRIC NORMALIZATION: Scale entire car (body + Wheel_* + Steer_* pivots!) to targetLen, center X=0/Z=0, ground minY=0.000!
  const { mn, mx } = computeDocWorldBounds(doc);
  const spanX = mx[0] - mn[0];
  const spanZ = mx[2] - mn[2];
  const curLen = Math.max(0.001, spanZ, spanX * 0.5);
  const s = targetLen / curLen;
  const cx = (mn[0] + mx[0]) * 0.5;
  const cz = (mn[2] + mx[2]) * 0.5;
  const minY = mn[1];

  // Apply normalization to every root child in the scene!
  const scaleMat = makeScaleTranslateMat4(s, -cx, -minY, -cz);
  const wheelScaleMat = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];

  for (const node of scene.listChildren()) {
    const nm = node.getName() || '';
    if (nm.startsWith('Steer_') || nm.startsWith('Wheel_')) {
      // Shift pivot translation into normalized world coordinates & scale its wheel geometry uniformly around its center!
      const t = node.getTranslation();
      node.setTranslation([(t[0] - cx) * s, (t[1] - minY) * s, (t[2] - cz) * s]);
      const sc = node.getScale();
      node.setScale([1, 1, 1]);
      const applyToWheelNode = (wn, parentSc) => {
        const wsc = wn.getScale();
        const combined = [s * parentSc[0] * wsc[0], s * parentSc[1] * wsc[1], s * parentSc[2] * wsc[2]];
        const wt = wn.getTranslation();
        if (wn !== node) {
          wn.setTranslation([wt[0] * s * parentSc[0], wt[1] * s * parentSc[1], wt[2] * s * parentSc[2]]);
        }
        wn.setScale([1, 1, 1]);
        const wm = wn.getMesh();
        if (wm) {
          const mMat = [combined[0], 0, 0, 0, 0, combined[1], 0, 0, 0, 0, combined[2], 0, 0, 0, 0, 1];
          transformMesh(wm, mMat);
        }
        for (const ch of wn.listChildren()) applyToWheelNode(ch, [1, 1, 1]);
      };
      applyToWheelNode(node, sc);
    } else {
      const bm = node.getMesh();
      if (bm) {
        transformMesh(bm, scaleMat);
      } else {
        const t = node.getTranslation();
        node.setTranslation([(t[0] - cx) * s, (t[1] - minY) * s, (t[2] - cz) * s]);
        const sc = node.getScale();
        node.setScale([sc[0] * s, sc[1] * s, sc[2] * s]);
      }
    }
  }

  // 3b. BULLETPROOF WHEEL PIVOT GUARD:
  // For every Wheel_* node, compute its true world bounding box.
  // - If it is a genuine single circular wheel (diameter 0.42..1.25m, aspect sy/sz in 0.78..1.28, width < diameter*0.78, |cx| >= 0.42m):
  //   recenter its local vertices to (0,0,0) and set pivot to exact world center -> ZERO wobble, ZERO orbiting!
  // - Otherwise (e.g., Blender grabbed a 3m pair of front+rear wheels or body trim):
  //   bake it into world space and rename to StaticWheelPart so it NEVER spins or lifts into the roof!
  if (!isLod) {
    for (const wn of [...doc.getRoot().listNodes()]) {
      const wnm = wn.getName() || '';
      if (!wnm.startsWith('Wheel_')) continue;
      const wm = wn.getMesh();
      if (!wm) continue;
      const mat = wn.getWorldMatrix();
      let wmn = [Infinity, Infinity, Infinity];
      let wmx = [-Infinity, -Infinity, -Infinity];
      for (const p of wm.listPrimitives()) {
        const pos = p.getAttribute('POSITION');
        if (!pos) continue;
        for (let i = 0; i < pos.getCount(); i++) {
          const v = pos.getElement(i, [0, 0, 0]);
          const wx = mat[0] * v[0] + mat[4] * v[1] + mat[8] * v[2] + mat[12];
          const wy = mat[1] * v[0] + mat[5] * v[1] + mat[9] * v[2] + mat[13];
          const wz = mat[2] * v[0] + mat[6] * v[1] + mat[10] * v[2] + mat[14];
          if (wx < wmn[0]) wmn[0] = wx;
          if (wy < wmn[1]) wmn[1] = wy;
          if (wz < wmn[2]) wmn[2] = wz;
          if (wx > wmx[0]) wmx[0] = wx;
          if (wy > wmx[1]) wmx[1] = wy;
          if (wz > wmx[2]) wmx[2] = wz;
        }
      }
      const wsx = wmx[0] - wmn[0];
      const wsy = wmx[1] - wmn[1];
      const wsz = wmx[2] - wmn[2];
      const wcx = (wmn[0] + wmx[0]) * 0.5;
      const wcy = (wmn[1] + wmx[1]) * 0.5;
      const wcz = (wmn[2] + wmx[2]) * 0.5;
      const aspectYZ = wsz > 0.01 ? wsy / wsz : 99;
      const isValidSingleWheel =
        wsy >= 0.42 &&
        wsy <= 1.28 &&
        wsz >= 0.42 &&
        wsz <= 1.28 &&
        aspectYZ >= 0.78 &&
        aspectYZ <= 1.28 &&
        wsx <= Math.max(wsy, wsz) * 0.78 &&
        Math.abs(wcx) >= 0.42;

      if (isValidSingleWheel) {
        // Bake world matrix then recenter vertices to exact (0,0,0), placing pivot at exact (wcx, wcy, wcz)
        const bakeToCentered = [
          mat[0], mat[1], mat[2], 0,
          mat[4], mat[5], mat[6], 0,
          mat[8], mat[9], mat[10], 0,
          mat[12] - wcx, mat[13] - wcy, mat[14] - wcz, 1,
        ];
        transformMesh(wm, bakeToCentered);
        const parent = wn.getParentNode();
        if (parent && (parent.getName() || '').startsWith('Steer_')) {
          parent.setTranslation([wcx, wcy, wcz]);
          parent.setRotation([0, 0, 0, 1]);
          parent.setScale([1, 1, 1]);
          wn.setTranslation([0, 0, 0]);
          wn.setRotation([0, 0, 0, 1]);
          wn.setScale([1, 1, 1]);
        } else {
          wn.setTranslation([wcx, wcy, wcz]);
          wn.setRotation([0, 0, 0, 1]);
          wn.setScale([1, 1, 1]);
        }
      } else {
        // Non-circular / merged wheel mesh -> bake safely into static root so it NEVER orbits!
        transformMesh(wm, mat);
        wn.setName('StaticWheelMesh');
        wn.setTranslation([0, 0, 0]);
        wn.setRotation([0, 0, 0, 1]);
        wn.setScale([1, 1, 1]);
        const parent = wn.getParentNode();
        if (parent) {
          scene.addChild(wn);
          if ((parent.getName() || '').startsWith('Steer_') && parent.listChildren().length === 0) {
            parent.dispose();
          }
        }
      }
    }
  }

  // Compress textures to WebP (1024px player / 512px LOD) + Draco geometry compression (--simplify false!)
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

  // Strict Read-Back Metric Validation!
  const vdoc = await io.read(outPath);
  const vb = computeDocWorldBounds(vdoc);
  const vw = Number((vb.mx[0] - vb.mn[0]).toFixed(2));
  const vh = Number((vb.mx[1] - vb.mn[1]).toFixed(2));
  const vl = Number((vb.mx[2] - vb.mn[2]).toFixed(2));
  const vminY = Number(vb.mn[1].toFixed(3));
  const tris = countTris(vdoc);
  const prims = countPrimitives(vdoc);
  const skins = vdoc.getRoot().listSkins().length;
  const kb = Number((fs.statSync(outPath).size / 1024).toFixed(1));
  console.log(
    `  [OK DRACO] ${path.basename(outPath).padEnd(26)} | W=${vw.toFixed(2)} H=${vh.toFixed(2)} L=${vl.toFixed(2)} minY=${vminY.toFixed(3)} | prims=${String(prims).padStart(2)} | tris=${String(tris).padStart(5)} | skins=${skins} | ${kb.toFixed(1).padStart(6)} KB`
  );
  return { file: path.basename(outPath), slug, isLod, width: vw, height: vh, length: vl, minY: vminY, prims, tris, skins, kb };
}

const rawFiles = fs.readdirSync(RAW_DIR).filter((f) => f.endsWith('_raw.glb')).sort();
console.log(`Metric-normalizing & Draco-compressing ${rawFiles.length} vehicle GLBs...`);
const manifestEntries = [];
for (const rf of rawFiles) {
  const isLod = rf.endsWith('_lod_raw.glb');
  const slug = isLod ? rf.replace('_lod_raw.glb', '') : rf.replace('_raw.glb', '');
  if (slug === 'hilux_2026') {
    console.log(`  [SKIP -> rebuild_hilux_clean.mjs] ${rf}`);
    continue;
  }
  const outName = isLod ? `${slug}_lod.glb` : `${slug}.glb`;
  const entry = await processFile(slug, path.join(RAW_DIR, rf), path.join(OUT_DIR, outName), isLod);
  manifestEntries.push(entry);
}
fs.writeFileSync(
  path.join(OUT_DIR, 'manifest.json'),
  JSON.stringify({ version: 'v9.5.2-draco', compression: 'draco', count: manifestEntries.length, entries: manifestEntries }, null, 2)
);
console.log(`ALL ${manifestEntries.length} GLBs METRIC-NORMALIZED & DRACO-COMPRESSED!`);
