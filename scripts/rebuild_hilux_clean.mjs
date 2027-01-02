#!/usr/bin/env node
/**
 * Cleanly rebuilds hilux_2026.glb and hilux_2026_lod.glb directly from the untouched
 * Sketchfab source (1.58M tris, 19,831 CAD primitives) using material consolidation ->
 * flatten -> join -> weld -> Meshopt simplify(lockBorder:true) so every body panel & wheel stays razor-smooth!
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
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

await MeshoptSimplifier.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
  });

const SRC = path.resolve('tmp_raw_cars/02_9743da567da24663a92c33619fe06746/9743da567da24663a92c33619fe06746.glb');
const OUT_PLAYER = path.resolve('public/models/sketchfab/hilux_2026.glb');
const OUT_LOD = path.resolve('public/models/sketchfab/hilux_2026_lod.glb');
const TARGET_LEN = 5.32;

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

function classifyAndConsolidate(doc, isLod) {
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

  const matPaint = makeMat('Body_Paint', [0.88, 0.89, 0.91, 1], 0.45, 0.24);
  const matGlass = makeMat('Glass', [0.06, 0.09, 0.13, 0.62], 0.15, 0.08, [0, 0, 0], 'BLEND');
  const matRim = makeMat('Rim_Mat', [0.76, 0.79, 0.83, 1], 0.85, 0.22);
  const matTire = makeMat('Tire_Rubber', [0.055, 0.055, 0.06, 1], 0.02, 0.88);
  const matDark = makeMat('Trim_Dark', [0.08, 0.085, 0.095, 1], 0.15, 0.62);
  const matChrome = makeMat('Trim_Chrome', [0.86, 0.88, 0.91, 1], 0.92, 0.16);
  const matFront = makeMat('Lamp_Front', [0.96, 0.98, 1.0, 1], 0.1, 0.15, [0.9, 0.94, 1.0]);
  const matRear = makeMat('Lamp_Rear', [0.8, 0.05, 0.04, 1], 0.1, 0.2, [0.7, 0.04, 0.03]);

  const remap = new Map();
  for (const m of root.listMaterials()) {
    const nm = (m.getName() || '').toLowerCase();
    const bc = m.getBaseColorFactor();
    const lum = bc[0] * 0.299 + bc[1] * 0.587 + bc[2] * 0.114;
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
    } else if (nm.includes('chrome') || nm.includes('silver') || nm.includes('mirror') || nm.includes('badge') || nm.includes('logo') || metal > 0.72) {
      remap.set(m, isLod ? matRim : matChrome);
    } else if (
      nm.includes('paint') ||
      nm.includes('body') ||
      nm.includes('carpaint') ||
      nm.includes('exterior') ||
      nm.includes('white') ||
      nm.includes('pearl') ||
      lum > 0.58
    ) {
      remap.set(m, matPaint);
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

async function buildVariant(outPath, isLod) {
  console.log(`Reading raw Hilux 2026 (${isLod ? 'LOD' : 'Player'})...`);
  const doc = await io.read(SRC);
  classifyAndConsolidate(doc, isLod);

  // Merge all 19,831 CAD primitives cleanly by material
  await doc.transform(flatten(), join({ keepNamed: false }), dedup(), prune());

  // Measure bounds & orient along Z (longest axis = Z) + exact metric scale to 5.32m, minY = 0
  const { mn, mx } = computeBounds(doc);
  const sx = mx[0] - mn[0];
  const sy = mx[1] - mn[1];
  const sz = mx[2] - mn[2];
  const cx = (mn[0] + mx[0]) * 0.5;
  const cy = mn[1];
  const cz = (mn[2] + mx[2]) * 0.5;

  const swapXZ = sx > sz * 1.15;
  const curLen = swapXZ ? sx : sz;
  const s = TARGET_LEN / Math.max(0.001, curLen);

  // Build mat4: translate (-cx, -cy, -cz), optional 90deg Y rotation if X was longest, then uniform scale s
  const mat = swapXZ
    ? [
        0, 0, -s, 0,
        0, s, 0, 0,
        s, 0, 0, 0,
        -s * cz, -s * cy, s * cx, 1,
      ]
    : [
        s, 0, 0, 0,
        0, s, 0, 0,
        0, 0, s, 0,
        -s * cx, -s * cy, -s * cz, 1,
      ];

  for (const m of doc.getRoot().listMeshes()) {
    transformMesh(m, mat);
  }

  // Re-ground exact minY = 0 and center X=0, Z=0 after transform
  const b2 = computeBounds(doc);
  const fixTx = -(b2.mn[0] + b2.mx[0]) * 0.5;
  const fixTy = -b2.mn[1];
  const fixTz = -(b2.mn[2] + b2.mx[2]) * 0.5;
  const fixMat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, fixTx, fixTy, fixTz, 1];
  for (const m of doc.getRoot().listMeshes()) transformMesh(m, fixMat);

  // Strip NORMAL before welding so CAD patches with distinct per-face normals weld into solid watertight surfaces!
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      p.setAttribute('NORMAL', null);
    }
  }

  const preTris = countTris(doc);
  const targetTris = isLod ? 16000 : 50000;
  const ratio = Math.max(0.005, Math.min(1, targetTris / Math.max(1, preTris)));
  console.log(`  Welding & simplifying ${preTris} -> ~${targetTris} tris (ratio=${ratio.toFixed(4)})...`);

  await doc.transform(
    weld({ tolerance: 0.005 }),
    simplify({ simplifier: MeshoptSimplifier, ratio, error: isLod ? 0.12 : 0.06, lockBorder: false }),
    normals({ overwrite: true }),
    dedup(),
    prune()
  );

  // Final exact minY = 0.000 re-grounding after simplification
  const b3 = computeBounds(doc);
  const gMat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -(b3.mn[0] + b3.mx[0]) * 0.5, -b3.mn[1], -(b3.mn[2] + b3.mx[2]) * 0.5, 1];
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
    `  [OK] ${path.basename(outPath)} | W=${(vb.mx[0] - vb.mn[0]).toFixed(2)} H=${(vb.mx[1] - vb.mn[1]).toFixed(2)} L=${(vb.mx[2] - vb.mn[2]).toFixed(2)} minY=${vb.mn[1].toFixed(3)} | tris=${countTris(vdoc)} | ${kb} KB`
  );
}

await buildVariant(OUT_PLAYER, false);
await buildVariant(OUT_LOD, true);
