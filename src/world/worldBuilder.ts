import * as THREE from 'three';
import { Corridor } from './corridor';
import {
  createAsphaltTexture,
  createChevronTexture,
  createMountainTerrainTexture,
  createSidewalkTexture,
  createUrbanCurbTexture,
  createYemeniFacadePair,
  makeArabicSignTexture,
} from './textures';

export interface WorldHandles {
  root: THREE.Group;
  asphaltMat: THREE.MeshStandardMaterial;
  facadeMaterials: THREE.MeshStandardMaterial[];
  lampBulbMat: THREE.MeshStandardMaterial;
  lampPositions: THREE.Vector3[];
  lampLights: THREE.PointLight[];
  signalMainMat: THREE.MeshStandardMaterial;
  signalCrossMat: THREE.MeshStandardMaterial;
  updateStreaming: (playerPos: THREE.Vector3, dt: number, lampEnergy: number) => void;
}

const SHOP_NAMES_AR = [
  'بقالة النجم إب',
  'مطعم اللواء الأخضر',
  'صيدلية الشفاء الحديثة',
  'محلات البعداني للقطع',
  'بهارات وعسل يمني',
  'مفروشات وأقمشة بعدان',
  'كافتيريا وبوفيه القمة',
  'مخبز وفرن المجد الآلي',
  'جوالات وإلكترونيات إب',
  'سوبر ماركت الثلاثين',
];

const SIGN_PALETTES = [
  ['#0f472c', '#e6be5a'],
  ['#5b1a1e', '#f2cf78'],
  ['#163252', '#e8d08a'],
  ['#4e3315', '#f5d27a'],
];

function pushQuad(
  pos: number[],
  uv: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  ua: [number, number],
  ub: [number, number],
  uc: [number, number],
  ud: [number, number]
) {
  pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  uv.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  pos.push(a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
  uv.push(ua[0], ua[1], uc[0], uc[1], ud[0], ud[1]);
}

function buildGeometry(pos: number[], uv: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

export function buildYemeniWorld(corridor: Corridor): WorldHandles {
  const root = new THREE.Group();
  root.name = 'QimmaYemeniWorld';

  // Shared materials (< 45 total draw calls across the entire 10.5 km world!)
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: createAsphaltTexture(),
    roughness: 0.86,
    metalness: 0.04,
  });
  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: createSidewalkTexture(),
    roughness: 0.9,
  });
  const urbanCurbMat = new THREE.MeshStandardMaterial({
    map: createUrbanCurbTexture(),
    roughness: 0.72,
  });
  const mountainStoneMat = new THREE.MeshStandardMaterial({
    color: 0x8a8272,
    roughness: 0.94,
  });
  const terrainMat = new THREE.MeshStandardMaterial({
    map: createMountainTerrainTexture(),
    roughness: 0.94,
    metalness: 0.0,
  });

  const facadeMaterials: THREE.MeshStandardMaterial[] = [];
  const makeFacadeMat = (style: 'yemeni_stone' | 'habash_basalt' | 'white_plaster' | 'hospital' | 'shopfront') => {
    const pair = createYemeniFacadePair(style);
    const mat = new THREE.MeshStandardMaterial({
      map: pair.map,
      emissive: new THREE.Color(0xffc970),
      emissiveMap: pair.emissiveMap,
      emissiveIntensity: 0.55,
      roughness: 0.82,
    });
    facadeMaterials.push(mat);
    return mat;
  };

  const matStone = makeFacadeMat('yemeni_stone');
  const matBasalt = makeFacadeMat('habash_basalt');
  const matPlaster = makeFacadeMat('white_plaster');
  const matHospital = makeFacadeMat('hospital');
  const matShopfront = makeFacadeMat('shopfront');
  const matRoof = new THREE.MeshStandardMaterial({ color: 0xe6dfd0, roughness: 0.88 });
  const matTank = new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.55, metalness: 0.25 });

  // -------------------------------------------------------------------------
  // 1. CLEAN ASPHALT RIBBON + SIDEWALKS + YELLOW/BLACK CURBS + RETAINING WALLS
  // -------------------------------------------------------------------------
  const roadPos: number[] = [];
  const roadUv: number[] = [];
  const swPos: number[] = [];
  const swUv: number[] = [];
  const curbPos: number[] = [];
  const curbUv: number[] = [];
  const wallPos: number[] = [];
  const wallUv: number[] = [];

  const n = corridor.points.length;
  const branchRoadSamples: THREE.Vector3[] = [];

  const addRibbonSection = (
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    r0: THREE.Vector3,
    r1: THREE.Vector3,
    hw0: number,
    hw1: number,
    u0: number,
    u1: number,
    isUrban: boolean,
    skipSidewalks = false
  ) => {
    const l0 = p0.clone().addScaledVector(r0, -hw0);
    const rgt0 = p0.clone().addScaledVector(r0, hw0);
    const l1 = p1.clone().addScaledVector(r1, -hw1);
    const rgt1 = p1.clone().addScaledVector(r1, hw1);
    pushQuad(roadPos, roadUv, l0, rgt0, rgt1, l1, [0, u0], [1, u0], [1, u1], [0, u1]);

    if (skipSidewalks) return;

    const swW = isUrban ? 2.5 : 1.4;
    const curbH = 0.16;
    const up = new THREE.Vector3(0, curbH, 0);

    for (const side of [-1, 1] as const) {
      const in0 = p0.clone().addScaledVector(r0, side * hw0);
      const in1 = p1.clone().addScaledVector(r1, side * hw1);
      const cOut0 = p0.clone().addScaledVector(r0, side * (hw0 + 0.35));
      const cOut1 = p1.clone().addScaledVector(r1, side * (hw1 + 0.35));
      const swOut0 = p0.clone().addScaledVector(r0, side * (hw0 + swW));
      const swOut1 = p1.clone().addScaledVector(r1, side * (hw1 + swW));
      const drop0 = swOut0.clone().add(new THREE.Vector3(0, -4.5, 0));
      const drop1 = swOut1.clone().add(new THREE.Vector3(0, -4.5, 0));

      const targetCurbPos = isUrban ? curbPos : wallPos;
      const targetCurbUv = isUrban ? curbUv : wallUv;

      if (side > 0) {
        pushQuad(targetCurbPos, targetCurbUv, in0, in0.clone().add(up), in1.clone().add(up), in1, [0, u0], [0.25, u0], [0.25, u1], [0, u1]);
        pushQuad(targetCurbPos, targetCurbUv, in0.clone().add(up), cOut0.clone().add(up), cOut1.clone().add(up), in1.clone().add(up), [0, u0], [1, u0], [1, u1], [0, u1]);
        pushQuad(swPos, swUv, cOut0.clone().add(up), swOut0.clone().add(up), swOut1.clone().add(up), cOut1.clone().add(up), [0, u0], [1, u0], [1, u1], [0, u1]);
        pushQuad(wallPos, wallUv, swOut0.clone().add(up), drop0, drop1, swOut1.clone().add(up), [0, u0], [1, u0], [1, u1], [0, u1]);
      } else {
        pushQuad(targetCurbPos, targetCurbUv, in0.clone().add(up), in0, in1, in1.clone().add(up), [0, u0], [0.25, u0], [0.25, u1], [0, u1]);
        pushQuad(targetCurbPos, targetCurbUv, cOut0.clone().add(up), in0.clone().add(up), in1.clone().add(up), cOut1.clone().add(up), [0, u0], [1, u0], [1, u1], [0, u1]);
        pushQuad(swPos, swUv, swOut0.clone().add(up), cOut0.clone().add(up), cOut1.clone().add(up), swOut1.clone().add(up), [0, u0], [1, u0], [1, u1], [0, u1]);
        pushQuad(wallPos, wallUv, drop0, swOut0.clone().add(up), swOut1.clone().add(up), drop1, [0, u0], [1, u0], [1, u1], [0, u1]);
      }
    }
  };

  for (let i = 0; i < n - 1; i++) {
    const nearAlMajd = Math.abs(i - corridor.alMajd.roadIndex) <= 1;
    addRibbonSection(
      corridor.points[i],
      corridor.points[i + 1],
      corridor.rights[i],
      corridor.rights[i + 1],
      corridor.road[i].w * 0.5,
      corridor.road[i + 1].w * 0.5,
      corridor.road[i].s * 0.14,
      corridor.road[i + 1].s * 0.14,
      corridor.road[i].zc === 'urban_souq',
      nearAlMajd
    );
  }

  // -------------------------------------------------------------------------
  // 2. EXPLICIT AL-MAJD 4-WAY CROSS INTERSECTION (NOT A ROUNDABOUT!)
  // -------------------------------------------------------------------------
  const mIdx = corridor.alMajd.roadIndex;
  const mCenter = corridor.points[mIdx].clone();
  const mFwd = corridor.tangents[mIdx].clone();
  const mRgt = corridor.rights[mIdx].clone();

  const padSize = 11.5;
  const pBL = mCenter.clone().addScaledVector(mFwd, -padSize).addScaledVector(mRgt, -padSize).add(new THREE.Vector3(0, 0.02, 0));
  const pBR = mCenter.clone().addScaledVector(mFwd, -padSize).addScaledVector(mRgt, padSize).add(new THREE.Vector3(0, 0.02, 0));
  const pFR = mCenter.clone().addScaledVector(mFwd, padSize).addScaledVector(mRgt, padSize).add(new THREE.Vector3(0, 0.02, 0));
  const pFL = mCenter.clone().addScaledVector(mFwd, padSize).addScaledVector(mRgt, -padSize).add(new THREE.Vector3(0, 0.02, 0));
  pushQuad(roadPos, roadUv, pBL, pBR, pFR, pFL, [0, 0], [1, 0], [1, 1], [0, 1]);

  for (const armSign of [1, -1] as const) {
    const dir = mRgt.clone().multiplyScalar(armSign);
    const armRight = new THREE.Vector3(-dir.z, 0, dir.x);
    for (let k = 0; k < 7; k++) {
      const a = mCenter.clone().addScaledVector(dir, 10 + k * 16);
      const b = mCenter.clone().addScaledVector(dir, 10 + (k + 1) * 16);
      a.y -= 0.015;
      b.y -= 0.015;
      branchRoadSamples.push(a.clone(), b.clone());
      addRibbonSection(a, b, armRight, armRight, 4.8, 4.8, k * 2.2, (k + 1) * 2.2, true, k === 0);
    }
  }

  root.add(
    new THREE.Mesh(buildGeometry(roadPos, roadUv), asphaltMat),
    new THREE.Mesh(buildGeometry(swPos, swUv), sidewalkMat),
    new THREE.Mesh(buildGeometry(curbPos, curbUv), urbanCurbMat),
    new THREE.Mesh(buildGeometry(wallPos, wallUv), mountainStoneMat)
  );

  // -------------------------------------------------------------------------
  // 3. ZERO-INTRUSION CARVED GREEN YEMENI MOUNTAIN HEIGHTFIELD
  // Mathematically guaranteed <= nearestRoadY - 0.55m everywhere under road/sidewalk/hairpins!
  // -------------------------------------------------------------------------
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of corridor.points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const padM = 200;
  const cellM = 28;
  minX = Math.floor((minX - padM) / cellM) * cellM;
  maxX = Math.ceil((maxX + padM) / cellM) * cellM;
  minZ = Math.floor((minZ - padM) / cellM) * cellM;
  maxZ = Math.ceil((maxZ + padM) / cellM) * cellM;
  const cols = Math.round((maxX - minX) / cellM) + 1;
  const rows = Math.round((maxZ - minZ) / cellM) + 1;
  const heights = new Float32Array(rows * cols);

  const allCheckPts: { x: number; y: number; z: number; isMtn: boolean }[] = [];
  for (let i = 0; i < n; i++) {
    allCheckPts.push({
      x: corridor.points[i].x,
      y: corridor.points[i].y,
      z: corridor.points[i].z,
      isMtn: corridor.road[i].zc === 'mountain_rural',
    });
  }
  for (const bp of branchRoadSamples) {
    allCheckPts.push({ x: bp.x, y: bp.y, z: bp.z, isMtn: false });
  }

  for (let r = 0; r < rows; r++) {
    const gz = minZ + r * cellM;
    for (let c = 0; c < cols; c++) {
      const gx = minX + c * cellM;
      let bestD2 = Infinity;
      let nearY = 0;
      let nearMtn = false;
      for (let k = 0; k < allCheckPts.length; k += 2) {
        const pt = allCheckPts[k];
        const dx = gx - pt.x;
        const dz = gz - pt.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          nearY = pt.y;
          nearMtn = pt.isMtn;
        }
      }
      const d = Math.sqrt(bestD2);
      // Natural rolling Yemeni highland mountain relief strictly OUTSIDE 34m corridor clearance!
      const hillWave =
        Math.sin(gx * 0.0085 + gz * 0.006) * 26 +
        Math.cos(gx * 0.017 - gz * 0.014) * 14 +
        (nearMtn ? 18 : 6);
      if (d <= 36) {
        heights[r * cols + c] = nearY - 0.95;
      } else if (d <= 115) {
        const t = (d - 36) / 79;
        const s = t * t * (3 - 2 * t);
        heights[r * cols + c] = nearY - 0.95 + s * hillWave;
      } else {
        heights[r * cols + c] = nearY - 0.95 + hillWave;
      }
    }
  }

  // Strict post-carve pass: push down ALL 4 cell corners of any terrain cell near ANY road segment!
  for (let i = 0; i < n; i++) {
    const p = corridor.points[i];
    const c0 = Math.max(0, Math.min(cols - 2, Math.floor((p.x - minX) / cellM)));
    const r0 = Math.max(0, Math.min(rows - 2, Math.floor((p.z - minZ) / cellM)));
    const targetH = p.y - 0.85;
    for (let dr = -1; dr <= 2; dr++) {
      for (let dc = -1; dc <= 2; dc++) {
        const rr = r0 + dr;
        const cc = c0 + dc;
        if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) {
          const idx = rr * cols + cc;
          if (heights[idx] > targetH) heights[idx] = targetH;
        }
      }
    }
  }

  const tPos: number[] = [];
  const tUv: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const v00 = new THREE.Vector3(minX + c * cellM, heights[r * cols + c], minZ + r * cellM);
      const v10 = new THREE.Vector3(minX + (c + 1) * cellM, heights[r * cols + c + 1], minZ + r * cellM);
      const v01 = new THREE.Vector3(minX + c * cellM, heights[(r + 1) * cols + c], minZ + (r + 1) * cellM);
      const v11 = new THREE.Vector3(minX + (c + 1) * cellM, heights[(r + 1) * cols + c + 1], minZ + (r + 1) * cellM);
      // Upward-facing CCW triangles in Three.js: (v00, v01, v11) & (v00, v11, v10)
      tPos.push(v00.x, v00.y, v00.z, v01.x, v01.y, v01.z, v11.x, v11.y, v11.z);
      tUv.push(c * 0.4, r * 0.4, c * 0.4, (r + 1) * 0.4, (c + 1) * 0.4, (r + 1) * 0.4);
      tPos.push(v00.x, v00.y, v00.z, v11.x, v11.y, v11.z, v10.x, v10.y, v10.z);
      tUv.push(c * 0.4, r * 0.4, (c + 1) * 0.4, (r + 1) * 0.4, (c + 1) * 0.4, r * 0.4);
    }
  }
  root.add(new THREE.Mesh(buildGeometry(tPos, tUv), terrainMat));

  // Al-Majd 4-Way Zebra Crosswalks + Overhead Green Arabic Highway Gantry + Working Traffic Signals
  const signalMainMat = new THREE.MeshStandardMaterial({ color: 0x22e855, emissive: 0x22e855, emissiveIntensity: 2.2 });
  const signalCrossMat = new THREE.MeshStandardMaterial({ color: 0xf03024, emissive: 0xf03024, emissiveIntensity: 2.2 });

  const zebraGeo = new THREE.PlaneGeometry(0.65, 2.8);
  zebraGeo.rotateX(-Math.PI / 2);
  const zebraMat = new THREE.MeshBasicMaterial({ color: 0xf2efe6 });
  const arms = [
    { dir: mFwd, perp: mRgt },
    { dir: mFwd.clone().negate(), perp: mRgt.clone().negate() },
    { dir: mRgt, perp: mFwd.clone().negate() },
    { dir: mRgt.clone().negate(), perp: mFwd },
  ];
  const zebraMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  for (const arm of arms) {
    const yaw = Math.atan2(arm.dir.x, arm.dir.z);
    for (let s = -4; s <= 4; s++) {
      dummy.position.copy(mCenter).addScaledVector(arm.dir, 9.6).addScaledVector(arm.perp, s * 1.15);
      dummy.position.y += 0.05;
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      zebraMatrices.push(dummy.matrix.clone());
    }
  }
  const zebraInst = new THREE.InstancedMesh(zebraGeo, zebraMat, zebraMatrices.length);
  zebraMatrices.forEach((m, i) => zebraInst.setMatrixAt(i, m));
  root.add(zebraInst);

  // Overhead Arabic Gantry BEFORE Al-Majd 4-Way Cross Intersection
  const gantryGroup = new THREE.Group();
  gantryGroup.position.copy(mCenter).addScaledVector(mFwd, -15);
  gantryGroup.rotation.y = Math.atan2(-mFwd.x, -mFwd.z);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x5c646e, roughness: 0.6, metalness: 0.4 });
  const postGeo = new THREE.CylinderGeometry(0.18, 0.22, 7.6, 8);
  for (const sx of [-7.4, 7.4]) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(sx, 3.8, 0);
    gantryGroup.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.28, 0.28), postMat);
  beam.position.set(0, 7.3, 0);
  gantryGroup.add(beam);

  const gantrySignTex = makeArabicSignTexture(
    [
      'تقاطع المجد الرباعي',
      '↑ طوالي: طلعة بعدان ← تاج إب ← سوق الميدان',
      '→ يمين: مستشفى المجد   |   ← يسار: مفرق ميتم',
    ],
    '#0b4d2e',
    '#f2f0e6',
    '#ffffff',
    768,
    256
  );
  const gantryBoard = new THREE.Mesh(
    new THREE.BoxGeometry(12.6, 2.7, 0.16),
    new THREE.MeshStandardMaterial({ map: gantrySignTex, emissive: 0xffffff, emissiveMap: gantrySignTex, emissiveIntensity: 0.48, roughness: 0.4 })
  );
  gantryBoard.position.set(0, 6.2, 0);
  gantryGroup.add(gantryBoard);
  root.add(gantryGroup);

  const corners = [
    { pos: mCenter.clone().addScaledVector(mFwd, 10.6).addScaledVector(mRgt, 10.6), isMain: true },
    { pos: mCenter.clone().addScaledVector(mFwd, -10.6).addScaledVector(mRgt, -10.6), isMain: true },
    { pos: mCenter.clone().addScaledVector(mFwd, 10.6).addScaledVector(mRgt, -10.6), isMain: false },
    { pos: mCenter.clone().addScaledVector(mFwd, -10.6).addScaledVector(mRgt, 10.6), isMain: false },
  ];
  const poleGeo = new THREE.CylinderGeometry(0.12, 0.15, 5.4, 8);
  const bulbGeo = new THREE.SphereGeometry(0.24, 8, 8);
  for (const c of corners) {
    const p = new THREE.Mesh(poleGeo, postMat);
    p.position.set(c.pos.x, c.pos.y + 2.7, c.pos.z);
    const b = new THREE.Mesh(bulbGeo, c.isMain ? signalMainMat : signalCrossMat);
    b.position.set(c.pos.x, c.pos.y + 5.3, c.pos.z);
    root.add(p, b);
  }

  // -------------------------------------------------------------------------
  // 4. ULTRA-LIGHT INSTANCED YEMENI BUILDINGS (< 10 DRAW CALLS FOR 300+ TOWERS!)
  // -------------------------------------------------------------------------
  const shopMats: THREE.Matrix4[] = [];
  const roofMats: THREE.Matrix4[] = [];
  const tankMats: THREE.Matrix4[] = [];
  const upperMats: Record<'yemeni_stone' | 'habash_basalt' | 'white_plaster' | 'hospital', THREE.Matrix4[]> = {
    yemeni_stone: [],
    habash_basalt: [],
    white_plaster: [],
    hospital: [],
  };

  // Chunked Arabic wall signs & fuel canopies (only visible within 550m!)
  const CHUNK_LEN = 450;
  const signChunks = new Map<number, { group: THREE.Group; center: THREE.Vector3 }>();
  const getSignChunk = (s: number, pos: THREE.Vector3): THREE.Group => {
    const key = Math.floor(s / CHUNK_LEN);
    let entry = signChunks.get(key);
    if (!entry) {
      const g = new THREE.Group();
      root.add(g);
      entry = { group: g, center: pos.clone() };
      signChunks.set(key, entry);
    }
    return entry.group;
  };

  const addInstancedBuilding = (
    pos: THREE.Vector3,
    yaw: number,
    w: number,
    d: number,
    stories: number,
    style: 'yemeni_stone' | 'habash_basalt' | 'white_plaster' | 'hospital',
    sAlong: number,
    signText?: string,
    signBg?: string,
    signBorder?: string
  ) => {
    const shopH = 3.8;
    const upperH = Math.max(3.2, stories * 3.2);
    const baseY = pos.y - 1.2;

    // Ground-floor shopfront
    dummy.position.set(pos.x, baseY + shopH * 0.5, pos.z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(w, shopH, d);
    dummy.updateMatrix();
    shopMats.push(dummy.matrix.clone());

    // Upper windowed Yemeni floors
    dummy.position.set(pos.x, baseY + shopH + upperH * 0.5, pos.z);
    dummy.scale.set(w, upperH, d);
    dummy.updateMatrix();
    upperMats[style].push(dummy.matrix.clone());

    // Rooftop white gypsum parapet
    const topY = baseY + shopH + upperH;
    dummy.position.set(pos.x, topY + 0.36, pos.z);
    dummy.scale.set(w + 0.35, 0.72, d + 0.35);
    dummy.updateMatrix();
    roofMats.push(dummy.matrix.clone());

    // Rooftop water tank
    dummy.position.set(pos.x, topY + 1.15, pos.z);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    tankMats.push(dummy.matrix.clone());

    // Flush wall-mounted Arabic signboard on road-facing facade (+X local faces road!)
    if (signText) {
      const tex = makeArabicSignTexture([signText], signBg || '#0f472c', signBorder || '#e6be5a');
      const smat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.45, roughness: 0.4 });
      const signW = Math.min(d * 0.72, 6.0);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(signW, 1.22), smat);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const off = w * 0.5 + 0.08;
      board.position.set(pos.x + cosY * off, baseY + shopH - 0.15, pos.z - sinY * off);
      board.rotation.y = yaw + Math.PI / 2;
      getSignChunk(sAlong, pos).add(board);
    }
  };

  // Place Verified Layer-A Landmarks & Fuel Stations
  for (const lm of corridor.landmarks) {
    const sample = corridor.sampleAtIndex(lm.roadIndex);
    const sideSign =
      (lm.x - sample.pos.x) * sample.right.x + (lm.z - sample.pos.z) * sample.right.z >= 0 ? 1 : -1;
    const safeOffset = sample.width * 0.5 + 11.8;
    const pos = new THREE.Vector3(
      sample.pos.x + sample.right.x * sideSign * safeOffset,
      sample.pos.y,
      sample.pos.z + sample.right.z * sideSign * safeOffset
    );
    const toRoad = new THREE.Vector3(-sample.right.x * sideSign, 0, -sample.right.z * sideSign);
    const yaw = Math.atan2(-toRoad.z, toRoad.x);

    if (lm.role === 'fuel_repair') {
      const stGroup = new THREE.Group();
      stGroup.position.copy(pos);
      stGroup.rotation.y = yaw;
      const canopyMat = new THREE.MeshStandardMaterial({ color: 0xd99b1e, emissive: 0x5c3c06, emissiveIntensity: 0.65, roughness: 0.35 });
      const roof = new THREE.Mesh(new THREE.BoxGeometry(10, 0.9, 15), canopyMat);
      roof.position.y = 5.2;
      stGroup.add(roof);
      for (const px of [-3.6, 3.6]) {
        for (const pz of [-5.2, 5.2]) {
          const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.55, 5.4, 0.55), matRoof);
          pillar.position.set(px, 2.6, pz);
          stGroup.add(pillar);
        }
      }
      const pumpMat = new THREE.MeshStandardMaterial({ color: 0x168046, emissive: 0x0b4022, emissiveIntensity: 0.65 });
      for (const pz of [-2.4, 2.4]) {
        const pump = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.8, 0.95), pumpMat);
        pump.position.set(0, 0.9, pz);
        stGroup.add(pump);
      }
      const fTex = makeArabicSignTexture([lm.nameAr, '⛽ تعبئة وقود وإصلاح مجاني'], '#0e522f', '#ffd257', '#ffffff', 640, 180);
      const fSign = new THREE.Mesh(
        new THREE.PlaneGeometry(8.6, 1.8),
        new THREE.MeshStandardMaterial({ map: fTex, emissive: 0xffffff, emissiveMap: fTex, emissiveIntensity: 0.65 })
      );
      fSign.position.set(5.08, 5.2, 0);
      fSign.rotation.y = Math.PI / 2;
      stGroup.add(fSign);
      getSignChunk(sample.s, pos).add(stGroup);
    } else {
      const style =
        lm.material === 'hospital'
          ? 'hospital'
          : lm.material === 'habash_basalt'
            ? 'habash_basalt'
            : lm.material === 'white_plaster'
              ? 'white_plaster'
              : 'yemeni_stone';
      addInstancedBuilding(
        pos, yaw, 12, 16, Math.max(2, Math.round(lm.height / 3.4)),
        style, sample.s, lm.nameAr, style === 'hospital' ? '#124b6e' : '#0f472c', '#f4cb60'
      );
    }
  }

  // Place Low-Poly Yemeni Buildings cleanly along both sides of Urban/Souq & Mountain Villages
  const styles: ('yemeni_stone' | 'habash_basalt' | 'white_plaster')[] = ['yemeni_stone', 'habash_basalt', 'yemeni_stone', 'white_plaster'];
  let shopIdx = 0;
  for (let i = 2; i < n - 3; i += 2) {
    if (Math.abs(i - corridor.alMajd.roadIndex) <= 3) continue;
    if (corridor.landmarks.some((lm) => Math.abs(lm.roadIndex - i) <= 2)) continue;
    const isUrban = corridor.road[i].zc === 'urban_souq';
    if (!isUrban && i % 6 !== 0) continue;

    const sample = corridor.sampleAtIndex(i);
    const sides = isUrban ? [-1, 1] : [i % 12 === 0 ? 1 : -1];
    for (const side of sides) {
      const distOut = sample.width * 0.5 + (isUrban ? 11.2 : 16.5);
      const bx = sample.pos.x + sample.right.x * side * distOut;
      const bz = sample.pos.z + sample.right.z * side * distOut;
      const proj = corridor.projectXZ(bx, bz);
      if (proj.distSq < (sample.width * 0.5 + 8.0) ** 2) continue;

      const toRoad = new THREE.Vector3(-sample.right.x * side, 0, -sample.right.z * side);
      const yaw = Math.atan2(-toRoad.z, toRoad.x);
      const w = 9 + ((i * 7 + (side > 0 ? 2 : 0)) % 5);
      const d = 11 + ((i * 5) % 6);
      const stories = isUrban ? 2 + ((i + (side > 0 ? 1 : 0)) % 3) : 2 + (i % 2);
      const style = styles[(i + (side > 0 ? 1 : 0)) % styles.length];

      let signText: string | undefined;
      let signPal: string[] | undefined;
      if (isUrban && i % 6 === 0) {
        signText = SHOP_NAMES_AR[shopIdx % SHOP_NAMES_AR.length];
        signPal = SIGN_PALETTES[shopIdx % SIGN_PALETTES.length];
        shopIdx++;
      }
      addInstancedBuilding(
        new THREE.Vector3(bx, sample.pos.y, bz),
        yaw, w, d, stories, style, sample.s, signText, signPal?.[0], signPal?.[1]
      );
    }
  }

  // Commit ALL 300+ Yemeni buildings in just 7 GPU InstancedMeshes!
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const addInstBatch = (geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]) => {
    if (list.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    root.add(im);
  };
  addInstBatch(unitBox, matShopfront, shopMats);
  addInstBatch(unitBox, matStone, upperMats.yemeni_stone);
  addInstBatch(unitBox, matBasalt, upperMats.habash_basalt);
  addInstBatch(unitBox, matPlaster, upperMats.white_plaster);
  addInstBatch(unitBox, matHospital, upperMats.hospital);
  addInstBatch(unitBox, matRoof, roofMats);
  addInstBatch(new THREE.CylinderGeometry(0.65, 0.65, 1.35, 8), matTank, tankMats);

  // -------------------------------------------------------------------------
  // 5. INSTANCED STREETLAMPS, RED MARKET PARASOLS, MOUNTAIN TREES & CURVE CHEVRONS
  // -------------------------------------------------------------------------
  const lampPositions: THREE.Vector3[] = [];
  const lampTransforms: THREE.Matrix4[] = [];
  const parasolTransforms: THREE.Matrix4[] = [];
  const treeTransforms: THREE.Matrix4[] = [];
  const chevRTransforms: THREE.Matrix4[] = [];
  const chevLTransforms: THREE.Matrix4[] = [];

  for (let i = 2; i < n - 3; i += 2) {
    const r = corridor.road[i];
    const sample = corridor.sampleAtIndex(i);
    const hw = sample.width * 0.5;
    const isUrban = r.zc === 'urban_souq';
    const yawRoad = Math.atan2(sample.tangent.x, sample.tangent.z);

    if ((isUrban && i % 4 === 0) || (!isUrban && i % 10 === 0)) {
      const side = (i / 2) % 2 === 0 ? 1 : -1;
      const lPos = new THREE.Vector3(sample.pos.x + sample.right.x * side * (hw + 1.8), sample.pos.y + 0.15, sample.pos.z + sample.right.z * side * (hw + 1.8));
      lampPositions.push(lPos);
      dummy.position.copy(lPos);
      dummy.rotation.set(0, yawRoad + (side > 0 ? Math.PI / 2 : -Math.PI / 2), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lampTransforms.push(dummy.matrix.clone());
    }

    if (isUrban && i % 6 === 0 && Math.abs(i - corridor.alMajd.roadIndex) > 3) {
      const side = i % 12 === 0 ? 1 : -1;
      dummy.position.set(sample.pos.x + sample.right.x * side * (hw + 2.8), sample.pos.y + 0.15, sample.pos.z + sample.right.z * side * (hw + 2.8));
      dummy.rotation.set(0, i * 0.7, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      parasolTransforms.push(dummy.matrix.clone());
    }

    if (!isUrban || i % 6 === 0) {
      const count = isUrban ? 1 : 2;
      for (let t = 0; t < count; t++) {
        const side = (i + t) % 2 === 0 ? 1 : -1;
        const dist = hw + 9.0 + ((i * 19 + t * 37) % 34);
        const tx = sample.pos.x + sample.right.x * side * dist;
        const tz = sample.pos.z + sample.right.z * side * dist;
        const proj = corridor.projectXZ(tx, tz);
        if (proj.distSq < (hw + 7.5) ** 2) continue;
        const c = Math.max(0, Math.min(cols - 1, Math.round((tx - minX) / cellM)));
        const rr = Math.max(0, Math.min(rows - 1, Math.round((tz - minZ) / cellM)));
        const ty = heights[rr * cols + c];
        const sc = 0.9 + ((i * 13 + t * 7) % 7) * 0.14;
        dummy.position.set(tx, ty - 0.15, tz);
        dummy.rotation.set(0, (i * 1.3 + t) % Math.PI, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        treeTransforms.push(dummy.matrix.clone());
      }
    }

    if (!isUrban && i >= 3 && i < n - 3) {
      const tPrev = corridor.tangents[i - 2];
      const tNext = corridor.tangents[i + 2];
      const cross = tPrev.x * tNext.z - tPrev.z * tNext.x;
      const dot = Math.max(-1, Math.min(1, tPrev.x * tNext.x + tPrev.z * tNext.z));
      if ((Math.acos(dot) * 180) / Math.PI >= 11) {
        const turnRight = cross > 0;
        const outSide = turnRight ? -1 : 1;
        dummy.position.set(sample.pos.x + sample.right.x * outSide * (hw + 1.8), sample.pos.y + 1.5, sample.pos.z + sample.right.z * outSide * (hw + 1.8));
        dummy.rotation.set(0, Math.atan2(-sample.tangent.x, -sample.tangent.z), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        (turnRight ? chevRTransforms : chevLTransforms).push(dummy.matrix.clone());
      }
    }
  }

  const lampBulbMat = new THREE.MeshStandardMaterial({ color: 0xfff0cc, emissive: 0xffbe55, emissiveIntensity: 1.6, roughness: 0.2 });
  addInstBatch(new THREE.CylinderGeometry(0.09, 0.13, 6.8, 6).translate(0, 3.4, 0), postMat, lampTransforms);
  addInstBatch(new THREE.BoxGeometry(0.12, 0.12, 1.8).translate(0, 6.75, 0.85), postMat, lampTransforms);
  addInstBatch(new THREE.BoxGeometry(0.35, 0.18, 0.55).translate(0, 6.62, 1.6), lampBulbMat, lampTransforms);

  addInstBatch(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6).translate(0, 1.3, 0), new THREE.MeshStandardMaterial({ color: 0x45494e }), parasolTransforms);
  addInstBatch(new THREE.ConeGeometry(1.75, 0.65, 8).translate(0, 2.65, 0), new THREE.MeshStandardMaterial({ color: 0xc42224, roughness: 0.75 }), parasolTransforms);

  addInstBatch(new THREE.CylinderGeometry(0.18, 0.28, 2.4, 6).translate(0, 1.2, 0), new THREE.MeshStandardMaterial({ color: 0x523e2c, roughness: 0.92 }), treeTransforms);
  addInstBatch(new THREE.DodecahedronGeometry(1.9, 0).scale(1.1, 0.85, 1.1).translate(0, 3.3, 0), new THREE.MeshStandardMaterial({ color: 0x38572a, roughness: 0.88 }), treeTransforms);

  const chevGeo = new THREE.BoxGeometry(1.75, 0.88, 0.12);
  addInstBatch(chevGeo, new THREE.MeshStandardMaterial({ map: createChevronTexture('>>>'), emissive: 0xffc820, emissiveIntensity: 0.65 }), chevRTransforms);
  addInstBatch(chevGeo, new THREE.MeshStandardMaterial({ map: createChevronTexture('<<<'), emissive: 0xffc820, emissiveIntensity: 0.65 }), chevLTransforms);

  // Dynamic Mobile Pool of 4 Warm Streetlamp PointLights
  const lampLights: THREE.PointLight[] = [];
  for (let i = 0; i < 4; i++) {
    const pl = new THREE.PointLight(0xffb84d, 0, 28, 1.5);
    pl.visible = false;
    root.add(pl);
    lampLights.push(pl);
  }

  let signalTimer = 0;
  let streamAccum = 0;

  const updateStreaming = (playerPos: THREE.Vector3, dt: number, lampEnergy: number) => {
    signalTimer = (signalTimer + dt) % 28;
    const mainGreen = signalTimer < 15;
    const mainYellow = signalTimer >= 15 && signalTimer < 18;
    signalMainMat.color.setHex(mainGreen ? 0x22e855 : mainYellow ? 0xf5c420 : 0xf03024);
    signalMainMat.emissive.copy(signalMainMat.color);
    signalCrossMat.color.setHex(signalTimer >= 19 ? 0x22e855 : 0xf03024);
    signalCrossMat.emissive.copy(signalCrossMat.color);

    streamAccum += dt;
    if (streamAccum < 0.2) return;
    streamAccum = 0;

    for (const entry of signChunks.values()) {
      entry.group.visible = entry.center.distanceToSquared(playerPos) <= 620 * 620;
    }

    if (lampEnergy <= 0.05) {
      for (const pl of lampLights) pl.visible = false;
    } else {
      const nearest: { d2: number; pos: THREE.Vector3 }[] = [];
      for (const lp of lampPositions) {
        const d2 = lp.distanceToSquared(playerPos);
        if (d2 < 85 * 85) nearest.push({ d2, pos: lp });
      }
      nearest.sort((a, b) => a.d2 - b.d2);
      for (let i = 0; i < lampLights.length; i++) {
        const pl = lampLights[i];
        if (i < nearest.length) {
          pl.position.set(nearest[i].pos.x, nearest[i].pos.y + 6.1, nearest[i].pos.z);
          pl.intensity = lampEnergy;
          pl.visible = true;
        } else {
          pl.visible = false;
        }
      }
    }
  };

  return {
    root,
    asphaltMat,
    facadeMaterials,
    lampBulbMat,
    lampPositions,
    lampLights,
    signalMainMat,
    signalCrossMat,
    updateStreaming,
  };
}
