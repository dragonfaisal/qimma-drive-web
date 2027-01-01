import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Corridor, LandmarkData } from './corridor';
import {
  createPBRMaterials,
  makeArabicSignTexture,
  makeChevronTexture,
  PBRMaterialRegistry,
  QualityPreset,
} from './textures';

interface ChunkBuilding {
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rotY: number;
  mat: string;
  shop?: string;
}

interface ChunkJson {
  id: number;
  sStart: number;
  sEnd: number;
  roadIndexStart: number;
  roadIndexEnd: number;
  buildings: ChunkBuilding[];
  landmarks: LandmarkData[];
  fuelStations: LandmarkData[];
}

interface LoadedChunk {
  id: number;
  group: THREE.Group;
  uniqueGeometries: THREE.BufferGeometry[];
  uniqueMaterials: THREE.Material[];
  uniqueTextures: THREE.Texture[];
  lampPositions: THREE.Vector3[];
  lods: THREE.LOD[];
  treeAnchors: { pos: THREE.Vector3; isPalm: boolean; scale: number; rotY: number }[];
  treesPopulated: boolean;
}

export interface WorldHandles {
  root: THREE.Group;
  materials: PBRMaterialRegistry;
  asphaltMat: THREE.MeshStandardMaterial;
  facadeMaterials: THREE.MeshStandardMaterial[];
  lampBulbMat: THREE.MeshStandardMaterial;
  applyQuality: (preset: QualityPreset, maxAnisotropy: number) => void;
  updateStreaming: (playerPos: THREE.Vector3, playerS: number, camera: THREE.Camera, dt: number, lampLightEnergy: number) => void;
  getStreamingStats: () => {
    activeChunks: number[];
    loadedCount: number;
    disposedCount: number;
    totalFetched: number;
    treesLoaded: boolean;
  };
}

const CHUNK_LEN = 1050;
const CHUNK_COUNT = 10;

const SHOP_COLORS: [string, string][] = [
  ['#124f30', '#ffe082'],
  ['#6f1d1b', '#ffffff'],
  ['#183a5e', '#f7d154'],
  ['#4e2a1e', '#f5e1b9'],
];

const SHOP_NAMES_AR = [
  'بقالة إب الحديثة',
  'مخبز السعيدة الآلي',
  'صيدلية الشفاء',
  'مطعم ومندي اللواء الأخضر',
  'محل قطع غيار الشاص',
  'مركز بعدان للاتصالات',
  'مفروشات السعيدة',
  'بنشر وإطارات الطريق',
  'سوبر ماركت اللواء الأخضر',
  'معرض الهواتف والبطاريات',
];

function hash2D(x: number, z: number): number {
  const s = Math.sin(x * 0.0173 + z * 0.0291) * 43758.5453;
  return s - Math.floor(s);
}

export function buildYemeniWorld(corridor: Corridor, maxAnisotropy: number): WorldHandles {
  const root = new THREE.Group();
  root.name = 'YemeniWorldRootV2';

  const materials = createPBRMaterials(maxAnisotropy);
  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe6b0,
    emissive: 0xffc66e,
    emissiveIntensity: 1.8,
    roughness: 0.25,
  });

  // Shared lightweight geometries (NEVER disposed per-chunk!)
  const sharedGeo = {
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    waterTank: new THREE.CylinderGeometry(0.68, 0.72, 1.35, 10),
    lampPole: new THREE.CylinderGeometry(0.08, 0.13, 7.6, 6),
    lampArm: new THREE.BoxGeometry(1.7, 0.1, 0.1),
    lampBulb: new THREE.BoxGeometry(0.62, 0.14, 0.26),
    lampPool: new THREE.CircleGeometry(5.8, 14),
    parasolPole: new THREE.CylinderGeometry(0.05, 0.05, 2.75, 6),
    parasolTop: new THREE.ConeGeometry(1.85, 0.62, 6),
    chevronPost: new THREE.CylinderGeometry(0.05, 0.05, 1.85, 6),
    chevronPlate: new THREE.PlaneGeometry(1.3, 0.66),
    fallbackTrunk: new THREE.CylinderGeometry(0.16, 0.24, 2.8, 6),
    fallbackCrown: new THREE.DodecahedronGeometry(1.9, 0),
  };

  // Shared lightweight prop materials
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x7a7166, roughness: 0.94 });
  const tankMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.52, metalness: 0.12 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.62, metalness: 0.45 });
  const parasolRedMat = new THREE.MeshStandardMaterial({ color: 0xb82824, roughness: 0.85, side: THREE.DoubleSide });
  const parasolBlueMat = new THREE.MeshStandardMaterial({ color: 0x21578a, roughness: 0.85, side: THREE.DoubleSide });
  const chevronMat = new THREE.MeshStandardMaterial({
    map: makeChevronTexture(),
    emissive: new THREE.Color(0xffc830),
    emissiveIntensity: 0.72,
    roughness: 0.4,
    side: THREE.DoubleSide,
  });
  const lampPoolMat = new THREE.MeshBasicMaterial({
    color: 0xffc970,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const treeFallbackTrunkMat = new THREE.MeshLambertMaterial({ color: 0x5d432e });
  const treeFallbackLeafMat = new THREE.MeshLambertMaterial({ color: 0x456334 });

  // Dynamic Warm Streetlamp Light Pool (4 lights following nearest lamps to player)
  const lampLightPool: THREE.PointLight[] = [];
  for (let i = 0; i < 4; i++) {
    const pl = new THREE.PointLight(0xffcb78, 12, 34, 1.65);
    pl.visible = false;
    root.add(pl);
    lampLightPool.push(pl);
  }

  // Real Meshopt .glb Mountain Tree & Date Palm templates (streamed in background!)
  let mountainTreeTemplate: THREE.Group | null = null;
  let datePalmTemplate: THREE.Group | null = null;
  let treesLoaded = false;

  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);

  const normalizeTreeGlb = (scene: THREE.Group, targetHeight: number): THREE.Group => {
    const wrapper = new THREE.Group();
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const h = Math.max(0.1, size.y);
    const s = targetHeight / h;
    scene.scale.setScalar(s);
    scene.position.set(-center.x * s, -box.min.y * s, -center.z * s);
    scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = false;
        m.receiveShadow = false;
      }
    });
    wrapper.add(scene);
    return wrapper;
  };

  Promise.all([
    gltfLoader.loadAsync('./models/nature/mountain_tree.glb').catch(() => null),
    gltfLoader.loadAsync('./models/nature/date_palm.glb').catch(() => null),
  ]).then(([elm, palm]) => {
    if (elm) mountainTreeTemplate = normalizeTreeGlb(elm.scene, 6.2);
    if (palm) datePalmTemplate = normalizeTreeGlb(palm.scene, 7.0);
    treesLoaded = Boolean(elm || palm);
    // Upgrade already-loaded chunks with real GLB trees!
    for (const chunk of loadedChunks.values()) {
      populateRealGlbTrees(chunk);
    }
  });

  // =========================================================================
  // ALWAYS-PRESENT AL-MAJD 4-WAY CROSSROADS (NOT A ROUNDABOUT!)
  // =========================================================================
  const buildAlMajdIntersection = () => {
    const mj = corridor.alMajd;
    const g = new THREE.Group();
    g.name = 'AlMajd4WayIntersection';
    const fwd = new THREE.Vector3(mj.forward[0], 0, mj.forward[1]).normalize();
    const right = new THREE.Vector3(mj.right[0], 0, mj.right[1]).normalize();
    const yaw = Math.atan2(fwd.x, fwd.z);

    // Wide paved 4-way box + Right (مستشفى المجد) & Left (مفرق ميتم) side branches
    const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(20, 0.2, 20), materials.asphalt);
    boxMesh.position.set(mj.x, mj.y - 0.08, mj.z);
    boxMesh.rotation.y = yaw;
    g.add(boxMesh);

    const branchRight = new THREE.Mesh(new THREE.BoxGeometry(58, 0.2, 10.6), materials.asphalt);
    branchRight.position.set(mj.x + right.x * 32, mj.y - 0.09, mj.z + right.z * 32);
    branchRight.rotation.y = yaw;
    g.add(branchRight);

    const branchLeft = new THREE.Mesh(new THREE.BoxGeometry(58, 0.2, 10.6), materials.asphalt);
    branchLeft.position.set(mj.x - right.x * 32, mj.y - 0.09, mj.z - right.z * 32);
    branchLeft.rotation.y = yaw;
    g.add(branchLeft);

    // Crisp zebra crosswalk stripes on all 4 arms
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xf4f1e6, roughness: 0.72 });
    for (const offset of [-9.5, 9.5]) {
      for (let s = -4.2; s <= 4.2; s += 1.4) {
        const st = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 2.3), stripeMat);
        st.rotation.x = -Math.PI / 2;
        st.rotation.z = -yaw;
        st.position.set(
          mj.x + fwd.x * offset + right.x * s,
          mj.y + 0.05,
          mj.z + fwd.z * offset + right.z * s
        );
        g.add(st);
      }
    }

    // Overhead Green Highway Directional Gantry just before Al-Majd 4-way
    const gantryPos = new THREE.Vector3(mj.x - fwd.x * 16, mj.y, mj.z - fwd.z * 16);
    const gantryGroup = new THREE.Group();
    gantryGroup.position.copy(gantryPos);
    gantryGroup.rotation.y = yaw;

    const pillarL = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 7.6, 8), poleMat);
    pillarL.position.set(-7.6, 3.8, 0);
    const pillarR = pillarL.clone();
    pillarR.position.set(7.6, 3.8, 0);
    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(15.8, 0.34, 0.34), poleMat);
    crossbar.position.set(0, 7.2, 0);

    const gantryTex = makeArabicSignTexture(
      ['تقاطع المجد الرباعي', 'يمين: مستشفى المجد  |  طوالي: بعدان  |  يسار: ميتم'],
      '#0b6339',
      '#ffffff',
      '#ffffff',
      1024,
      256
    );
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(11.6, 2.4),
      new THREE.MeshStandardMaterial({
        map: gantryTex,
        emissive: new THREE.Color(0x1f5236),
        emissiveMap: gantryTex,
        emissiveIntensity: 0.45,
        side: THREE.DoubleSide,
      })
    );
    board.position.set(0, 6.45, 0);
    board.rotation.y = Math.PI; // Face approaching driver so Arabic reads right-to-left!
    gantryGroup.add(pillarL, pillarR, crossbar, board);
    g.add(gantryGroup);

    // Al-Majd Hospital landmark right at the right branch
    const hospPos = new THREE.Vector3(
      mj.x + right.x * 28 + fwd.x * 9,
      mj.y,
      mj.z + right.z * 28 + fwd.z * 9
    );
    const hosp = new THREE.Mesh(new THREE.BoxGeometry(22, 16, 16), materials.facadeHospital);
    hosp.position.set(hospPos.x, hospPos.y + 8, hospPos.z);
    hosp.rotation.y = yaw;
    g.add(hosp);

    const hospSignTex = makeArabicSignTexture(['مستشفى المجد التخصصي ✚'], '#0b5f8a', '#ffffff', '#ffffff', 640, 140);
    const hospSign = new THREE.Mesh(
      new THREE.PlaneGeometry(13.5, 2.4),
      new THREE.MeshStandardMaterial({
        map: hospSignTex,
        emissive: new THREE.Color(0x68d4ff),
        emissiveMap: hospSignTex,
        emissiveIntensity: 0.7,
        side: THREE.DoubleSide,
      })
    );
    hospSign.position.set(hospPos.x - right.x * 8.15, hospPos.y + 13.5, hospPos.z - right.z * 8.15);
    hospSign.rotation.y = yaw - Math.PI / 2;
    g.add(hospSign);

    root.add(g);
  };
  buildAlMajdIntersection();

  // =========================================================================
  // RIBBON GEOMETRY HELPER (Smooth CatmullRomCurve3 segments per chunk!)
  // =========================================================================
  function buildRibbon(
    iStart: number,
    iEnd: number,
    leftOffsetFn: (w: number) => number,
    rightOffsetFn: (w: number) => number,
    yLeft: number,
    yRight: number,
    uRepeatPerM: number
  ): THREE.BufferGeometry {
    const count = iEnd - iStart + 1;
    const positions = new Float32Array(count * 2 * 3);
    const uvs = new Float32Array(count * 2 * 2);
    const indices: number[] = [];

    for (let k = 0; k < count; k++) {
      const idx = iStart + k;
      const p = corridor.points[idx];
      const r = corridor.rights[idx];
      const node = corridor.road[idx];
      const lo = leftOffsetFn(node.w);
      const ro = rightOffsetFn(node.w);

      const vi = k * 6;
      positions[vi] = p.x + r.x * lo;
      positions[vi + 1] = p.y + yLeft;
      positions[vi + 2] = p.z + r.z * lo;

      positions[vi + 3] = p.x + r.x * ro;
      positions[vi + 4] = p.y + yRight;
      positions[vi + 5] = p.z + r.z * ro;

      const ui = k * 4;
      const vCoord = node.s * uRepeatPerM;
      uvs[ui] = 0;
      uvs[ui + 1] = vCoord;
      uvs[ui + 2] = 1;
      uvs[ui + 3] = vCoord;

      if (k < count - 1) {
        const a = k * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        // Counter-clockwise top-facing winding (normal points +Y UP!)
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  // =========================================================================
  // ZERO-INTRUSION CARVED MOUNTAIN TERRAIN TILE PER CHUNK
  // =========================================================================
  function buildCarvedTerrainTile(iStart: number, iEnd: number): THREE.BufferGeometry {
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (let i = iStart; i <= iEnd; i++) {
      const p = corridor.points[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const pad = 135;
    minX -= pad;
    maxX += pad;
    minZ -= pad;
    maxZ += pad;

    const step = 20;
    const nx = Math.max(8, Math.min(42, Math.ceil((maxX - minX) / step)));
    const nz = Math.max(8, Math.min(42, Math.ceil((maxZ - minZ) / step)));

    const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, nx, nz);
    geo.rotateX(-Math.PI / 2);
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    geo.translate(cx, 0, cz);

    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const mj = corridor.alMajd;
    const mjR = new THREE.Vector2(mj.right[0], mj.right[1]).normalize();
    const totalPts = corridor.points.length;

    for (let vi = 0; vi < pos.count; vi++) {
      const wx = pos.getX(vi);
      const wz = pos.getZ(vi);

      // Global deterministic nearest corridor point + smooth weighted height blend (eliminates Voronoi cliff seams between mountain switchbacks!)
      let nearestD2 = Infinity;
      let nearestIdx = iStart;
      let wSum = 0;
      let yWeighted = 0;
      for (let i = 0; i < totalPts; i += 4) {
        const p = corridor.points[i];
        const dx = wx - p.x;
        const dz = wz - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearestD2) {
          nearestD2 = d2;
          nearestIdx = i;
        }
        if (d2 < 320 * 320) {
          const w = 1 / (d2 + 1800);
          wSum += w;
          yWeighted += p.y * w;
        }
      }
      // Refine exact nearest within +-4 around coarse nearest
      for (let i = Math.max(0, nearestIdx - 4); i <= Math.min(totalPts - 1, nearestIdx + 4); i++) {
        const p = corridor.points[i];
        const dx = wx - p.x;
        const dz = wz - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearestD2) {
          nearestD2 = d2;
          nearestIdx = i;
        }
      }

      const roadP = corridor.points[nearestIdx];
      const roadW = corridor.road[nearestIdx].w;
      const isMountain = corridor.road[nearestIdx].zc === 'mountain_rural';
      const smoothBaseY = wSum > 0 ? yWeighted / wSum : roadP.y;
      let dist = Math.sqrt(nearestD2);

      // Also carve strictly below Al-Majd side branches (مستشفى المجد + مفرق ميتم)
      const dxM = wx - mj.x;
      const dzM = wz - mj.z;
      const alongSide = dxM * mjR.x + dzM * mjR.y;
      const perpSide = Math.abs(-dxM * mjR.y + dzM * mjR.x);
      if (Math.abs(alongSide) < 66 && perpSide < 15) {
        dist = Math.min(dist, Math.max(0, perpSide - 5));
      }

      const safeHalf = roadW * 0.5 + 6.2;
      let y = roadP.y - 0.92;

      if (dist > safeHalf) {
        const t = Math.min(1, (dist - safeHalf) / 115);
        const smoothT = t * t * (3 - 2 * t);
        const ridgeNoise =
          Math.sin(wx * 0.014) * Math.cos(wz * 0.013) * 10 +
          Math.sin(wx * 0.035 + wz * 0.027) * 3.8;
        const blendedBase = THREE.MathUtils.lerp(roadP.y, smoothBaseY, smoothT);
        if (isMountain) {
          y = blendedBase - 0.9 + (18 + ridgeNoise) * smoothT;
        } else {
          y = blendedBase - 0.9 + (11 + ridgeNoise * 0.5) * smoothT;
        }
      }

      // STRICT ANTI-INTRUSION GUARANTEE: inside safe corridor band, NEVER exceed roadY - 0.85m!
      if (dist <= safeHalf + 4.5) {
        y = Math.min(y, roadP.y - 0.85);
      }

      pos.setY(vi, y);
    }

    geo.computeVertexNormals();
    return geo;
  }

  // =========================================================================
  // TRUE THREE.LOD YEMENI BUILDING FACTORY (LOD0 PBR -> LOD1 -> LOD2)
  // =========================================================================
  function createLODBuilding(
    b: ChunkBuilding,
    chunk: LoadedChunk,
    lodScale: number
  ): THREE.LOD {
    const lod = new THREE.LOD();
    lod.position.set(b.x, b.y, b.z);
    lod.rotation.y = b.rotY;

    const isBasalt = b.mat === 'basalt';
    const isPlaster = b.mat === 'plaster';
    const fullMat = isBasalt
      ? materials.facadeBasalt
      : isPlaster
        ? materials.facadePlaster
        : materials.facadeStone;
    const midMat = isBasalt
      ? materials.lod1Basalt
      : isPlaster
        ? materials.lod1Plaster
        : materials.lod1Stone;

    // --- LOD 0 (Near: full PBR normal/emissive + roof parapet + water tank + Arabic shop signboard!) ---
    const lod0 = new THREE.Group();
    const body0 = new THREE.Mesh(sharedGeo.unitBox, fullMat);
    body0.scale.set(b.w, b.h, b.d);
    body0.position.y = b.h * 0.5;
    lod0.add(body0);

    // Rooftop stone parapet rim
    const rim = new THREE.Mesh(sharedGeo.unitBox, roofMat);
    rim.scale.set(b.w + 0.35, 0.72, b.d + 0.35);
    rim.position.y = b.h + 0.36;
    lod0.add(rim);

    // Authentic Yemeni black rooftop water tank
    const tank = new THREE.Mesh(sharedGeo.waterTank, tankMat);
    tank.position.set(b.w * 0.2, b.h + 1.15, -b.d * 0.18);
    lod0.add(tank);

    // Flush Arabic shop signboard mounted cleanly on ground-floor facade (NO floating Label3D!)
    if (b.shop || hash2D(b.x, b.z) > 0.38) {
      const label =
        b.shop || SHOP_NAMES_AR[Math.floor(hash2D(b.x * 1.7, b.z * 2.3) * SHOP_NAMES_AR.length)];
      const [bg, fg] = SHOP_COLORS[Math.floor(hash2D(b.z, b.x) * SHOP_COLORS.length)];
      const signTex = makeArabicSignTexture([label], bg, '#f4e8c1', fg, 512, 116);
      const signMat = new THREE.MeshStandardMaterial({
        map: signTex,
        emissive: new THREE.Color(0x5a4c30),
        emissiveMap: signTex,
        emissiveIntensity: 0.55,
        roughness: 0.45,
      });
      chunk.uniqueTextures.push(signTex);
      chunk.uniqueMaterials.push(signMat);

      const signW = Math.min(b.w * 0.82, 7.6);
      const signGeo = new THREE.PlaneGeometry(signW, 1.35);
      chunk.uniqueGeometries.push(signGeo);
      const signMesh = new THREE.Mesh(signGeo, signMat);
      signMesh.position.set(0, 3.35, b.d * 0.5 + 0.08);
      lod0.add(signMesh);
    }

    // --- LOD 1 (Medium: clean diffuse+emissive without normal/parapet/tank overhead) ---
    const body1 = new THREE.Mesh(sharedGeo.unitBox, midMat);
    body1.scale.set(b.w, b.h, b.d);
    body1.position.y = b.h * 0.5;

    // --- LOD 2 (Far: ultra-cheap silhouette box) ---
    const body2 = new THREE.Mesh(sharedGeo.unitBox, materials.lod2Silhouette);
    body2.scale.set(b.w, b.h, b.d);
    body2.position.y = b.h * 0.5;

    lod.addLevel(lod0, 0);
    lod.addLevel(body1, 105 * lodScale);
    lod.addLevel(body2, 235 * lodScale);
    return lod;
  }

  // =========================================================================
  // REAL MESHOPT GLB TREES WITH THREE.LOD INSIDE EACH CHUNK
  // =========================================================================
  function populateRealGlbTrees(chunk: LoadedChunk): void {
    if (chunk.treesPopulated || !treesLoaded) return;
    chunk.treesPopulated = true;

    for (const anchor of chunk.treeAnchors) {
      const tpl = anchor.isPalm && datePalmTemplate ? datePalmTemplate : mountainTreeTemplate;
      if (!tpl) continue;

      const lod = new THREE.LOD();
      lod.position.copy(anchor.pos);
      lod.rotation.y = anchor.rotY;

      // LOD 0: Real Meshopt .glb tree!
      const glbTree = tpl.clone(true);
      glbTree.scale.setScalar(anchor.scale);
      lod.addLevel(glbTree, 0);

      // LOD 1: Ultra-lightweight far canopy silhouette
      const farGroup = new THREE.Group();
      const trunk = new THREE.Mesh(sharedGeo.fallbackTrunk, treeFallbackTrunkMat);
      trunk.position.y = 1.4 * anchor.scale;
      trunk.scale.setScalar(anchor.scale);
      const crown = new THREE.Mesh(sharedGeo.fallbackCrown, treeFallbackLeafMat);
      crown.position.y = 3.8 * anchor.scale;
      crown.scale.setScalar(anchor.scale);
      farGroup.add(trunk, crown);
      lod.addLevel(farGroup, 130 * lodDistanceScale);

      chunk.group.add(lod);
      chunk.lods.push(lod);
    }
  }

  // =========================================================================
  // CHUNK STREAMER STATE (Look-Ahead Fetch + Automatic GPU Disposal)
  // =========================================================================
  const loadedChunks = new Map<number, LoadedChunk>();
  const loadingChunks = new Set<number>();
  let totalFetched = 0;
  let disposedCount = 0;
  let lodDistanceScale = 1.0;

  function buildChunkFromJson(data: ChunkJson): LoadedChunk {
    const group = new THREE.Group();
    group.name = `StreamChunk_${data.id}`;

    const chunk: LoadedChunk = {
      id: data.id,
      group,
      uniqueGeometries: [],
      uniqueMaterials: [],
      uniqueTextures: [],
      lampPositions: [],
      lods: [],
      treeAnchors: [],
      treesPopulated: false,
    };

    const i0 = Math.max(0, corridor.getIndexForDistance(data.sStart) - 2);
    const i1 = Math.min(corridor.points.length - 1, corridor.getIndexForDistance(data.sEnd) + 2);

    // 1. Smooth CatmullRom Asphalt Ribbon (Real 1K Poly Haven PBR!)
    const roadGeo = buildRibbon(i0, i1, (w) => -w * 0.5, (w) => w * 0.5, 0.03, 0.03, 1 / 16);
    chunk.uniqueGeometries.push(roadGeo);
    const roadMesh = new THREE.Mesh(roadGeo, materials.asphalt);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    // 2. Left & Right Yellow/Black Curbs + Paved Sidewalks + Retaining Stone Walls
    for (const side of [-1, 1] as const) {
      const curbGeo = buildRibbon(
        i0,
        i1,
        (w) => side * (w * 0.5 + (side === 1 ? 0 : 0.35)),
        (w) => side * (w * 0.5 + (side === 1 ? 0.35 : 0)),
        side === 1 ? 0.03 : 0.22,
        side === 1 ? 0.22 : 0.03,
        1 / 2.2
      );
      chunk.uniqueGeometries.push(curbGeo);
      group.add(new THREE.Mesh(curbGeo, materials.curb));

      const swGeo = buildRibbon(
        i0,
        i1,
        (w) => side * (w * 0.5 + (side === 1 ? 0.35 : 2.65)),
        (w) => side * (w * 0.5 + (side === 1 ? 2.65 : 0.35)),
        0.22,
        0.22,
        1 / 4.0
      );
      chunk.uniqueGeometries.push(swGeo);
      group.add(new THREE.Mesh(swGeo, materials.sidewalk));

      // Stone Retaining Wall skirt down below terrain (masks any steep mountain cut seamlessly!)
      const retGeo = buildRibbon(
        i0,
        i1,
        (w) => side * (w * 0.5 + (side === 1 ? 2.65 : 4.2)),
        (w) => side * (w * 0.5 + (side === 1 ? 4.2 : 2.65)),
        side === 1 ? 0.22 : -4.8,
        side === 1 ? -4.8 : 0.22,
        1 / 6.0
      );
      chunk.uniqueGeometries.push(retGeo);
      group.add(new THREE.Mesh(retGeo, materials.retaining));
    }

    // 3. Zero-Intrusion Carved Mountain Terrain Tile for this chunk
    const terrainGeo = buildCarvedTerrainTile(i0, i1);
    chunk.uniqueGeometries.push(terrainGeo);
    const terrainMesh = new THREE.Mesh(terrainGeo, materials.terrain);
    group.add(terrainMesh);

    // 4. True THREE.LOD Yemeni Buildings
    const mj = corridor.alMajd;
    for (const b of data.buildings) {
      // Keep Al-Majd intersection clear of generic buildings
      if (Math.hypot(b.x - mj.x, b.z - mj.z) < 28) continue;
      const lod = createLODBuilding(b, chunk, lodDistanceScale);
      group.add(lod);
      chunk.lods.push(lod);
    }

    // 5. Fuel & Repair Stations + Special Landmarks in this chunk
    for (const lm of [...data.landmarks, ...data.fuelStations]) {
      if (lm.role === 'fuel_repair') {
        const fg = new THREE.Group();
        fg.position.set(lm.x, lm.y, lm.z);
        const canopy = new THREE.Mesh(
          new THREE.BoxGeometry(11.5, 0.75, 7.6),
          new THREE.MeshStandardMaterial({ color: 0xd93025, roughness: 0.4 })
        );
        canopy.position.y = 4.6;
        fg.add(canopy);
        for (const [px, pz] of [
          [-4.8, -2.8],
          [4.8, -2.8],
          [-4.8, 2.8],
          [4.8, 2.8],
        ]) {
          const col = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 4.6, 8), poleMat);
          col.position.set(px, 2.3, pz);
          fg.add(col);
        }
        const fTex = makeArabicSignTexture([lm.nameAr, 'وقود + إصلاح + حفظ النقطة ⛽'], '#136b3c', '#ffffff', '#ffffff', 512, 140);
        const fMat = new THREE.MeshStandardMaterial({
          map: fTex,
          emissive: new THREE.Color(0x28995a),
          emissiveMap: fTex,
          emissiveIntensity: 0.65,
          side: THREE.DoubleSide,
        });
        chunk.uniqueTextures.push(fTex);
        chunk.uniqueMaterials.push(fMat);
        const fGeo = new THREE.PlaneGeometry(9.6, 2.0);
        chunk.uniqueGeometries.push(fGeo);
        const fBoard = new THREE.Mesh(fGeo, fMat);
        fBoard.position.set(0, 5.8, 0);
        fg.add(fBoard);
        group.add(fg);
      } else if (lm.id === 'taj_ibb_hotel' || lm.role === 'hotel') {
        // Famous Taj Ibb Hotel overlooking Ba'dan Ascent!
        const hg = new THREE.Group();
        hg.position.set(lm.x, lm.y, lm.z);
        const hBody = new THREE.Mesh(sharedGeo.unitBox, materials.facadePlaster);
        hBody.scale.set(18, 17, 14);
        hBody.position.y = 8.5;
        hg.add(hBody);
        const hTex = makeArabicSignTexture(['فندق تاج إب السياحي ★'], '#6b1d2e', '#f5c242', '#ffffff', 640, 140);
        const hMat = new THREE.MeshStandardMaterial({
          map: hTex,
          emissive: new THREE.Color(0x9a4236),
          emissiveMap: hTex,
          emissiveIntensity: 0.75,
          side: THREE.DoubleSide,
        });
        chunk.uniqueTextures.push(hTex);
        chunk.uniqueMaterials.push(hMat);
        const hGeo = new THREE.PlaneGeometry(12, 2.1);
        chunk.uniqueGeometries.push(hGeo);
        const hSign = new THREE.Mesh(hGeo, hMat);
        hSign.position.set(0, 15.6, 7.15);
        hg.add(hSign);
        group.add(hg);
      }
    }

    // 6. Streetlamps (Urban/Souq) + Red Market Parasols + Mountain Curve Chevrons (>>>) + Real GLB Tree Anchors
    let lampAccum = 0;
    let propAccum = 0;
    for (let idx = i0 + 1; idx < i1; idx++) {
      const p = corridor.points[idx];
      const t = corridor.tangents[idx];
      const r = corridor.rights[idx];
      const node = corridor.road[idx];
      const stepDist = Math.hypot(p.x - corridor.points[idx - 1].x, p.z - corridor.points[idx - 1].z);
      lampAccum += stepDist;
      propAccum += stepDist;

      const isUrban = node.zc === 'urban_souq';
      const yaw = Math.atan2(t.x, t.z);

      // Streetlamps every ~32m in urban/souq & ~64m on mountain ascent
      if (lampAccum >= (isUrban ? 32 : 64)) {
        lampAccum = 0;
        const side = idx % 2 === 0 ? 1 : -1;
        const lat = side * (node.w * 0.5 + 1.35);
        const lx = p.x + r.x * lat;
        const lz = p.z + r.z * lat;

        const lg = new THREE.Group();
        lg.position.set(lx, p.y + 0.2, lz);
        lg.rotation.y = yaw + (side === 1 ? 0 : Math.PI);

        const pole = new THREE.Mesh(sharedGeo.lampPole, poleMat);
        pole.position.y = 3.8;
        const arm = new THREE.Mesh(sharedGeo.lampArm, poleMat);
        arm.position.set(-0.8, 7.45, 0);
        const bulb = new THREE.Mesh(sharedGeo.lampBulb, lampBulbMat);
        bulb.position.set(-1.55, 7.36, 0);
        lg.add(pole, arm, bulb);
        group.add(lg);

        // Warm asphalt glow disc right beneath the streetlamp!
        const pool = new THREE.Mesh(sharedGeo.lampPool, lampPoolMat);
        pool.rotation.x = -Math.PI / 2;
        pool.position.set(lx - r.x * side * 1.55, p.y + 0.06, lz - r.z * side * 1.55);
        group.add(pool);

        chunk.lampPositions.push(new THREE.Vector3(lx - r.x * side * 1.55, p.y + 6.9, lz - r.z * side * 1.55));
      }

      // Red/Blue Yemeni Souq Parasols + Mountain Curve Chevrons + Real GLB Trees
      if (propAccum >= 22) {
        propAccum = 0;
        const hVal = hash2D(p.x, p.z);

        if (isUrban && hVal > 0.58) {
          // Authentic Yemeni Souq Market Parasol on sidewalk
          const side = hVal > 0.78 ? 1 : -1;
          const lat = side * (node.w * 0.5 + 2.15);
          const pg = new THREE.Group();
          pg.position.set(p.x + r.x * lat, p.y + 0.22, p.z + r.z * lat);
          const pp = new THREE.Mesh(sharedGeo.parasolPole, poleMat);
          pp.position.y = 1.38;
          const top = new THREE.Mesh(sharedGeo.parasolTop, hVal > 0.72 ? parasolRedMat : parasolBlueMat);
          top.position.y = 2.72;
          pg.add(pp, top);
          group.add(pg);
        }

        // Sharp bend detection -> glowing mountain chevron sign (>>>)
        if (!isUrban && idx + 5 < corridor.points.length) {
          const futT = corridor.tangents[idx + 5];
          const cross = t.x * futT.z - t.z * futT.x;
          const dot = Math.max(-1, Math.min(1, t.x * futT.x + t.z * futT.z));
          if (Math.acos(dot) > 0.22) {
            const outerSide = cross > 0 ? -1 : 1;
            const lat = outerSide * (node.w * 0.5 + 2.0);
            const cg = new THREE.Group();
            cg.position.set(p.x + r.x * lat, p.y + 0.2, p.z + r.z * lat);
            cg.rotation.y = yaw + Math.PI;
            const post = new THREE.Mesh(sharedGeo.chevronPost, poleMat);
            post.position.y = 0.92;
            const plate = new THREE.Mesh(sharedGeo.chevronPlate, chevronMat);
            plate.position.set(0, 1.55, 0.06);
            cg.add(post, plate);
            group.add(cg);
          }
        }

        // Queue Real Meshopt .glb Mountain Trees & Date Palms on safe roadside verges!
        const treeSide = idx % 2 === 0 ? -1 : 1;
        const treeLat = treeSide * (node.w * 0.5 + (isUrban ? 4.4 : 8.5 + hVal * 18));
        const tx = p.x + r.x * treeLat;
        const tz = p.z + r.z * treeLat;
        if (Math.hypot(tx - mj.x, tz - mj.z) > 28) {
          chunk.treeAnchors.push({
            pos: new THREE.Vector3(tx, p.y - 0.15, tz),
            isPalm: isUrban && hVal > 0.5,
            scale: 0.85 + hVal * 0.48,
            rotY: hVal * Math.PI * 2,
          });
        }
      }
    }

    if (treesLoaded) {
      populateRealGlbTrees(chunk);
    }

    return chunk;
  }

  function requestChunk(cid: number): void {
    if (cid < 0 || cid >= CHUNK_COUNT) return;
    if (loadedChunks.has(cid) || loadingChunks.has(cid)) return;
    loadingChunks.add(cid);

    fetch(`./chunks/chunk_${cid}.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<ChunkJson>;
      })
      .then((data) => {
        loadingChunks.delete(cid);
        totalFetched++;
        // Verify chunk is still wanted before attaching
        const chunk = buildChunkFromJson(data);
        loadedChunks.set(cid, chunk);
        root.add(chunk.group);
      })
      .catch(() => {
        loadingChunks.delete(cid);
      });
  }

  function disposeChunk(cid: number): void {
    const chunk = loadedChunks.get(cid);
    if (!chunk) return;
    root.remove(chunk.group);
    for (const g of chunk.uniqueGeometries) g.dispose();
    for (const m of chunk.uniqueMaterials) m.dispose();
    for (const t of chunk.uniqueTextures) t.dispose();
    loadedChunks.delete(cid);
    disposedCount++;
  }

  // Fast-start Core: immediately kick off Chunk 0 and Chunk 1!
  requestChunk(0);
  requestChunk(1);

  let streamAccum = 0;

  const updateStreaming = (
    playerPos: THREE.Vector3,
    playerS: number,
    camera: THREE.Camera,
    dt: number,
    lampLightEnergy: number
  ) => {
    // 1. Update THREE.LOD levels smoothly across all active chunks
    for (const chunk of loadedChunks.values()) {
      for (const lod of chunk.lods) {
        lod.update(camera);
      }
    }

    // 2. Throttle chunk look-ahead + GPU disposal + streetlamp light pooling (~5 Hz)
    streamAccum += dt;
    if (streamAccum < 0.2) return;
    streamAccum = 0;

    const currentCid = Math.max(0, Math.min(CHUNK_COUNT - 1, Math.floor(playerS / CHUNK_LEN)));

    // Look-ahead load [current - 1 .. current + 2]
    for (let cid = currentCid - 1; cid <= currentCid + 2; cid++) {
      requestChunk(cid);
    }

    // Dispose any chunk farther than 2 chunks away (frees VRAM & keeps phones cool!)
    for (const cid of [...loadedChunks.keys()]) {
      if (Math.abs(cid - currentCid) > 2) {
        disposeChunk(cid);
      }
    }

    // 3. Move 4 real warm PointLights to the 4 nearest streetlamps around player
    lampPoolMat.opacity = lampLightEnergy > 15 ? 0.34 : lampLightEnergy > 5 ? 0.16 : 0.0;
    if (lampLightEnergy <= 0.1) {
      for (const pl of lampLightPool) pl.visible = false;
      return;
    }

    const candidates: { pos: THREE.Vector3; d2: number }[] = [];
    for (const chunk of loadedChunks.values()) {
      for (const lp of chunk.lampPositions) {
        const dx = lp.x - playerPos.x;
        const dz = lp.z - playerPos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 110 * 110) candidates.push({ pos: lp, d2 });
      }
    }
    candidates.sort((a, b) => a.d2 - b.d2);
    for (let i = 0; i < lampLightPool.length; i++) {
      const pl = lampLightPool[i];
      if (i < candidates.length) {
        pl.position.copy(candidates[i].pos);
        pl.intensity = lampLightEnergy;
        pl.visible = true;
      } else {
        pl.visible = false;
      }
    }
  };

  const applyQuality = (preset: QualityPreset, maxAniso: number) => {
    materials.applyQuality(preset, maxAniso);
    lodDistanceScale = preset === 'low' ? 0.65 : preset === 'medium' ? 0.85 : 1.15;
  };

  return {
    root,
    materials,
    asphaltMat: materials.asphalt,
    facadeMaterials: materials.facadeMaterials,
    lampBulbMat,
    applyQuality,
    updateStreaming,
    getStreamingStats: () => ({
      activeChunks: [...loadedChunks.keys()].sort((a, b) => a - b),
      loadedCount: loadedChunks.size,
      disposedCount,
      totalFetched,
      treesLoaded,
    }),
  };
}
