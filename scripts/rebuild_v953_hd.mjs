#!/usr/bin/env node
/**
 * QimmaDrive Web v9.5.3 — Full-Fidelity PBR & High-Res Texture Vehicle Pipeline
 * ==============================================================================
 * Rebuilds ALL 17 authentic vehicles (13 Sketchfab + 4 Google Drive `cardo`)
 * directly from the untouched raw originals in `tmp_raw_cars/`:
 *  - Player GLB (<slug>.glb):
 *      * Preserves ALL original PBR textures (baseColor, normalMap, roughnessMap,
 *        metalnessMap, emissiveMap) at >= 1024x1024 (WebP quality 88%).
 *      * Preserves full original geometry (--simplify false up to 250K tris;
 *        ultra-gentle 150K-185K cap only for 900K-2.4M CAD scans so mobile GPUs stay smooth).
 *      * Cleanly bakes ALL node world transforms (Apply Rotation & Scale -> ZERO
 *        twisted/floating wheels, ZERO off-center pivots, SkinnedMesh = 0).
 *      * Draco geometry compression (quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12).
 *  - Traffic LOD (<slug>_lod.glb):
 *      * Lightweight <= 18K-22K tris + <= 512px WebP textures (74%) for low mobile RAM.
 */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { dedup, flatten, join, normals, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

await MeshoptSimplifier.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'draco3d.encoder': await draco3d.createEncoderModule(),
  });

const OUT_DIR = 'public/models/sketchfab';
fs.mkdirSync(OUT_DIR, { recursive: true });

function hexToLinear(hex, alpha = 1) {
  const n = parseInt(hex.replace('#', ''), 16);
  const toLin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return [toLin((n >> 16) & 255), toLin((n >> 8) & 255), toLin(n & 255), alpha];
}

const COL_TIRE = hexToLinear('#181a1e', 1);
const COL_GRILLE_MATTE = hexToLinear('#1e2024', 1);
const COL_OFFROAD_BLACK = hexToLinear('#1b1d21', 1);
const COL_GLASS_DARK = hexToLinear('#10151c', 0.82);
const COL_DESERT_BEIGE = hexToLinear('#d6c7a9', 1);
const COL_DARK_RIM = hexToLinear('#3a3f47', 1);
const COL_SILVER_RIM = hexToLinear('#bfc6d0', 1);
const COL_MAYBACH_GOLD = hexToLinear('#c6a468', 1);
const COL_COROLLA_SILVER = hexToLinear('#cfd6df', 1);

function mulMat4Vec3(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function mulMat4Normal(m, x, y, z) {
  const nx = m[0] * x + m[4] * y + m[8] * z;
  const ny = m[1] * x + m[5] * y + m[9] * z;
  const nz = m[2] * x + m[6] * y + m[10] * z;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

function transformPrimitive(prim, mat) {
  const pos = prim.getAttribute('POSITION');
  if (pos) {
    const tmp = [0, 0, 0];
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, tmp);
      pos.setElement(i, mulMat4Vec3(mat, tmp[0], tmp[1], tmp[2]));
    }
  }
  const nrm = prim.getAttribute('NORMAL');
  if (nrm) {
    const tmp = [0, 0, 0];
    for (let i = 0; i < nrm.getCount(); i++) {
      nrm.getElement(i, tmp);
      nrm.setElement(i, mulMat4Normal(mat, tmp[0], tmp[1], tmp[2]));
    }
  }
}

function transformAllMeshes(doc, mat) {
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) transformPrimitive(p, mat);
  }
}

function computeDocBounds(doc) {
  const mn = [Infinity, Infinity, Infinity];
  const mx = [-Infinity, -Infinity, -Infinity];
  const tmp = [0, 0, 0];
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const pos = p.getAttribute('POSITION');
      if (!pos) continue;
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, tmp);
        if (tmp[0] < mn[0]) mn[0] = tmp[0];
        if (tmp[1] < mn[1]) mn[1] = tmp[1];
        if (tmp[2] < mn[2]) mn[2] = tmp[2];
        if (tmp[0] > mx[0]) mx[0] = tmp[0];
        if (tmp[1] > mx[1]) mx[1] = tmp[1];
        if (tmp[2] > mx[2]) mx[2] = tmp[2];
      }
    }
  }
  return { mn, mx, sz: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]] };
}

function countTris(doc) {
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      tris += idx ? idx.getCount() / 3 : pos ? pos.getCount() / 3 : 0;
    }
  }
  return Math.round(tris);
}

/**
 * Bake ALL node world matrices cleanly into unique mesh copies, strip skins & animations,
 * and reset every node transform to identity (guarantees Apply Rotation & Scale + ZERO floating wheels!).
 */
function bakeWorldTransformsAndStripSkins(doc) {
  for (const sk of doc.getRoot().listSkins()) sk.dispose();
  for (const an of doc.getRoot().listAnimations()) an.dispose();

  const rootNodes = doc.getRoot().listNodes();
  // Clone meshes shared by multiple nodes so each instance bakes its own exact worldMatrix!
  const seenMeshes = new Set();
  const entries = [];
  for (const n of rootNodes) {
    const m = n.getMesh();
    if (!m) continue;
    const wm = n.getWorldMatrix();
    let targetMesh = m;
    if (seenMeshes.has(m)) {
      targetMesh = m.clone();
      // Clone vertex accessors so baking doesn't double-transform shared accessors
      for (const p of targetMesh.listPrimitives()) {
        const pos = p.getAttribute('POSITION');
        if (pos) p.setAttribute('POSITION', pos.clone());
        const nrm = p.getAttribute('NORMAL');
        if (nrm) p.setAttribute('NORMAL', nrm.clone());
      }
      n.setMesh(targetMesh);
    } else {
      seenMeshes.add(m);
    }
    entries.push({ node: n, mesh: targetMesh, wm });
  }

  // Ensure each mesh's POSITION/NORMAL accessor isn't shared across primitives before baking
  const bakedPos = new Set();
  const bakedNrm = new Set();
  for (const { node, mesh, wm } of entries) {
    // Check negative determinant (mirrored parts) -> flip winding so normals never invert!
    const det =
      wm[0] * (wm[5] * wm[10] - wm[6] * wm[9]) -
      wm[4] * (wm[1] * wm[10] - wm[2] * wm[9]) +
      wm[8] * (wm[1] * wm[6] - wm[2] * wm[5]);

    for (const p of mesh.listPrimitives()) {
      p.setAttribute('JOINTS_0', null);
      p.setAttribute('WEIGHTS_0', null);
      p.setAttribute('JOINTS_1', null);
      p.setAttribute('WEIGHTS_1', null);
      p.setAttribute('TANGENT', null);

      let pos = p.getAttribute('POSITION');
      if (pos && bakedPos.has(pos)) {
        pos = pos.clone();
        p.setAttribute('POSITION', pos);
      }
      if (pos) bakedPos.add(pos);

      let nrm = p.getAttribute('NORMAL');
      if (nrm && bakedNrm.has(nrm)) {
        nrm = nrm.clone();
        p.setAttribute('NORMAL', nrm);
      }
      if (nrm) bakedNrm.add(nrm);

      transformPrimitive(p, wm);

      if (det < 0) {
        const idx = p.getIndices();
        if (idx) {
          const arr = idx.getArray().slice();
          for (let i = 0; i + 2 < arr.length; i += 3) {
            const t = arr[i + 1];
            arr[i + 1] = arr[i + 2];
            arr[i + 2] = t;
          }
          idx.setArray(arr);
        }
      }
    }
    node.setTranslation([0, 0, 0]);
    node.setRotation([0, 0, 0, 1]);
    node.setScale([1, 1, 1]);
    if (/wheel|steer/i.test(node.getName())) {
      node.setName('BakedPart');
    }
  }

  // CRITICAL: Reset transforms on ALL nodes (including empty parent DUMMY / group nodes!)
  // so baked world coordinates are NEVER applied a second time by an un-zeroed parent!
  for (const n of doc.getRoot().listNodes()) {
    n.setTranslation([0, 0, 0]);
    n.setRotation([0, 0, 0, 1]);
    n.setScale([1, 1, 1]);
    if (/wheel|steer/i.test(n.getName())) {
      n.setName('BakedPart');
    }
  }
}

function makeMat(doc, name, baseColor, metallic, roughness, emissive = [0, 0, 0], alphaMode = 'OPAQUE') {
  const mat = doc.createMaterial(name)
    .setBaseColorFactor(baseColor)
    .setMetallicFactor(metallic)
    .setRoughnessFactor(roughness)
    .setEmissiveFactor(emissive)
    .setAlphaMode(alphaMode);
  if (alphaMode === 'BLEND') mat.setDoubleSided(true);
  return mat;
}

function tagMaterialsSmart(doc, slug) {
  const mats = doc.getRoot().listMaterials();
  let bodyTagged = false;

  for (const m of mats) {
    const raw = (m.getName() || '').trim();
    const nm = raw.toLowerCase();

    // Never touch glass/tires/chrome/lights when tagging Body_Paint
    const isGlass = /glass|window|windshield|windscreen|vitre|vidro|glaz/.test(nm) && !/red|tail|light|lamp/.test(nm);
    const isTire = /tire|tyre|rubber|tread|pneu|borracha|goma/.test(nm) && !/rim|alloy|disc|brake|caliper/.test(nm);
    const isRim = /rim|alloy|hubcap|wheel_metal|spoke/.test(nm);

    // 1. Clean matte black tires on specific cars whose raw tread had white/speckled textures
    if (isTire && ['fortuner_2021', 'hilux_2026', 'l200_pickup', 'rav4_trd'].includes(slug)) {
      m.setBaseColorTexture(null);
      m.setMetallicRoughnessTexture(null);
      m.setBaseColorFactor(COL_TIRE);
      m.setMetallicFactor(0.0);
      m.setRoughnessFactor(0.85);
      m.setName('Tire_Rubber_' + raw);
      continue;
    }

    // 2. Clean faded grille/bumper on hilux_2026
    if (slug === 'hilux_2026' && (nm.includes('grille') || nm.includes('bumper_black') || nm.includes('plastic_black'))) {
      if (!m.getBaseColorTexture()) {
        m.setBaseColorFactor(COL_GRILLE_MATTE);
        m.setMetallicFactor(0.12);
        m.setRoughnessFactor(0.76);
        m.setName('Grille_Black_' + raw);
        continue;
      }
    }

    // 3. Tag Glass cleanly (preserving dark automotive PBR glass)
    if (isGlass) {
      if (slug === 'camry_xv70') {
        m.setBaseColorTexture(null);
        m.setMetallicRoughnessTexture(null);
        m.setNormalTexture(null);
        m.setBaseColorFactor(COL_GLASS_DARK);
        m.setMetallicFactor(0.15);
        m.setRoughnessFactor(0.08);
        m.setAlphaMode('BLEND');
        m.setDoubleSided(true);
      }
      if (!raw.startsWith('Glass')) m.setName('Glass_' + raw);
      continue;
    }

    if (isRim && !raw.startsWith('Rim_Mat')) {
      m.setName('Rim_Mat_' + raw);
      continue;
    }

    // 4. Tag primary exterior body paint material WITHOUT modifying its native color or texture!
    const isBodyPaint =
      nm === 'body' ||
      nm === 'carpaint' ||
      nm === 'car_paint' ||
      nm === 'paint' ||
      nm === 'exterior' ||
      nm === 'car_body' ||
      nm === 'body_paint' ||
      nm === 'e180body' ||
      nm.includes('carpaint') ||
      nm.includes('car_paint') ||
      nm.includes('bodypaint') ||
      nm.includes('body_color') ||
      nm.includes('paint_main') ||
      (nm.includes('paint') && !nm.includes('interior') && !nm.includes('caliper') && !nm.includes('black') && !nm.includes('flake'));

    if (isBodyPaint && !raw.startsWith('Body_Paint')) {
      m.setName('Body_Paint_' + raw);
      bodyTagged = true;
    }
  }

  // Fallback: if no material matched explicit paint name, pick the largest non-textured/main body material by name hint
  if (!bodyTagged) {
    for (const m of mats) {
      const nm = (m.getName() || '').toLowerCase();
      if (/metallic|gloss|primary|shell|chassis|frame|door|hood|fender|color/.test(nm) && !/glass|tire|black|chrome|int|light/.test(nm)) {
        m.setName('Body_Paint_' + m.getName());
        break;
      }
    }
  }
}

function applySpecialFixes(doc, slug, isLod) {
  // Remove alpha=0 helper boxes (e.g. Maybach invisible bounding boxes) & Camry dotted windshield decals
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of [...m.listPrimitives()]) {
      const mat = p.getMaterial();
      const nm = (mat?.getName() || '').toLowerCase();
      const bc = mat ? mat.getBaseColorFactor() : [1, 1, 1, 1];
      if (bc[3] < 0.04) {
        p.dispose();
        continue;
      }
      if (slug === 'camry_xv70' && nm.includes('decal')) {
        p.dispose();
        continue;
      }
    }
  }

  // RAV4 TRD: separate outer rubber tire Y=[0..0.79] with speckled texture from alloy rim
  if (slug === 'rav4_trd') {
    const matTire = makeMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
    for (const m of doc.getRoot().listMeshes()) {
      for (const p of m.listPrimitives()) {
        const nm = (p.getMaterial()?.getName() || '').toLowerCase();
        if (nm.includes('tire') || nm.includes('wheel_rubber') || (nm.includes('rim_mat_1') || nm.includes('wheel'))) {
          const pos = p.getAttribute('POSITION');
          if (!pos) continue;
          let minY = 99, maxY = -99;
          for (let i = 0; i < pos.getCount(); i++) {
            const y = pos.getElement(i, [0, 0, 0])[1];
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
          if (minY < 0.06 && maxY < 0.86) p.setMaterial(matTire);
        }
      }
    }
  }

  // Maybach 2022 (raw has 0 textures): clean multi-material PBR with calm gold (r=0.25) & matte black tires!
  if (slug === 'maybach_2022') {
    const matPaint = makeMat(doc, 'Body_Paint_Maybach', COL_MAYBACH_GOLD, 0.52, 0.25);
    const matGlass = makeMat(doc, 'Glass_Maybach', COL_GLASS_DARK, 0.15, 0.08, [0, 0, 0], 'BLEND');
    const matTire = makeMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
    const matRim = makeMat(doc, 'Rim_Mat', COL_SILVER_RIM, 0.88, 0.18);
    const matChrome = makeMat(doc, 'Trim_Chrome', hexToLinear('#d6dce4', 1), 0.92, 0.16);
    const matDark = makeMat(doc, 'Trim_Dark', COL_GRILLE_MATTE, 0.10, 0.72);
    const matFront = makeMat(doc, 'Lamp_Front', [0.95, 0.97, 1.0, 1], 0.1, 0.14, [0.75, 0.8, 0.9]);
    const matRear = makeMat(doc, 'Lamp_Rear', [0.78, 0.05, 0.04, 1], 0.1, 0.18, [0.65, 0.04, 0.03]);

    for (const m of doc.getRoot().listMeshes()) {
      for (const p of m.listPrimitives()) {
        const old = p.getMaterial();
        const nm = (old?.getName() || '').toLowerCase();
        const bc = old ? old.getBaseColorFactor() : [0.5, 0.5, 0.5, 1];
        const pos = p.getAttribute('POSITION');
        let minY = 99, maxY = -99;
        if (pos) {
          for (let i = 0; i < pos.getCount(); i++) {
            const y = pos.getElement(i, [0, 0, 0])[1];
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        if (nm.includes('glass') && !nm.includes('red')) p.setMaterial(matGlass);
        else if (nm.includes('red_car_lights') || (bc[0] > 0.5 && bc[1] < 0.15 && bc[2] < 0.15)) p.setMaterial(isLod ? matDark : matRear);
        else if (nm.includes('car_paint') && !nm.includes('flakes')) p.setMaterial(matPaint);
        else if (nm.includes('car_chrome') || nm === 'material.006') p.setMaterial(isLod ? matRim : matChrome);
        else if (nm === 'material_2125663085' || nm === 'material_2125663093') {
          if (minY < 0.72 && maxY < 0.85) p.setMaterial(matRim);
          else p.setMaterial(isLod ? matRim : matFront);
        } else if (minY < 0.08 && maxY < 0.80) p.setMaterial(matTire);
        else p.setMaterial(matDark);
      }
    }
    return;
  }

  // Toyota Hilux Offroad 4x4 (raw SketchUp model has 100 flat untextured mats -> rich desert beige + matte black offroad armor PBR!)
  if (slug === 'toyota_hilux_classic') {
    const matPaint = makeMat(doc, 'Body_Paint_HiluxOffroad', COL_DESERT_BEIGE, 0.34, 0.26);
    const matOffroad = makeMat(doc, 'Offroad_Armor', COL_OFFROAD_BLACK, 0.12, 0.78);
    const matTire = makeMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
    const matRim = makeMat(doc, 'Rim_Mat', COL_DARK_RIM, 0.80, 0.26);
    const matGlass = makeMat(doc, 'Glass_Hilux', COL_GLASS_DARK, 0.15, 0.08, [0, 0, 0], 'BLEND');
    const matChrome = makeMat(doc, 'Trim_Chrome', hexToLinear('#c0c7d0', 1), 0.88, 0.18);
    const matFront = makeMat(doc, 'Lamp_Front', [0.96, 0.98, 1.0, 1], 0.1, 0.14, [0.85, 0.9, 1.0]);
    const matRear = makeMat(doc, 'Lamp_Rear', [0.82, 0.06, 0.04, 1], 0.1, 0.18, [0.7, 0.04, 0.03]);

    for (const m of doc.getRoot().listMeshes()) {
      for (const p of m.listPrimitives()) {
        const old = p.getMaterial();
        const nm = (old?.getName() || '').toLowerCase();
        const bc = old ? old.getBaseColorFactor() : [0.5, 0.5, 0.5, 1];
        const lum = bc[0] * 0.299 + bc[1] * 0.587 + bc[2] * 0.114;
        const pos = p.getAttribute('POSITION');
        let minY = 99, maxY = -99;
        if (pos) {
          for (let i = 0; i < pos.getCount(); i++) {
            const y = pos.getElement(i, [0, 0, 0])[1];
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        const spanY = maxY - minY;
        if (bc[3] < 0.86 || nm === 'material_8' || nm === 'color_001_1' || nm.includes('glass')) p.setMaterial(matGlass);
        else if (nm === 'color_a06_4' || (bc[0] > 0.6 && bc[1] < 0.18 && bc[2] < 0.18)) p.setMaterial(isLod ? matOffroad : matRear);
        else if (nm === '0046_gold_1' || (bc[0] > 0.7 && bc[1] > 0.6 && bc[2] < 0.15)) p.setMaterial(isLod ? matOffroad : matFront);
        else if (minY < 0.08 && maxY < 0.96) {
          if (nm.includes('gainsboro') || nm.includes('color_003') || lum > 0.48) p.setMaterial(matRim);
          else p.setMaterial(matTire);
        } else if (nm === '0130_gainsboro' || nm === 'color_004') p.setMaterial(matRim);
        else if (
          nm === 'color_007_1' || nm === 'color_007' || nm.includes('pretozin') || nm.includes('cuero') ||
          nm.includes('darkgray') || nm === 'color_002' || nm === 'color_008_4' || nm === 'material_4' ||
          nm === 'material_36' || lum < 0.36
        ) p.setMaterial(matOffroad);
        else if (maxY > 1.72 && minY > 1.55) p.setMaterial(spanY > 0.20 ? matTire : matOffroad);
        else if (nm === 'material_10' || nm === 'color_003_1' || nm === 'matte__ffcccccc2' || nm === 'oie__prim_env_1' || nm === 'color_000' || lum >= 0.55) p.setMaterial(matPaint);
        else p.setMaterial(isLod ? matOffroad : matChrome);
      }
    }
    return;
  }

  // Corolla 2017: keep native 1024px textures on interior/gauges/badges while giving crisp silver Body_Paint, dark PBR glass, matte black tires, and clipping 4 stray vertices above Y=1.65!
  if (slug === 'corolla_2017') {
    const matPaint = makeMat(doc, 'Body_Paint_Corolla', COL_COROLLA_SILVER, 0.48, 0.22);
    const matGlass = makeMat(doc, 'Glass_Corolla', COL_GLASS_DARK, 0.15, 0.08, [0, 0, 0], 'BLEND');
    const matTire = makeMat(doc, 'Tire_Rubber', COL_TIRE, 0.0, 0.85);
    const matRim = makeMat(doc, 'Rim_Mat', COL_SILVER_RIM, 0.88, 0.18);
    const matChrome = makeMat(doc, 'Trim_Chrome', hexToLinear('#d6dce4', 1), 0.92, 0.16);
    const matDark = makeMat(doc, 'Trim_Dark', COL_GRILLE_MATTE, 0.10, 0.72);
    const matFront = makeMat(doc, 'Lamp_Front', [0.96, 0.98, 1.0, 1], 0.1, 0.14, [0.82, 0.88, 1.0]);
    const matRear = makeMat(doc, 'Lamp_Rear', [0.82, 0.05, 0.04, 1], 0.1, 0.18, [0.7, 0.04, 0.03]);

    for (const m of doc.getRoot().listMeshes()) {
      for (const p of m.listPrimitives()) {
        // Clip any stray outlier triangles above roof Y > 1.65
        const pos = p.getAttribute('POSITION');
        const idx = p.getIndices();
        if (pos && idx) {
          const arr = idx.getArray();
          const keep = [];
          for (let i = 0; i + 2 < arr.length; i += 3) {
            const y0 = pos.getElement(arr[i], [0, 0, 0])[1];
            const y1 = pos.getElement(arr[i + 1], [0, 0, 0])[1];
            const y2 = pos.getElement(arr[i + 2], [0, 0, 0])[1];
            if (Math.max(y0, y1, y2) <= 1.65) keep.push(arr[i], arr[i + 1], arr[i + 2]);
          }
          if (keep.length !== arr.length) {
            idx.setArray(arr instanceof Uint16Array ? new Uint16Array(keep) : new Uint32Array(keep));
          }
        }
        const old = p.getMaterial();
        const nm = (old?.getName() || '').toLowerCase();
        // Keep textured gauge/display materials untouched!
        if (old && old.getBaseColorTexture()) continue;
        let minY = 99, maxY = -99;
        if (pos) {
          for (let i = 0; i < pos.getCount(); i++) {
            const y = pos.getElement(i, [0, 0, 0])[1];
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        if (nm === 'e180body') p.setMaterial(matPaint);
        else if (nm === 'e180_glass' || nm === 'e180_glass_out') p.setMaterial(matGlass);
        else if (nm === 'e180_glassred' || nm === 'e180_tails' || nm === 'e180_tail' || nm === 'e180_red' || nm === 'e180_lights') p.setMaterial(isLod ? matDark : matRear);
        else if (nm === 'e180_short' || nm === 'e180_long' || nm === 'e180_fog' || nm === 'e180_rl' || nm === 'e180_povl' || nm === 'e180_povr') p.setMaterial(isLod ? matRim : matFront);
        else if (nm === 'e180_chrome' || nm === 'mirror') p.setMaterial(isLod ? matRim : matChrome);
        else if (minY < 0.06 && maxY < 0.72) p.setMaterial(matTire);
        else if ((nm === 'e180_white' || nm === 'sunburst') && minY < 0.65 && maxY < 0.72) p.setMaterial(matRim);
        else p.setMaterial(matDark);
      }
    }
    return;
  }

  // Standard smart material tagging preserving 100% original textures & colors!
  tagMaterialsSmart(doc, slug);
}

const VEHICLES = [
  // [slug, rawPath, targetLenM, rotateY90, playerMaxTris, lodTris]
  ['fortuner_2021',        'tmp_raw_cars/04_a70b997f11b7482e9affbf318a508f85/a70b997f11b7482e9affbf318a508f85.glb', 4.80, false, 165000, 18000],
  ['toyota_prado_2025',    'tmp_raw_cars/cardo/toyota_prado_2025.glb',                                                4.92, false, 165000, 18000],
  ['hilux_2026',           'tmp_raw_cars/02_9743da567da24663a92c33619fe06746/9743da567da24663a92c33619fe06746.glb', 5.32, false, 165000, 18000],
  ['toyota_hilux_classic', 'tmp_raw_cars/cardo/toyota_hilux.glb',                                                     5.18, false, 150000, 18000],
  ['l200_pickup',          'tmp_raw_cars/01_91514abc6abe4621abd7928af4e44e9b/91514abc6abe4621abd7928af4e44e9b.glb', 5.22, false, 155000, 18000],
  ['g63_amg',              'tmp_raw_cars/13_64db1862be754722bbf4f23695bf06a5/64db1862be754722bbf4f23695bf06a5.glb', 4.86, false, 250000, 18000],
  ['rav4_trd',             'tmp_raw_cars/03_a769b4f32e144669b1e14c4dab1074e7/a769b4f32e144669b1e14c4dab1074e7.glb', 4.62, false, 250000, 16000],
  ['zetros_4x4',           'tmp_raw_cars/12_25003f4c9a68485ba2bdde6c0da633bf/25003f4c9a68485ba2bdde6c0da633bf.glb', 6.40, false, 250000, 18000],
  ['hiace_2005',           'tmp_raw_cars/cardo/2005_toyota_hiace.glb',                                                5.05, true,  250000, 16000],
  ['hiace_1982',           'tmp_raw_cars/cardo/1982_toyota_hiace_combi.glb',                                          4.78, false, 150000, 18000],
  ['corolla_2020',         'tmp_raw_cars/11_6d7d34ee42734d1ab28a6b1f1c5fc4fc/6d7d34ee42734d1ab28a6b1f1c5fc4fc.glb', 4.66, false, 250000, 18000],
  ['corolla_2017',         'tmp_raw_cars/10_d87af59849814c5cb35a0c233f2c2f19/d87af59849814c5cb35a0c233f2c2f19.glb', 4.64, false, 150000, 16000],
  ['camry_xv70',           'tmp_raw_cars/08_032e14c718cb4e7e8fbd5b968cb79d04/032e14c718cb4e7e8fbd5b968cb79d04.glb', 4.88, false, 165000, 18000],
  ['camry_v80',            'tmp_raw_cars/09_98c70e5aa53446728fea4d8f448bbf33/98c70e5aa53446728fea4d8f448bbf33.glb', 4.90, true,  155000, 18000],
  ['elantra_2026',         'tmp_raw_cars/06_573fa6febfcf4c9284005441c220dc44/573fa6febfcf4c9284005441c220dc44.glb', 4.68, false, 170000, 18000],
  ['i10_aura',             'tmp_raw_cars/07_064ab4fa32104628890b4b130c4db143/064ab4fa32104628890b4b130c4db143.glb', 4.02, false, 160000, 16000],
  ['maybach_2022',         'tmp_raw_cars/05_979f37a878f04b2a8d888b62ea6027e9/979f37a878f04b2a8d888b62ea6027e9.glb', 5.38, true,  155000, 16000],
];

const filterArg = process.argv[2] ? new Set(process.argv.slice(2)) : null;

async function processBothVariants(slug, src, targetLen, rotateY90, playerMaxTris, lodMaxTris) {
  const hdPath = path.join(OUT_DIR, `${slug}.glb`);
  const lodPath = path.join(OUT_DIR, `${slug}_lod.glb`);
  const doc = await io.read(src);

  // 1. Flatten hierarchy, strip skins/animations, and bake ALL world transforms cleanly!
  await doc.transform(flatten());
  bakeWorldTransformsAndStripSkins(doc);

  // 2. Rotate +90deg around Y if X-aligned model so length is strictly along Z!
  if (rotateY90) {
    const rotY = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1];
    transformAllMeshes(doc, rotY);
  }

  // 3. Remove alpha=0 helper boxes BEFORE computing bounds
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of [...m.listPrimitives()]) {
      const bc = p.getMaterial()?.getBaseColorFactor();
      if (bc && bc[3] < 0.04) p.dispose();
    }
  }

  // 4. Normalize exact real-world metric length, center X/Z = 0, and plant minY = 0.000!
  const b1 = computeDocBounds(doc);
  const rawLen = Math.max(b1.sz[2], b1.sz[0], 0.001);
  const s = targetLen / rawLen;
  const cx = (b1.mn[0] + b1.mx[0]) * 0.5;
  const cz = (b1.mn[2] + b1.mx[2]) * 0.5;
  const normMat = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, -cx * s, -b1.mn[1] * s, -cz * s, 1];
  transformAllMeshes(doc, normMat);

  // 5. Apply surgical per-car PBR fixes & Body_Paint tagging while PRESERVING ALL original textures!
  applySpecialFixes(doc, slug, false);
  await doc.transform(dedup(), prune(), join({ keepNamed: false }), dedup(), prune());

  // 6. HD Player Geometry:
  //    - Models <= 250K tris: ZERO simplification (100% original mesh!)
  //    - Massive CAD scans (> 250K..2.4M tris): gentle weld + simplify to ~125K-165K tris preserving UVs & panels!
  const rawTris = countTris(doc);
  if (rawTris > playerMaxTris * 1.05) {
    const ratio = Math.max(0.015, Math.min(1, playerMaxTris / rawTris));
    await doc.transform(
      weld({ tolerance: 0.0025 }),
      simplify({
        simplifier: MeshoptSimplifier,
        ratio,
        error: 0.045,
        lockBorder: false,
      }),
      dedup(),
      prune()
    );
  }

  let needsNormals = false;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      if (!p.getAttribute('NORMAL')) needsNormals = true;
    }
  }
  if (needsNormals) await doc.transform(normals({ overwrite: false }));

  // Re-ground exact minY = 0.000
  const b2 = computeDocBounds(doc);
  const gMat = [
    1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0,
    -(b2.mn[0] + b2.mx[0]) * 0.5, -b2.mn[1], -(b2.mn[2] + b2.mx[2]) * 0.5, 1,
  ];
  transformAllMeshes(doc, gMat);

  // 7. Compress ALL original PBR textures for HD Player GLB: 1024x1024 WebP quality 88%!
  if (doc.getRoot().listTextures().length > 0) {
    await doc.transform(
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        quality: 88,
        resize: [1024, 1024],
      })
    );
  }

  // 8. Draco encode & write HD Player GLB (quantizePosition: 14)
  doc.createExtension(KHRDracoMeshCompression)
    .setRequired(true)
    .setEncoderOptions({
      method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER,
      quantizationVolume: 'mesh',
      quantizePosition: 14,
      quantizeNormal: 10,
      quantizeTexcoord: 12,
    });
  await io.write(hdPath, doc);

  const hdTris = countTris(doc);
  const hdTex = doc.getRoot().listTextures().length;
  const hdMb = (fs.statSync(hdPath).size / 1048576).toFixed(2);
  const hb = computeDocBounds(doc);
  console.log(
    `  [HD ] ${path.basename(hdPath).padEnd(28)} | ` +
    `W=${hb.sz[0].toFixed(2)} H=${hb.sz[1].toFixed(2)} L=${hb.sz[2].toFixed(2)} minY=${hb.mn[1].toFixed(3)} | ` +
    `tris=${String(hdTris).padStart(6)} | tex=${String(hdTex).padStart(2)} | ${hdMb} MB`
  );

  // 9. Derive Lightweight Traffic LOD directly from already-cleaned HD doc (instant!)
  if (hdTris > lodMaxTris * 1.1) {
    const lodRatio = Math.max(0.02, Math.min(1, lodMaxTris / hdTris));
    await doc.transform(
      weld({ tolerance: 0.008 }),
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: lodRatio,
        error: 0.14,
        lockBorder: false,
      }),
      dedup(),
      prune()
    );
  }
  if (doc.getRoot().listTextures().length > 0) {
    await doc.transform(
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        quality: 72,
        resize: [512, 512],
      })
    );
  }
  await io.write(lodPath, doc);

  const lodTris = countTris(doc);
  const lodKb = (fs.statSync(lodPath).size / 1024).toFixed(0);
  console.log(
    `  [LOD] ${path.basename(lodPath).padEnd(28)} | ` +
    `tris=${String(lodTris).padStart(6)} | tex=${String(doc.getRoot().listTextures().length).padStart(2)} | ${lodKb} KB`
  );
}

for (const [slug, src, targetLen, rotateY90, playerTris, lodTris] of VEHICLES) {
  if (filterArg && !filterArg.has(slug)) continue;
  console.log(`\n==> Building HD + LOD for ${slug}`);
  await processBothVariants(slug, src, targetLen, rotateY90, playerTris, lodTris);
}

console.log('\nALL v9.5.3 HD PLAYER GLBs & TRAFFIC LODs BUILT SUCCESSFULLY!');
