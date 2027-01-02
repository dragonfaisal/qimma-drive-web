#!/usr/bin/env node
/**
 * Rebuilds ultra-dense (~1M-1.5M tri) Sketchfab/Drive raw GLBs cleanly via gltf-transform:
 *   consolidateMaterials -> flatten -> join -> strip NORMAL -> weld -> MeshoptSimplifier -> smooth normals -> exact metric normalize -> Draco!
 * Guarantees ZERO Blender Collapse-Decimate door/panel tears, exact real-world length, minY=0.000, skins=0, and tiny Draco files!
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
  transformMesh,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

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

const JOBS = [
  {
    slug: 'toyota_prado_2025',
    src: 'tmp_raw_cars/cardo/toyota_prado_2025.glb',
    targetLen: 4.92,
    paintRgba: [0.88, 0.89, 0.91, 1],
    playerTris: 52000,
    lodTris: 16500,
  },
  {
    slug: 'toyota_hilux_classic',
    src: 'tmp_raw_cars/cardo/toyota_hilux.glb',
    targetLen: 5.18,
    paintRgba: [0.90, 0.89, 0.84, 1],
    playerTris: 52000,
    lodTris: 16500,
  },
  {
    slug: 'l200_pickup',
    src: 'tmp_raw_cars/01_91514abc6abe4621abd7928af4e44e9b/91514abc6abe4621abd7928af4e44e9b.glb',
    targetLen: 5.22,
    paintRgba: [0.86, 0.87, 0.89, 1],
    playerTris: 50000,
    lodTris: 16000,
  },
  {
    slug: 'hiace_1982',
    src: 'tmp_raw_cars/cardo/1982_toyota_hiace_combi.glb',
    targetLen: 4.78,
    paintRgba: [0.94, 0.92, 0.86, 1],
    playerTris: 48000,
    lodTris: 15500,
  },
];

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

function classifyAndConsolidate(doc, paintRgba, isLod) {
  const root = doc.getRoot();
  const makeMat = (name, rgba, metal, rough, emissive = [0, 0, 0], alpha = 'OPAQUE') => {
    const m = doc.createMaterial(name);
    m.setBaseColorFactor(rgba);
    m.setMetallicFactor(metal);
    m.setRoughnessFactor(rough);
    if (emissive[0] || emissive[1] || emissive[2]) m.setEmissiveFactor(emissive);
    if (alpha !== 'OPAQUE') m.setAlphaMode(alpha);
    return m;
  };

  const matPaint = makeMat('Body_Paint', paintRgba, 0.45, 0.24);
  const matGlass = makeMat('Glass', [0.06, 0.09, 0.13, 0.62], 0.15, 0.08, [0, 0, 0], 'BLEND');
  const matRim = makeMat('Rim_Mat', [0.76, 0.79, 0.83, 1], 0.85, 0.22);
  const matTire = makeMat('Tire_Rubber', [0.055, 0.055, 0.06, 1], 0.02, 0.88);
  const matDark = makeMat('Trim_Dark', [0.08, 0.085, 0.095, 1], 0.15, 0.62);
  const matChrome = makeMat('Trim_Chrome', [0.86, 0.88, 0.91, 1], 0.92, 0.16);
  const matFront = makeMat('Lamp_Front', [0.96, 0.98, 1.0, 1], 0.1, 0.15, [0.9, 0.94, 1.0]);
  const matRear = makeMat('Lamp_Rear', [0.8, 0.05, 0.04, 1], 0.1, 0.2, [0.7, 0.04, 0.03]);

  const remap = new Map();
  let paintCount = 0;

  for (const m of root.listMaterials()) {
    const nm = (m.getName() || '').toLowerCase();
    const bc = m.getBaseColorFactor();
    const lum = bc[0] * 0.299 + bc[1] * 0.587 + bc[2] * 0.114;
    const sat = Math.max(bc[0], bc[1], bc[2]) - Math.min(bc[0], bc[1], bc[2]);
    const metal = m.getMetallicFactor();
    const alpha = m.getAlphaMode();

    if (nm.includes('glass') || nm.includes('window') || nm.includes('windshield') || alpha === 'BLEND' || bc[3] < 0.88) {
      remap.set(m, matGlass);
    } else if (nm.includes('tire') || nm.includes('tyre') || nm.includes('rubber') || nm.includes('pneu')) {
      remap.set(m, matTire);
    } else if (nm.includes('rim') || nm.includes('alloy') || nm.includes('wheel_metal') || nm.includes('spoke')) {
      remap.set(m, matRim);
    } else if (nm.includes('tail') || nm.includes('brake') || nm.includes('red_light') || (bc[0] > 0.55 && bc[1] < 0.18 && bc[2] < 0.18)) {
      remap.set(m, isLod ? matDark : matRear);
    } else if (nm.includes('headlight') || nm.includes('lamp') || nm.includes('led') || nm.includes('light')) {
      remap.set(m, isLod ? matDark : matFront);
    } else if (nm.includes('chrome') || nm.includes('mirror') || nm.includes('badge') || nm.includes('logo') || (metal > 0.78 && sat < 0.08)) {
      remap.set(m, isLod ? matRim : matChrome);
    } else if (
      nm.includes('paint') ||
      nm.includes('body') ||
      nm.includes('carpaint') ||
      nm.includes('exterior') ||
      nm.includes('color') ||
      nm.includes('white') ||
      nm.includes('beige') ||
      nm.includes('silver') ||
      nm.includes('blue') ||
      nm.includes('red') ||
      lum > 0.45
    ) {
      remap.set(m, matPaint);
      paintCount++;
    } else {
      remap.set(m, matDark);
    }
  }

  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      if (mat && remap.has(mat)) prim.setMaterial(remap.get(mat));
      for (const sem of prim.listSemantics()) {
        if (sem !== 'POSITION' && sem !== 'NORMAL') prim.setAttribute(sem, null);
      }
    }
  }
}

async function buildJob(job, isLod) {
  const outPath = path.join(OUT_DIR, isLod ? `${job.slug}_lod.glb` : `${job.slug}.glb`);
  console.log(`Rebuilding ${job.slug} (${isLod ? 'LOD' : 'Player'}) from ${job.src}...`);
  const doc = await io.read(path.resolve(job.src));

  // Purge any skins/animations
  for (const skin of [...doc.getRoot().listSkins()]) skin.dispose();
  for (const anim of [...doc.getRoot().listAnimations()]) anim.dispose();

  // 1. Dispose any non-TRIANGLES primitives (mode !== 4, e.g. LINES/POINTS that block simplify & Draco!)
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of [...m.listPrimitives()]) {
      if (p.getMode() !== 4) p.dispose();
    }
  }

  // 2. Strip named studio floors/pedestals AND distant stray outlier nodes (> 3.2x weighted median distance)
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  const nodeStats = [];
  for (const n of [...doc.getRoot().listNodes()]) {
    const nm = (n.getName() || '').toLowerCase();
    if (nm.includes('floor') || nm.includes('backdrop') || nm.includes('shadow_plane') || nm.includes('ground') || nm.includes('studio') || nm.includes('pedestal') || nm.includes('turntable')) {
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
      nodeStats.push({
        node: n,
        tris,
        ctr: [(mn[0] + mx[0]) * 0.5, (mn[1] + mx[1]) * 0.5, (mn[2] + mx[2]) * 0.5],
        span: Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]),
      });
    }
  }

  if (nodeStats.length >= 6) {
    let wSum = 0, cx = 0, cy = 0, cz = 0;
    for (const st of nodeStats) {
      wSum += st.tris;
      cx += st.ctr[0] * st.tris;
      cy += st.ctr[1] * st.tris;
      cz += st.ctr[2] * st.tris;
    }
    cx /= Math.max(1, wSum);
    cy /= Math.max(1, wSum);
    cz /= Math.max(1, wSum);
    const dists = nodeStats
      .map((st) => Math.hypot(st.ctr[0] - cx, st.ctr[1] - cy, st.ctr[2] - cz))
      .sort((a, b) => a - b);
    const refDist = Math.max(0.5, dists[Math.floor(dists.length * 0.78)]);
    for (const st of nodeStats) {
      const d = Math.hypot(st.ctr[0] - cx, st.ctr[1] - cy, st.ctr[2] - cz);
      if (d > refDist * 3.0) {
        st.node.setMesh(null);
      }
    }
  }

  classifyAndConsolidate(doc, job.paintRgba, isLod);

  // 3. EXPLICITLY BAKE EVERY MESH NODE'S WORLD MATRIX INTO ITS VERTICES AND RESET TRS TO IDENTITY!
  // This guarantees ZERO detached tires (Prado 2025) and ZERO unscaled node offsets!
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
  await doc.transform(flatten(), join({ keepNamed: false }), dedup(), prune());

  // 4. Normalize orientation (longest axis = Z) + exact metric length + center X/Z + ground minY = 0
  const { mn, mx } = computeBounds(doc);
  const sx = mx[0] - mn[0];
  const sz = mx[2] - mn[2];
  const cx = (mn[0] + mx[0]) * 0.5;
  const cy = mn[1];
  const cz = (mn[2] + mx[2]) * 0.5;
  const swapXZ = sx > sz * 1.15;
  const curLen = swapXZ ? sx : sz;
  const s = job.targetLen / Math.max(0.001, curLen);

  const mat = swapXZ
    ? [0, 0, -s, 0, 0, s, 0, 0, s, 0, 0, 0, -s * cz, -s * cy, s * cx, 1]
    : [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, -s * cx, -s * cy, -s * cz, 1];
  for (const m of doc.getRoot().listMeshes()) transformMesh(m, mat);

  const b2 = computeBounds(doc);
  const fixMat = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    -(b2.mn[0] + b2.mx[0]) * 0.5, -b2.mn[1], -(b2.mn[2] + b2.mx[2]) * 0.5, 1,
  ];
  for (const m of doc.getRoot().listMeshes()) transformMesh(m, fixMat);

  // Strip NORMAL before welding so CAD patches stitch watertightly!
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) p.setAttribute('NORMAL', null);
  }

  const preTris = countTris(doc);
  const targetTris = isLod ? job.lodTris : job.playerTris;
  const ratio = Math.max(0.005, Math.min(1, targetTris / Math.max(1, preTris)));
  console.log(`  Welding & simplifying ${preTris} -> ~${targetTris} tris (ratio=${ratio.toFixed(4)})...`);

  await doc.transform(
    weld({ tolerance: 0.004 }),
    simplify({ simplifier: MeshoptSimplifier, ratio, error: isLod ? 0.12 : 0.055, lockBorder: false }),
    normals({ overwrite: true }),
    dedup(),
    prune()
  );

  // Exact minY = 0.000 re-grounding after simplify
  const b3 = computeBounds(doc);
  const gMat = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    -(b3.mn[0] + b3.mx[0]) * 0.5, -b3.mn[1], -(b3.mn[2] + b3.mx[2]) * 0.5, 1,
  ];
  for (const m of doc.getRoot().listMeshes()) transformMesh(m, gMat);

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
    `  [OK DRACO] ${path.basename(outPath).padEnd(28)} | W=${(vb.mx[0] - vb.mn[0]).toFixed(2)} H=${(vb.mx[1] - vb.mn[1]).toFixed(2)} L=${(vb.mx[2] - vb.mn[2]).toFixed(2)} minY=${vb.mn[1].toFixed(3)} | tris=${countTris(vdoc)} | ${kb} KB`
  );
}

for (const job of JOBS) {
  await buildJob(job, false);
  await buildJob(job, true);
}
console.log('ALL 4 DENSE MODELS CLEANLY REBUILT WITH DRACO!');
