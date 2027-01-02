import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Corridor, LandmarkData } from './corridor';
import {
  createPBRMaterials,
  makeArabicSignTexture,
  makeChevronTexture,
  makeShopSignAtlasTexture,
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

interface TreeAsset {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

export interface SolidBoxCollider {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  rotY: number;
  label: string;
}

interface LoadedChunk {
  id: number;
  group: THREE.Group;
  uniqueGeometries: THREE.BufferGeometry[];
  uniqueMaterials: THREE.Material[];
  uniqueTextures: THREE.Texture[];
  lampPositions: THREE.Vector3[];
  solidBoxes: SolidBoxCollider[];
  treeAnchors: { pos: THREE.Vector3; variant: number; scale: number; rotY: number }[];
  treesPopulated: boolean;
}

export interface WorldHandles {
  root: THREE.Group;
  materials: PBRMaterialRegistry;
  asphaltMat: THREE.MeshStandardMaterial;
  facadeMaterials: THREE.MeshStandardMaterial[];
  lampBulbMat: THREE.MeshStandardMaterial;
  applyQuality: (preset: QualityPreset, maxAnisotropy: number) => void;
  updateStreaming: (
    playerPos: THREE.Vector3,
    playerS: number,
    camera: THREE.Camera,
    dt: number,
    lampLightEnergy: number
  ) => void;
  getNearbySolidBoxes: (x: number, z: number, radius?: number) => SolidBoxCollider[];
  getNearbyLampCount: (x: number, z: number, radius?: number) => number;
  sampleGroundHeight: (x: number, z: number, hintRoadIdx?: number) => number;
  getStreamingStats: () => {
    activeChunks: number[];
    loadedCount: number;
    disposedCount: number;
    totalFetched: number;
    treesLoaded: boolean;
    palmTreeCount: number;
    floatingBuildingCount: number;
    totalChunks: number;
  };
}

const CHUNK_LEN = 1200;
const FOUNDATION_DEPTH_M = 16.0;

function hash2D(x: number, z: number): number {
  const s = Math.sin(x * 0.0173 + z * 0.0291) * 43758.5453;
  return s - Math.floor(s);
}

/** Helper to safely merge an array of non-empty geometries into 1 draw call */
function safeMerge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  if (geos.length === 1) return geos[0];
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

export function buildYemeniWorld(corridor: Corridor, maxAnisotropy: number): WorldHandles {
  const root = new THREE.Group();
  root.name = 'YemeniWorldRootV4Instanced';

  const materials = createPBRMaterials(maxAnisotropy);
  materials.terrain.vertexColors = true;
  materials.terrain.needsUpdate = true;

  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe6b0,
    emissive: 0xffc66e,
    emissiveIntensity: 1.8,
    roughness: 0.25,
  });

  // Shared geometries for InstancedMesh batching (NEVER disposed per-chunk!)
  const sharedGeo = {
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    waterTank: new THREE.CylinderGeometry(0.68, 0.72, 1.35, 8),
    lampPole: new THREE.CylinderGeometry(0.08, 0.13, 7.6, 6),
    lampArm: new THREE.BoxGeometry(1.7, 0.1, 0.1),
    lampBulb: new THREE.BoxGeometry(0.62, 0.14, 0.26),
    lampHalo: new THREE.PlaneGeometry(1, 1),
    lampPool: (() => {
      const g = new THREE.PlaneGeometry(17.5, 17.5);
      g.rotateX(-Math.PI / 2);
      return g;
    })(),
    parasolPole: new THREE.CylinderGeometry(0.05, 0.05, 2.75, 6),
    parasolTop: new THREE.ConeGeometry(1.85, 0.62, 6),
    chevronPost: new THREE.CylinderGeometry(0.05, 0.05, 1.85, 6),
    chevronPlate: new THREE.PlaneGeometry(1.3, 0.66),
  };

  // Shared lightweight prop materials + Single 8-Sign Arabic Shop Atlas material!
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

  // Warm golden atmospheric bloom halo around EVERY streetlamp bulb (1 InstancedMesh draw call per chunk!)
  const lampHaloMat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0.0 },
      uSize: { value: 5.8 },
    },
    vertexShader: `
      uniform float uSize;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mvCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvCenter.xy += position.xy * uSize;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0 || uOpacity <= 0.005) discard;
        // Silky multi-layer warm golden sodium/LED streetlamp atmospheric bloom!
        float core = exp(-r * r * 52.0) * 0.85;
        float midHalo = exp(-r * r * 7.5) * 0.42;
        float outerMist = pow(clamp(1.0 - r, 0.0, 1.0), 2.4) * 0.28;
        float intensity = (core + midHalo + outerMist) * uOpacity;
        vec3 col = mix(vec3(1.0, 0.62, 0.20), vec3(1.0, 0.84, 0.48), clamp(midHalo * 2.4, 0.0, 1.0));
        col = mix(col, vec3(1.0, 0.97, 0.86), clamp(core * 1.1, 0.0, 1.0));
        gl_FragColor = vec4(col * intensity, intensity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  // Warm radial streetlamp pool texture (smooth golden falloff on night asphalt!)
  const lpCanvas = document.createElement('canvas');
  lpCanvas.width = 128;
  lpCanvas.height = 128;
  const lpCtx = lpCanvas.getContext('2d')!;
  const lpGrad = lpCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  lpGrad.addColorStop(0.0, 'rgba(255, 212, 134, 0.58)');
  lpGrad.addColorStop(0.42, 'rgba(255, 182, 92, 0.28)');
  lpGrad.addColorStop(0.75, 'rgba(255, 150, 56, 0.10)');
  lpGrad.addColorStop(1.0, 'rgba(255, 134, 40, 0.0)');
  lpCtx.fillStyle = lpGrad;
  lpCtx.fillRect(0, 0, 128, 128);
  const lpTex = new THREE.CanvasTexture(lpCanvas);
  lpTex.colorSpace = THREE.SRGBColorSpace;

  const lampPoolMat = new THREE.MeshBasicMaterial({
    map: lpTex,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const shopAtlasTex = makeShopSignAtlasTexture();
  const shopAtlasMat = new THREE.MeshStandardMaterial({
    map: shopAtlasTex,
    emissive: new THREE.Color(0x6e5e3c),
    emissiveMap: shopAtlasTex,
    emissiveIntensity: 0.52,
    roughness: 0.45,
  });

  // Dynamic Warm Streetlamp Light Pool (4 real PointLights following player)
  const lampLightPool: THREE.PointLight[] = [];
  for (let i = 0; i < 4; i++) {
    const pl = new THREE.PointLight(0xffc970, 28, 52, 1.32);
    pl.visible = false;
    root.add(pl);
    lampLightPool.push(pl);
  }

  // Real Meshopt .glb Lush Green Ibb Highland Trees extracted as single-mesh InstancedMesh assets!
  const highlandTreeAssets: TreeAsset[] = [];
  let treesLoaded = false;

  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);

  const extractTreeAsset = (scene: THREE.Group, targetHeight: number): TreeAsset | null => {
    scene.updateMatrixWorld(true);
    let foundMesh: THREE.Mesh | null = null;
    scene.traverse((obj) => {
      if (!foundMesh && (obj as THREE.Mesh).isMesh) {
        foundMesh = obj as THREE.Mesh;
      }
    });
    if (!foundMesh) return null;
    const mesh = foundMesh as THREE.Mesh;
    const srcGeo = mesh.geometry;
    const geo = new THREE.BufferGeometry();
    if (srcGeo.index) geo.setIndex(srcGeo.index.clone());

    // De-quantize KHR_mesh_quantization Int16/Int8 attributes cleanly into Float32 before baking matrixWorld & scale!
    const srcPos = srcGeo.getAttribute('position');
    const posArr = new Float32Array(srcPos.count * 3);
    const tmpV = new THREE.Vector3();
    for (let i = 0; i < srcPos.count; i++) {
      tmpV.fromBufferAttribute(srcPos, i).applyMatrix4(mesh.matrixWorld);
      posArr[i * 3] = tmpV.x;
      posArr[i * 3 + 1] = tmpV.y;
      posArr[i * 3 + 2] = tmpV.z;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));

    const srcUv = srcGeo.getAttribute('uv');
    if (srcUv) {
      const uvArr = new Float32Array(srcUv.count * 2);
      for (let i = 0; i < srcUv.count; i++) {
        uvArr[i * 2] = srcUv.getX(i);
        uvArr[i * 2 + 1] = srcUv.getY(i);
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    }

    geo.computeBoundingBox();
    const box = geo.boundingBox!;
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const scale = targetHeight / Math.max(0.1, size.y);
    geo.translate(-center.x, -box.min.y, -center.z);
    geo.scale(scale, scale, scale);
    geo.translate(0, -0.65, 0);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return { geometry: geo, material: mesh.material };
  };

  Promise.all([
    gltfLoader.loadAsync('./models/nature/mountain_tree.glb').catch(() => null),
    gltfLoader.loadAsync('./models/nature/highland_oak.glb').catch(() => null),
    gltfLoader.loadAsync('./models/nature/highland_sycamore.glb').catch(() => null),
  ]).then(([elm, oak, syc]) => {
    const a1 = elm ? extractTreeAsset(elm.scene, 6.4) : null;
    const a2 = oak ? extractTreeAsset(oak.scene, 6.8) : null;
    const a3 = syc ? extractTreeAsset(syc.scene, 6.2) : null;
    if (a1) highlandTreeAssets.push(a1);
    if (a2) highlandTreeAssets.push(a2);
    if (a3) highlandTreeAssets.push(a3);
    treesLoaded = highlandTreeAssets.length > 0;
    for (const chunk of loadedChunks.values()) {
      populateInstancedGlbTrees(chunk);
    }
  });

  const CHUNK_COUNT = Math.max(10, Math.ceil(corridor.totalLengthM / CHUNK_LEN));

  // Shared animated Waterfall & Wadi Stream water textures (UV scrolled each frame!)
  const wfCanvas = document.createElement('canvas');
  wfCanvas.width = 128;
  wfCanvas.height = 256;
  const wfCtx = wfCanvas.getContext('2d')!;
  const wfGrad = wfCtx.createLinearGradient(0, 0, 128, 0);
  wfGrad.addColorStop(0.0, 'rgba(130, 200, 235, 0.25)');
  wfGrad.addColorStop(0.25, 'rgba(210, 240, 255, 0.85)');
  wfGrad.addColorStop(0.50, 'rgba(245, 252, 255, 0.96)');
  wfGrad.addColorStop(0.75, 'rgba(205, 238, 255, 0.84)');
  wfGrad.addColorStop(1.0, 'rgba(130, 200, 235, 0.25)');
  wfCtx.fillStyle = wfGrad;
  wfCtx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 42; i++) {
    const sx = (i * 29) % 116 + 4;
    const sy = (i * 47) % 240;
    wfCtx.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.72)' : 'rgba(165,220,248,0.45)';
    wfCtx.fillRect(sx, sy, 3 + (i % 4), 22 + (i % 28));
  }
  const waterfallTex = new THREE.CanvasTexture(wfCanvas);
  waterfallTex.wrapS = THREE.RepeatWrapping;
  waterfallTex.wrapT = THREE.RepeatWrapping;
  waterfallTex.colorSpace = THREE.SRGBColorSpace;

  const waterfallMat = new THREE.MeshStandardMaterial({
    map: waterfallTex,
    color: 0xdcf4ff,
    emissive: new THREE.Color(0x4a82a6),
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 0.88,
    roughness: 0.12,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });

  const wadiStreamMat = new THREE.MeshStandardMaterial({
    map: waterfallTex,
    color: 0x3b8ab0,
    emissive: new THREE.Color(0x16425a),
    emissiveIntensity: 0.22,
    transparent: true,
    opacity: 0.82,
    roughness: 0.08,
    metalness: 0.28,
    side: THREE.DoubleSide,
  });

  // =========================================================================
  // GLOBAL DETERMINISTIC TERRAIN HEIGHT FUNCTION (ZERO INTRUSION + REAL GROUNDING!)
  // =========================================================================
  const totalPts = corridor.points.length;
  const mj = corridor.alMajd;
  const mjFwd = new THREE.Vector2(mj.forward[0], mj.forward[1]).normalize();
  const mjRight = new THREE.Vector2(mj.right[0], mj.right[1]).normalize();

  function sampleTerrainHeight(
    wx: number,
    wz: number,
    hintIdx?: number,
    rangeLo?: number,
    rangeHi?: number
  ): { y: number; dist: number; roadY: number; safeHalf: number; roadW: number; isUrban: boolean } {
    let nearestD2 = Infinity;
    let nearestIdx = 0;
    let wSum = 0;
    let yWeighted = 0;

    // Fast windowed scan around hintIdx (4-wheel grounding) or chunk range (75x faster chunk streaming!)
    if (hintIdx !== undefined || (rangeLo !== undefined && rangeHi !== undefined)) {
      const lo = rangeLo !== undefined ? Math.max(0, rangeLo) : Math.max(0, Math.floor(hintIdx!) - 36);
      const hi = rangeHi !== undefined ? Math.min(totalPts - 1, rangeHi) : Math.min(totalPts - 1, Math.floor(hintIdx!) + 36);
      const stride = hi - lo > 120 ? 3 : 1;
      for (let i = lo; i <= hi; i += stride) {
        const p = corridor.points[i];
        const dx = wx - p.x;
        const dz = wz - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearestD2) {
          nearestD2 = d2;
          nearestIdx = i;
        }
        if (d2 < 320 * 320) {
          const w = 1 / (d2 + 2200);
          wSum += w;
          yWeighted += p.y * w;
        }
      }
      if (stride > 1) {
        const rLo = Math.max(lo, nearestIdx - stride);
        const rHi = Math.min(hi, nearestIdx + stride);
        for (let i = rLo; i <= rHi; i++) {
          const p = corridor.points[i];
          const dx = wx - p.x;
          const dz = wz - p.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < nearestD2) {
            nearestD2 = d2;
            nearestIdx = i;
          }
        }
      }
    } else {
      for (let i = 0; i < totalPts; i += 6) {
        const p = corridor.points[i];
        const dx = wx - p.x;
        const dz = wz - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearestD2) {
          nearestD2 = d2;
          nearestIdx = i;
        }
        if (d2 < 320 * 320) {
          const w = 1 / (d2 + 2200);
          wSum += w;
          yWeighted += p.y * w;
        }
      }
      for (let i = Math.max(0, nearestIdx - 6); i <= Math.min(totalPts - 1, nearestIdx + 6); i++) {
        const p = corridor.points[i];
        const dx = wx - p.x;
        const dz = wz - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < nearestD2) {
          nearestD2 = d2;
          nearestIdx = i;
        }
      }
    }

    const roadP = corridor.points[nearestIdx];
    const roadW = corridor.road[nearestIdx].w;
    const isUrban = corridor.road[nearestIdx].zc === 'urban_souq';
    const isMountain = !isUrban;
    const smoothBaseY = wSum > 0 ? yWeighted / wSum : roadP.y;
    let dist = Math.sqrt(nearestD2);

    const dxM = wx - mj.x;
    const dzM = wz - mj.z;
    const alongSide = dxM * mjRight.x + dzM * mjRight.y;
    const perpSide = Math.abs(dxM * mjFwd.x + dzM * mjFwd.y);
    if (Math.abs(alongSide) < 76 && perpSide < 22) {
      dist = Math.min(dist, Math.max(0, perpSide - 7.5));
    }

    const halfW = roadW * 0.5;
    const safeHalf = halfW + 8.5;
    // Directly under asphalt & inner curb (+2.4m): carved -0.92m so ZERO terrain triangles poke through tight hairpin bends!
    // Outside +2.4m .. safeHalf: smooth gentle off-road shoulder at -0.30m for 4-wheel grounded off-road driving!
    const shoulderBlend = THREE.MathUtils.smoothstep(dist, halfW + 2.4, halfW + 5.2);
    let y = THREE.MathUtils.lerp(roadP.y - 0.92, roadP.y - 0.30, shoulderBlend);

    if (dist > safeHalf) {
      const t = Math.min(1, (dist - safeHalf) / 115);
      const smoothT = t * t * (3 - 2 * t);
      const ridgeNoise =
        Math.sin(wx * 0.014) * Math.cos(wz * 0.013) * 11 +
        Math.sin(wx * 0.035 + wz * 0.027) * 3.8;
      const blendedBase = THREE.MathUtils.lerp(roadP.y, smoothBaseY, smoothT);
      if (isMountain) {
        y = blendedBase - 0.30 + (24 + ridgeNoise) * smoothT;
      } else {
        y = blendedBase - 0.30 + (12 + ridgeNoise * 0.5) * smoothT;
      }
    }

    // Strict road-surface clearance guard so mountains NEVER clip asphalt even on tight hairpins!
    if (dist <= halfW + 2.5) {
      y = Math.min(y, roadP.y - 0.85);
    }

    return { y, dist, roadY: roadP.y, safeHalf, roadW, isUrban };
  }

  /**
   * Exact continuous visual ground elevation at any world (x, z) for 4-wheel car grounding (v9.5.3)!
   * Matches the EXACT ribbon geometry built on EVERY chunk (urban AND mountain):
   *   - Asphalt      [0 .. halfW]               -> roadY + 0.03
   *   - Curb Ramp    [halfW .. halfW + 0.35]    -> roadY + 0.03 .. roadY + 0.22
   *   - Sidewalk Top [halfW + 0.35 .. halfW + 2.85] -> roadY + 0.22 (ZERO sinking!)
   *   - Outer Slope  [halfW + 2.85 .. halfW + 4.40] -> smooth ramp down to carved shoulder terrain
   */
  const sampleGroundHeight = (wx: number, wz: number, hintRoadIdx?: number): number => {
    const h = sampleTerrainHeight(wx, wz, hintRoadIdx);
    const halfW = h.roadW * 0.5;
    const asphaltY = h.roadY + 0.03;
    const sidewalkY = h.roadY + 0.22;

    if (h.dist <= halfW) {
      return asphaltY;
    }
    if (h.dist <= halfW + 0.35) {
      const t = (h.dist - halfW) / 0.35;
      return THREE.MathUtils.lerp(asphaltY, sidewalkY, t);
    }
    if (h.dist <= halfW + 2.85) {
      return sidewalkY;
    }
    const safeTerrainY = Math.max(h.y, h.roadY - 0.35);
    if (h.dist <= halfW + 4.4) {
      const t = THREE.MathUtils.smoothstep(h.dist, halfW + 2.85, halfW + 4.4);
      return THREE.MathUtils.lerp(sidewalkY, safeTerrainY, t);
    }
    return Math.max(h.y, h.roadY - 0.45);
  };

  // =========================================================================
  // MERGED LOW-DRAW-CALL AL-MAJD 4-WAY CROSSROADS (~9 Draw Calls Total!)
  // =========================================================================
  const buildAlMajdIntersection = () => {
    const g = new THREE.Group();
    g.name = 'AlMajd4WayIntersection';
    const fwd = new THREE.Vector3(mj.forward[0], 0, mj.forward[1]).normalize();
    const right = new THREE.Vector3(mj.right[0], 0, mj.right[1]).normalize();
    const yaw = Math.atan2(fwd.x, fwd.z);
    const mat4 = new THREE.Matrix4();
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    const one = new THREE.Vector3(1, 1, 1);

    const addBoxTo = (list: THREE.BufferGeometry[], w: number, h: number, d: number, pos: THREE.Vector3) => {
      const b = new THREE.BoxGeometry(w, h, d);
      mat4.compose(pos, qYaw, one);
      b.applyMatrix4(mat4);
      list.push(b);
    };

    // 1. Merged Asphalt (center apron + continuous crossroad deck) -> 1 Draw Call
    const asphaltGeos: THREE.BufferGeometry[] = [];
    addBoxTo(asphaltGeos, 26, 0.35, 26, new THREE.Vector3(mj.x, mj.y - 0.16, mj.z));
    addBoxTo(asphaltGeos, 132, 0.34, 11.4, new THREE.Vector3(mj.x, mj.y - 0.165, mj.z));
    g.add(new THREE.Mesh(safeMerge(asphaltGeos)!, materials.asphalt));

    // 2. Merged Curbs, Sidewalks, Foundations -> 3 Draw Calls total!
    const curbGeos: THREE.BufferGeometry[] = [];
    const swGeos: THREE.BufferGeometry[] = [];
    const foundGeos: THREE.BufferGeometry[] = [];

    for (const sideArm of [-1, 1] as const) {
      for (const edge of [-1, 1] as const) {
        addBoxTo(
          curbGeos,
          52,
          0.28,
          0.45,
          new THREE.Vector3(
            mj.x + right.x * (sideArm * 39) + fwd.x * (edge * 5.95),
            mj.y + 0.06,
            mj.z + right.z * (sideArm * 39) + fwd.z * (edge * 5.95)
          )
        );
        addBoxTo(
          swGeos,
          52,
          0.24,
          2.3,
          new THREE.Vector3(
            mj.x + right.x * (sideArm * 39) + fwd.x * (edge * 7.2),
            mj.y + 0.08,
            mj.z + right.z * (sideArm * 39) + fwd.z * (edge * 7.2)
          )
        );
      }
      addBoxTo(
        foundGeos,
        52,
        8,
        16.5,
        new THREE.Vector3(mj.x + right.x * (sideArm * 39), mj.y - 4.18, mj.z + right.z * (sideArm * 39))
      );
    }

    // Al-Majd Hospital foundation merged right into foundGeos!
    const hospPos = new THREE.Vector3(mj.x + right.x * 30 + fwd.x * 16, mj.y, mj.z + right.z * 30 + fwd.z * 16);
    addBoxTo(
      foundGeos,
      22.6,
      FOUNDATION_DEPTH_M,
      16.6,
      new THREE.Vector3(hospPos.x, hospPos.y - FOUNDATION_DEPTH_M * 0.5, hospPos.z)
    );

    g.add(new THREE.Mesh(safeMerge(curbGeos)!, materials.curb));
    g.add(new THREE.Mesh(safeMerge(swGeos)!, materials.sidewalk));
    g.add(new THREE.Mesh(safeMerge(foundGeos)!, materials.retaining));

    // 3. Merged Zebra Crosswalks -> 1 Draw Call!
    const stripeGeos: THREE.BufferGeometry[] = [];
    for (const offset of [-10.2, 10.2]) {
      for (let s = -4.2; s <= 4.2; s += 1.4) {
        const st = new THREE.PlaneGeometry(0.65, 2.3);
        st.rotateX(-Math.PI / 2);
        st.rotateY(yaw);
        st.translate(mj.x + fwd.x * offset + right.x * s, mj.y + 0.055, mj.z + fwd.z * offset + right.z * s);
        stripeGeos.push(st);
      }
    }
    g.add(new THREE.Mesh(safeMerge(stripeGeos)!, new THREE.MeshStandardMaterial({ color: 0xf4f1e6, roughness: 0.72 })));

    // 4. Merged Gantry Poles + Board -> 2 Draw Calls!
    const gantryPos = new THREE.Vector3(mj.x - fwd.x * 16.5, mj.y, mj.z - fwd.z * 16.5);
    const gantryGroup = new THREE.Group();
    gantryGroup.position.copy(gantryPos);
    gantryGroup.rotation.y = yaw;

    const pL = new THREE.CylinderGeometry(0.18, 0.22, 9.6, 8);
    pL.translate(-7.8, 3.0, 0);
    const pR = new THREE.CylinderGeometry(0.18, 0.22, 9.6, 8);
    pR.translate(7.8, 3.0, 0);
    const bar = new THREE.BoxGeometry(16.2, 0.34, 0.34);
    bar.translate(0, 7.2, 0);
    gantryGroup.add(new THREE.Mesh(safeMerge([pL, pR, bar])!, poleMat));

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
    board.rotation.y = Math.PI;
    gantryGroup.add(board);
    g.add(gantryGroup);

    // 5. Al-Majd Hospital + Sign -> 2 Draw Calls!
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
  // RIBBON GEOMETRY HELPER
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
    const pad = 140;
    minX -= pad;
    maxX += pad;
    minZ -= pad;
    maxZ += pad;

    const step = 18;
    const nx = Math.max(10, Math.min(44, Math.ceil((maxX - minX) / step)));
    const nz = Math.max(10, Math.min(44, Math.ceil((maxZ - minZ) / step)));

    const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, nx, nz);
    geo.rotateX(-Math.PI / 2);
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    geo.translate(cx, 0, cz);

    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const rLo = Math.max(0, iStart - 45);
    const rHi = Math.min(totalPts - 1, iEnd + 45);
    for (let vi = 0; vi < pos.count; vi++) {
      const vx = pos.getX(vi);
      const vz = pos.getZ(vi);
      const h = sampleTerrainHeight(vx, vz, undefined, rLo, rHi);
      pos.setY(vi, h.y);

      // Multi-tone Yemeni highland palette: emerald terraces, deep olive hills & dark volcanic basalt rock!
      const n1 = Math.sin(vx * 0.024 + vz * 0.019) * 0.5 + 0.5;
      const n2 = Math.cos(vx * 0.055 - vz * 0.048) * 0.5 + 0.5;
      const elevMix = THREE.MathUtils.clamp((h.y - 12) / 140, 0, 1);
      const rockMix = THREE.MathUtils.clamp((n2 - 0.62) * 2.4 + elevMix * 0.35, 0, 0.72);

      // Base rich highland green varying from lush emerald to olive meadow
      const grR = THREE.MathUtils.lerp(0.68, 0.94, n1);
      const grG = THREE.MathUtils.lerp(0.84, 1.08, n1 * 0.7 + n2 * 0.3);
      const grB = THREE.MathUtils.lerp(0.56, 0.78, n1);

      // Volcanic basalt rock tint for rugged mountain outcrops
      const rkR = 0.54;
      const rkG = 0.53;
      const rkB = 0.50;

      colors[vi * 3] = THREE.MathUtils.lerp(grR, rkR, rockMix);
      colors[vi * 3 + 1] = THREE.MathUtils.lerp(grG, rkG, rockMix);
      colors[vi * 3 + 2] = THREE.MathUtils.lerp(grB, rkB, rockMix);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  // =========================================================================
  // INSTANCED REAL GLB HIGHLAND TREES (VARIED SIZES, TILT & FOLIAGE HUES — 0 EXTRA DCs!)
  // =========================================================================
  function populateInstancedGlbTrees(chunk: LoadedChunk): void {
    if (chunk.treesPopulated || !treesLoaded || highlandTreeAssets.length === 0) return;
    chunk.treesPopulated = true;

    const buckets: { pos: THREE.Vector3; scale: number; rotY: number }[][] = highlandTreeAssets.map(() => []);
    for (const a of chunk.treeAnchors) {
      buckets[a.variant % highlandTreeAssets.length].push(a);
    }

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    buckets.forEach((list, vi) => {
      if (list.length === 0) return;
      const asset = highlandTreeAssets[vi];
      const im = new THREE.InstancedMesh(asset.geometry, asset.material, list.length);
      list.forEach((t, idx) => {
        const h1 = hash2D(t.pos.x * 1.17 + idx, t.pos.z * 0.89);
        const h2 = hash2D(t.pos.z * 1.31, t.pos.x * 0.73 + idx);
        const sx = t.scale * (0.82 + h1 * 0.42);
        const sy = t.scale * (0.76 + h2 * 0.58);
        const sz = t.scale * (0.82 + (1 - h1) * 0.42);
        dummy.position.copy(t.pos);
        dummy.rotation.set((h1 - 0.5) * 0.12, t.rotY, (h2 - 0.5) * 0.12);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        im.setMatrixAt(idx, dummy.matrix);

        // Varied natural highland greens (olive, deep cypress, sunlit emerald)
        tint.setHSL(0.26 + (h1 - 0.5) * 0.08, 0.34 + h2 * 0.22, 0.44 + h1 * 0.18);
        im.setColorAt(idx, tint);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
      chunk.group.add(im);
    });
  }

  // =========================================================================
  // CHUNK STREAMER WITH INSTANCEDMESH BATCHING (~20 Draw Calls per Chunk!)
  // =========================================================================
  const loadedChunks = new Map<number, LoadedChunk>();
  const loadingChunks = new Set<number>();
  let totalFetched = 0;
  let disposedCount = 0;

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
      solidBoxes: [],
      treeAnchors: [],
      treesPopulated: false,
    };

    const i0 = Math.max(0, corridor.getIndexForDistance(data.sStart) - 2);
    const i1 = Math.min(corridor.points.length - 1, corridor.getIndexForDistance(data.sEnd) + 2);

    // 1. Road Asphalt (1 Draw Call)
    const roadGeo = buildRibbon(i0, i1, (w) => -w * 0.5, (w) => w * 0.5, 0.03, 0.03, 1 / 16);
    chunk.uniqueGeometries.push(roadGeo);
    group.add(new THREE.Mesh(roadGeo, materials.asphalt));

    // 2. Merged Left+Right Curbs (1 DC), Sidewalks (1 DC), -10m Retaining Walls (1 DC)
    const curbParts: THREE.BufferGeometry[] = [];
    const swParts: THREE.BufferGeometry[] = [];
    const retParts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1] as const) {
      curbParts.push(
        buildRibbon(
          i0,
          i1,
          (w) => side * (w * 0.5 + (side === 1 ? 0 : 0.35)),
          (w) => side * (w * 0.5 + (side === 1 ? 0.35 : 0)),
          side === 1 ? 0.03 : 0.22,
          side === 1 ? 0.22 : 0.03,
          1 / 2.2
        )
      );
      swParts.push(
        buildRibbon(
          i0,
          i1,
          (w) => side * (w * 0.5 + (side === 1 ? 0.35 : 2.85)),
          (w) => side * (w * 0.5 + (side === 1 ? 2.85 : 0.35)),
          0.22,
          0.22,
          1 / 4.0
        )
      );
      retParts.push(
        buildRibbon(
          i0,
          i1,
          (w) => side * (w * 0.5 + (side === 1 ? 2.85 : 6.4)),
          (w) => side * (w * 0.5 + (side === 1 ? 6.4 : 2.85)),
          side === 1 ? 0.22 : -10.0,
          side === 1 ? -10.0 : 0.22,
          1 / 6.0
        )
      );
    }
    const mergedCurb = safeMerge(curbParts)!;
    const mergedSw = safeMerge(swParts)!;
    const mergedRet = safeMerge(retParts)!;
    chunk.uniqueGeometries.push(mergedCurb, mergedSw, mergedRet);
    group.add(new THREE.Mesh(mergedCurb, materials.curb));
    group.add(new THREE.Mesh(mergedSw, materials.sidewalk));
    group.add(new THREE.Mesh(mergedRet, materials.retaining));

    // 3. Carved Green Ibb Mountain Terrain Tile (1 DC)
    const terrainGeo = buildCarvedTerrainTile(i0, i1);
    chunk.uniqueGeometries.push(terrainGeo);
    group.add(new THREE.Mesh(terrainGeo, materials.terrain));

    // 4. INSTANCED YEMENI BUILDINGS + -14m STONE PLINTHS + PARAPETS + TANKS + MERGED SHOP SIGNS (7 DCs TOTAL!)
    const validBuildings = data.buildings.filter((b) => Math.hypot(b.x - mj.x, b.z - mj.z) >= 36);
    for (const b of validBuildings) {
      chunk.solidBoxes.push({
        x: b.x,
        z: b.z,
        halfW: b.w * 0.5,
        halfD: b.d * 0.5,
        rotY: b.rotY,
        label: 'building',
      });
    }
    if (validBuildings.length > 0) {
      const dummy = new THREE.Object3D();
      const stoneList: ChunkBuilding[] = [];
      const basaltList: ChunkBuilding[] = [];
      const plasterList: ChunkBuilding[] = [];
      for (const b of validBuildings) {
        if (b.mat === 'basalt') basaltList.push(b);
        else if (b.mat === 'plaster') plasterList.push(b);
        else stoneList.push(b);
      }

      const addBodyInstances = (list: ChunkBuilding[], mat: THREE.Material) => {
        if (list.length === 0) return;
        const im = new THREE.InstancedMesh(sharedGeo.unitBox, mat, list.length);
        list.forEach((b, i) => {
          dummy.position.set(b.x, b.y + b.h * 0.5, b.z);
          dummy.rotation.set(0, b.rotY, 0);
          dummy.scale.set(b.w, b.h, b.d);
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix);
        });
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        group.add(im);
      };

      addBodyInstances(stoneList, materials.facadeStone);
      addBodyInstances(basaltList, materials.facadeBasalt);
      addBodyInstances(plasterList, materials.facadePlaster);

      // -14m Stone Foundation Plinths (1 InstancedMesh -> 1 DC!)
      const plinthIM = new THREE.InstancedMesh(sharedGeo.unitBox, materials.retaining, validBuildings.length);
      const rimIM = new THREE.InstancedMesh(sharedGeo.unitBox, roofMat, validBuildings.length);
      const tankIM = new THREE.InstancedMesh(sharedGeo.waterTank, tankMat, validBuildings.length);
      const shopQuads: THREE.BufferGeometry[] = [];

      validBuildings.forEach((b, i) => {
        dummy.position.set(b.x, b.y - FOUNDATION_DEPTH_M * 0.5 + 0.12, b.z);
        dummy.rotation.set(0, b.rotY, 0);
        dummy.scale.set(b.w + 0.45, FOUNDATION_DEPTH_M, b.d + 0.45);
        dummy.updateMatrix();
        plinthIM.setMatrixAt(i, dummy.matrix);

        dummy.position.set(b.x, b.y + b.h + 0.36, b.z);
        dummy.scale.set(b.w + 0.35, 0.72, b.d + 0.35);
        dummy.updateMatrix();
        rimIM.setMatrixAt(i, dummy.matrix);

        const sinR = Math.sin(b.rotY);
        const cosR = Math.cos(b.rotY);
        const tx = b.x + b.w * 0.2 * cosR - b.d * 0.18 * sinR;
        const tz = b.z - b.w * 0.2 * sinR - b.d * 0.18 * cosR;
        dummy.position.set(tx, b.y + b.h + 1.15, tz);
        dummy.rotation.set(0, b.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        tankIM.setMatrixAt(i, dummy.matrix);

        // Merge flush Arabic shop signboard into 1 chunk-level Atlas mesh!
        if (b.shop || hash2D(b.x, b.z) > 0.38) {
          const slot = Math.floor(hash2D(b.x * 1.7, b.z * 2.3) * 8) % 8;
          const col = slot % 2;
          const row = Math.floor(slot / 2);
          const u0 = col * 0.5;
          const u1 = u0 + 0.5;
          const v1 = 1 - row * 0.25;
          const v0 = v1 - 0.25;

          const signW = Math.min(b.w * 0.82, 7.6);
          const q = new THREE.PlaneGeometry(signW, 1.35);
          const uv = q.getAttribute('uv') as THREE.BufferAttribute;
          // Remap PlaneGeometry UVs onto the chosen 1 of 8 Arabic shop sign cells
          for (let ui = 0; ui < uv.count; ui++) {
            uv.setXY(ui, uv.getX(ui) > 0.5 ? u1 : u0, uv.getY(ui) > 0.5 ? v1 : v0);
          }
          q.translate(0, 3.35, b.d * 0.5 + 0.08);
          q.rotateY(b.rotY);
          q.translate(b.x, b.y, b.z);
          shopQuads.push(q);
        }
      });

      plinthIM.instanceMatrix.needsUpdate = true;
      rimIM.instanceMatrix.needsUpdate = true;
      tankIM.instanceMatrix.needsUpdate = true;
      plinthIM.computeBoundingSphere();
      rimIM.computeBoundingSphere();
      tankIM.computeBoundingSphere();
      group.add(plinthIM, rimIM, tankIM);

      const mergedShops = safeMerge(shopQuads);
      if (mergedShops) {
        chunk.uniqueGeometries.push(mergedShops);
        group.add(new THREE.Mesh(mergedShops, shopAtlasMat));
      }
    }

    // 5. Fuel & Repair Stations + Landmarks (deduplicated by id, grounded with -16m plinths!)
    const seenLmIds = new Set<string>();
    for (const lm of [...data.landmarks, ...data.fuelStations]) {
      if (seenLmIds.has(lm.id)) continue;
      seenLmIds.add(lm.id);
      if (lm.role === 'fuel_repair') {
        const fg = new THREE.Group();
        fg.position.set(lm.x, lm.y, lm.z);
        const padPlinth = new THREE.Mesh(new THREE.BoxGeometry(14, FOUNDATION_DEPTH_M, 10), materials.retaining);
        padPlinth.position.y = -FOUNDATION_DEPTH_M * 0.5 + 0.08;
        fg.add(padPlinth);

        const canopy = new THREE.Mesh(
          new THREE.BoxGeometry(11.5, 0.75, 7.6),
          new THREE.MeshStandardMaterial({ color: 0xd93025, roughness: 0.4 })
        );
        canopy.position.y = 4.6;
        fg.add(canopy);
        const cols: THREE.BufferGeometry[] = [];
        for (const [px, pz] of [[-4.8, -2.8], [4.8, -2.8], [-4.8, 2.8], [4.8, 2.8]]) {
          const c = new THREE.CylinderGeometry(0.22, 0.24, 4.6, 8);
          c.translate(px, 2.3, pz);
          cols.push(c);
        }
        const mCols = safeMerge(cols)!;
        chunk.uniqueGeometries.push(mCols);
        fg.add(new THREE.Mesh(mCols, poleMat));

        const fTex = makeArabicSignTexture([lm.nameAr, '⛽ وقود + 🔧 ورشة إصلاح وبنشر'], '#0f7a42', '#6effa8', '#ffffff', 512, 140);
        const fMat = new THREE.MeshStandardMaterial({
          map: fTex,
          emissive: new THREE.Color(0x28c76f),
          emissiveMap: fTex,
          emissiveIntensity: 0.88,
          side: THREE.DoubleSide,
        });
        chunk.uniqueTextures.push(fTex);
        chunk.uniqueMaterials.push(fMat);
        const fGeo = new THREE.PlaneGeometry(9.8, 2.1);
        chunk.uniqueGeometries.push(fGeo);
        const fBoard = new THREE.Mesh(fGeo, fMat);
        fBoard.position.set(0, 5.8, 0);
        fg.add(fBoard);

        // Glowing green ground repair/refuel bay halo so players spot workshops instantly!
        const repairPadGeo = new THREE.PlaneGeometry(13.2, 9.2);
        repairPadGeo.rotateX(-Math.PI / 2);
        const repairPadMat = new THREE.MeshBasicMaterial({
          color: 0x22e57a,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
        });
        chunk.uniqueGeometries.push(repairPadGeo);
        chunk.uniqueMaterials.push(repairPadMat);
        const repairPad = new THREE.Mesh(repairPadGeo, repairPadMat);
        repairPad.position.set(0, 0.14, 0);
        fg.add(repairPad);

        group.add(fg);
        // Solid fuel station pillar colliders so cars cannot clip through canopy columns!
        for (const [px, pz] of [[-4.8, -2.8], [4.8, -2.8], [-4.8, 2.8], [4.8, 2.8]]) {
          chunk.solidBoxes.push({ x: lm.x + px, z: lm.z + pz, halfW: 0.45, halfD: 0.45, rotY: 0, label: 'fuel_pillar' });
        }
      } else if (lm.id === 'taj_ibb_hotel' || lm.id === 'taj_ibb' || lm.role === 'hotel' || lm.role === 'hotel_taj') {
        const hg = new THREE.Group();
        hg.position.set(lm.x, lm.y, lm.z);
        const hPlinth = new THREE.Mesh(new THREE.BoxGeometry(18.6, FOUNDATION_DEPTH_M, 14.6), materials.retaining);
        hPlinth.position.y = -FOUNDATION_DEPTH_M * 0.5 + 0.1;
        const hBody = new THREE.Mesh(sharedGeo.unitBox, materials.facadePlaster);
        hBody.scale.set(18, 17, 14);
        hBody.position.y = 8.5;
        hg.add(hPlinth, hBody);
        const hTex = makeArabicSignTexture(['فندق ومنتزه تاج إب السياحي ★'], '#6b1d2e', '#f5c242', '#ffffff', 640, 140);
        const hMat = new THREE.MeshStandardMaterial({
          map: hTex,
          emissive: new THREE.Color(0x9a4236),
          emissiveMap: hTex,
          emissiveIntensity: 0.78,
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
        chunk.solidBoxes.push({ x: lm.x, z: lm.z, halfW: 9.2, halfD: 7.2, rotY: 0, label: 'taj_ibb' });
      } else if (lm.role === 'waterfall') {
        // HAISAN / AL-DAWJ FLOWING WATERFALL + VOLCANIC CLIFF + ROADSIDE MOUNTAIN WADI STREAM!
        const ri = Math.min(corridor.points.length - 1, Math.max(0, lm.roadIndex));
        const rT = corridor.tangents[ri];
        const rR = corridor.rights[ri];
        const roadYaw = Math.atan2(rT.x, rT.z);

        const wfg = new THREE.Group();
        wfg.position.set(lm.x, lm.y, lm.z);
        wfg.rotation.y = roadYaw;

        // Towering dark volcanic basalt cliff face (anchored -16m deep!)
        const cliffGeo = new THREE.BoxGeometry(10.5, 34, 24);
        chunk.uniqueGeometries.push(cliffGeo);
        const cliffMesh = new THREE.Mesh(cliffGeo, materials.retaining);
        cliffMesh.position.set(4.5, 10, 0);
        wfg.add(cliffMesh);

        // Cascading animated Waterfall Curtain pouring down the basalt cliff!
        const wfPlaneGeo = new THREE.PlaneGeometry(7.2, 23.0);
        chunk.uniqueGeometries.push(wfPlaneGeo);
        const wfMesh = new THREE.Mesh(wfPlaneGeo, waterfallMat);
        wfMesh.position.set(-1.05, 11.4, 0);
        wfMesh.rotation.y = -Math.PI / 2;
        wfMesh.rotation.z = 0.08;
        wfg.add(wfMesh);

        // Frothy splash pool & cliffside flowing Mountain Wadi Stream channel (tucked neatly beside cliff, NEVER crossing asphalt!)
        const streamGeo = new THREE.PlaneGeometry(3.2, 22.0);
        streamGeo.rotateX(-Math.PI / 2);
        chunk.uniqueGeometries.push(streamGeo);
        const streamMesh = new THREE.Mesh(streamGeo, wadiStreamMat);
        streamMesh.position.set(-2.2, 0.04, 0);
        wfg.add(streamMesh);

        // Crisp Yemeni scenic marker sign for Haisan Waterfall (correctly facing approaching drivers!)
        const wfSignTex = makeArabicSignTexture(['شلالات حيسان / الضوج 💧', 'مجرى السيل الجبلي — بعدان'], '#0b5d69', '#8ce8ff', '#ffffff', 640, 160);
        const wfSignMat = new THREE.MeshStandardMaterial({
          map: wfSignTex,
          emissive: new THREE.Color(0x2899b8),
          emissiveMap: wfSignTex,
          emissiveIntensity: 0.72,
          side: THREE.DoubleSide,
        });
        chunk.uniqueTextures.push(wfSignTex);
        chunk.uniqueMaterials.push(wfSignMat);
        const wfSignGeo = new THREE.PlaneGeometry(7.2, 1.9);
        chunk.uniqueGeometries.push(wfSignGeo);
        const wfSign = new THREE.Mesh(wfSignGeo, wfSignMat);
        wfSign.position.set(-2.4, 5.2, -13);
        wfSign.rotation.y = 0;
        const postGeo = new THREE.CylinderGeometry(0.08, 0.08, 5.2, 6);
        chunk.uniqueGeometries.push(postGeo);
        for (const px of [-2.4, 2.4]) {
          const p = new THREE.Mesh(postGeo, poleMat);
          p.position.set(-2.4 + px, 2.6, -13);
          wfg.add(p);
        }
        wfg.add(wfSign);

        group.add(wfg);
        // Solid cliff collider so player cannot drive inside the basalt waterfall cliff!
        chunk.solidBoxes.push({
          x: lm.x + rR.x * 4.5,
          z: lm.z + rR.z * 4.5,
          halfW: 5.4,
          halfD: 12.2,
          rotY: roadYaw,
          label: 'haisan_waterfall_cliff',
        });
      } else if (lm.role === 'rock_tunnel') {
        // HAISAN ROCKY MOUNTAIN TUNNEL / ARCHWAY (14.2m wide x 8.2m clear height x 36m long!)
        const ri = Math.min(corridor.points.length - 1, Math.max(0, lm.roadIndex));
        const rP = corridor.points[ri];
        const rT = corridor.tangents[ri];
        const rR = corridor.rights[ri];
        const roadYaw = Math.atan2(rT.x, rT.z);

        const tg = new THREE.Group();
        tg.position.set(rP.x, rP.y, rP.z);
        tg.rotation.y = roadYaw;

        const tunnelLen = 36;
        const wallOffset = 7.8; // Clear 12.8m interior span for two highway lanes + shoulders!
        const leftWall = new THREE.BoxGeometry(3.2, 16, tunnelLen);
        leftWall.translate(-wallOffset, 3.5, 0);
        const rightWall = new THREE.BoxGeometry(3.2, 16, tunnelLen);
        rightWall.translate(wallOffset, 3.5, 0);
        const archRoof = new THREE.BoxGeometry(19.6, 5.2, tunnelLen + 1.0);
        archRoof.translate(0, 10.6, 0);
        const mergedTunnel = safeMerge([leftWall, rightWall, archRoof])!;
        chunk.uniqueGeometries.push(mergedTunnel);
        tg.add(new THREE.Mesh(mergedTunnel, materials.retaining));

        // Warm amber tunnel safety chevron portal sign
        const tunTex = makeArabicSignTexture(['نفق وممر حيسان الصخري', '⚠️ خفّف السرعة وأشعل الكشافات'], '#0b5c34', '#f7d24b', '#ffffff', 640, 160);
        const tunMat = new THREE.MeshStandardMaterial({
          map: tunTex,
          emissive: new THREE.Color(0x45a36b),
          emissiveMap: tunTex,
          emissiveIntensity: 0.78,
          side: THREE.DoubleSide,
        });
        chunk.uniqueTextures.push(tunTex);
        chunk.uniqueMaterials.push(tunMat);
        const tunSignGeo = new THREE.PlaneGeometry(8.8, 2.0);
        chunk.uniqueGeometries.push(tunSignGeo);
        const tunSign = new THREE.Mesh(tunSignGeo, tunMat);
        tunSign.position.set(0, 9.2, -tunnelLen * 0.5 - 0.65);
        tunSign.rotation.y = Math.PI;
        tg.add(tunSign);
        group.add(tg);

        // Solid tunnel left & right rock wall colliders!
        for (const side of [-1, 1]) {
          chunk.solidBoxes.push({
            x: rP.x + rR.x * (side * wallOffset),
            z: rP.z + rR.z * (side * wallOffset),
            halfW: 1.8,
            halfD: tunnelLen * 0.5,
            rotY: roadYaw,
            label: 'haisan_tunnel_wall',
          });
        }
      } else if (lm.role === 'side_branch') {
        // Optional Haisan / Al-Dawj Side Road Turnout Branch!
        const ri = Math.min(corridor.points.length - 1, Math.max(0, lm.roadIndex));
        const rP = corridor.points[ri];
        const rT = corridor.tangents[ri];
        const roadYaw = Math.atan2(rT.x, rT.z);
        const bg = new THREE.Group();
        bg.position.set(rP.x, rP.y + 0.04, rP.z);
        bg.rotation.y = roadYaw - 0.58;
        const brGeo = new THREE.PlaneGeometry(7.6, 52);
        brGeo.rotateX(-Math.PI / 2);
        brGeo.translate(-4, 0, 26);
        chunk.uniqueGeometries.push(brGeo);
        bg.add(new THREE.Mesh(brGeo, materials.asphalt));
        group.add(bg);
      } else if (lm.role === 'mountain_castle') {
        // AUTHENTIC YEMENI HIGHLAND STONE FORTRESS / PALACE (قصور وحصون رأس دلال وجبل قناصع والخرشبة!)
        const cg = new THREE.Group();
        const th = sampleTerrainHeight(lm.x, lm.z);
        const baseY = Math.max(lm.y + 2.5, th.y);
        cg.position.set(lm.x, baseY, lm.z);

        const cw = lm.width || 20;
        const cd = lm.depth || 16;
        const ch = lm.height || 24;
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(cw + 2.4, FOUNDATION_DEPTH_M + 8, cd + 2.4), materials.retaining);
        plinth.position.y = -(FOUNDATION_DEPTH_M + 8) * 0.5 + 1.0;
        const keep = new THREE.Mesh(sharedGeo.unitBox, lm.material === 'basalt' ? materials.facadeBasalt : materials.facadeStone);
        keep.scale.set(cw, ch * 0.72, cd);
        keep.position.y = ch * 0.36;

        // Upper tower (المنظر / المفرج) with white gypsum Yemeni decorative bands & corner turrets!
        const upperKeep = new THREE.Mesh(sharedGeo.unitBox, materials.facadePlaster);
        upperKeep.scale.set(cw * 0.56, ch * 0.32, cd * 0.58);
        upperKeep.position.y = ch * 0.84;

        const turretParts: THREE.BufferGeometry[] = [];
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const tur = new THREE.CylinderGeometry(2.1, 2.5, ch * 0.86, 10);
            tur.translate(sx * (cw * 0.48), ch * 0.43, sz * (cd * 0.48));
            turretParts.push(tur);
          }
        }
        // White gypsum crown band around top of fortress
        const frieze = new THREE.BoxGeometry(cw + 0.5, 0.85, cd + 0.5);
        frieze.translate(0, ch * 0.71, 0);
        turretParts.push(frieze);
        const mergedTurrets = safeMerge(turretParts)!;
        chunk.uniqueGeometries.push(mergedTurrets);
        cg.add(plinth, keep, upperKeep, new THREE.Mesh(mergedTurrets, materials.facadeStone));

        // Landmark label board facing the highway
        const cTex = makeArabicSignTexture([lm.nameAr], '#3e2718', '#f5d27a', '#ffffff', 640, 140);
        const cMat = new THREE.MeshStandardMaterial({
          map: cTex,
          emissive: new THREE.Color(0x9a6d32),
          emissiveMap: cTex,
          emissiveIntensity: 0.72,
          side: THREE.DoubleSide,
        });
        chunk.uniqueTextures.push(cTex);
        chunk.uniqueMaterials.push(cMat);
        const cSignGeo = new THREE.PlaneGeometry(11.5, 2.2);
        chunk.uniqueGeometries.push(cSignGeo);
        const cSign = new THREE.Mesh(cSignGeo, cMat);
        cSign.position.set(0, ch * 0.58, cd * 0.5 + 0.45);
        cg.add(cSign);

        group.add(cg);
        chunk.solidBoxes.push({ x: lm.x, z: lm.z, halfW: cw * 0.55, halfD: cd * 0.55, rotY: 0, label: lm.id });
      } else if (lm.role === 'souq_gate' || lm.role === 'route_sign' || lm.role === 'sign_landmark') {
        // Crisp Green Yemeni Highway Overhead Gantry / Landmark Building Signboard!
        const ri = Math.min(corridor.points.length - 1, Math.max(0, lm.roadIndex));
        const rP = corridor.points[ri];
        const rT = corridor.tangents[ri];
        const roadYaw = Math.atan2(rT.x, rT.z);

        const sg = new THREE.Group();
        if (lm.role === 'souq_gate') {
          sg.position.set(rP.x, rP.y, rP.z);
          sg.rotation.y = roadYaw;
          const pL = new THREE.CylinderGeometry(0.16, 0.20, 8.6, 8);
          pL.translate(-7.2, 3.3, 0);
          const pR = new THREE.CylinderGeometry(0.16, 0.20, 8.6, 8);
          pR.translate(7.2, 3.3, 0);
          const bar = new THREE.BoxGeometry(15.0, 0.30, 0.30);
          bar.translate(0, 7.2, 0);
          const mGantry = safeMerge([pL, pR, bar])!;
          chunk.uniqueGeometries.push(mGantry);
          sg.add(new THREE.Mesh(mGantry, poleMat));

          const gTex = makeArabicSignTexture([lm.nameAr], '#0b6339', '#ffffff', '#ffffff', 768, 160);
          const gMat = new THREE.MeshStandardMaterial({
            map: gTex,
            emissive: new THREE.Color(0x287a4e),
            emissiveMap: gTex,
            emissiveIntensity: 0.65,
            side: THREE.DoubleSide,
          });
          chunk.uniqueTextures.push(gTex);
          chunk.uniqueMaterials.push(gMat);
          const gGeo = new THREE.PlaneGeometry(10.6, 2.0);
          chunk.uniqueGeometries.push(gGeo);
          const gBoard = new THREE.Mesh(gGeo, gMat);
          gBoard.position.set(0, 6.5, 0);
          gBoard.rotation.y = Math.PI;
          sg.add(gBoard);
        } else {
          // Roadside landmark building or green direction sign (City Max, Kamran, Al-Muwassalat, Shaw't Al-Faras)
          sg.position.set(lm.x, lm.y, lm.z);
          sg.rotation.y = roadYaw;
          if (lm.role === 'sign_landmark') {
            const bPlinth = new THREE.Mesh(new THREE.BoxGeometry(lm.width + 1, FOUNDATION_DEPTH_M, lm.depth + 1), materials.retaining);
            bPlinth.position.y = -FOUNDATION_DEPTH_M * 0.5 + 0.1;
            const bMesh = new THREE.Mesh(sharedGeo.unitBox, lm.material === 'plaster' ? materials.facadePlaster : materials.facadeStone);
            bMesh.scale.set(lm.width, lm.height, lm.depth);
            bMesh.position.y = lm.height * 0.5;
            sg.add(bPlinth, bMesh);
            chunk.solidBoxes.push({ x: lm.x, z: lm.z, halfW: lm.width * 0.52, halfD: lm.depth * 0.52, rotY: roadYaw, label: lm.id });
          } else {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 6.2, 8), poleMat);
            post.position.y = 3.1;
            sg.add(post);
          }
          const sTex = makeArabicSignTexture([lm.nameAr], '#0b6339', '#ffe082', '#ffffff', 640, 148);
          const sMat = new THREE.MeshStandardMaterial({
            map: sTex,
            emissive: new THREE.Color(0x287a4e),
            emissiveMap: sTex,
            emissiveIntensity: 0.72,
            side: THREE.DoubleSide,
          });
          chunk.uniqueTextures.push(sTex);
          chunk.uniqueMaterials.push(sMat);
          const sGeo = new THREE.PlaneGeometry(8.2, 1.85);
          chunk.uniqueGeometries.push(sGeo);
          const sBoard = new THREE.Mesh(sGeo, sMat);
          sBoard.position.set(0, lm.role === 'sign_landmark' ? lm.height + 1.2 : 5.4, 0);
          sBoard.rotation.y = Math.PI;
          sg.add(sBoard);
        }
        group.add(sg);
      }
    }

    // 6. COLLECT ALL STREETLAMPS (URBAN/VILLAGE ONLY — DARK MOUNTAINS AT NIGHT!), PARASOLS, CHEVRONS & TREES!
    const lampList: { x: number; y: number; z: number; yaw: number; poolX: number; poolZ: number }[] = [];
    const parasolRedList: THREE.Vector3[] = [];
    const parasolBlueList: THREE.Vector3[] = [];
    const chevronList: { x: number; y: number; z: number; yaw: number }[] = [];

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

      // STRICT DARK MOUNTAIN NIGHT LIGHTING:
      // Streetlamps ONLY in city/market/village zones (Al-Thalathin, Al-Majd, Souq Al-Maydan, Tabea, Najd Al-Aqma', Al-Kharashbah).
      // ZERO streetlamps on mountain ascents & rural valleys (Ba'dan climb, Haisan, Dalal ridges) so player LEDs illuminate the dark!
      if (isUrban && lampAccum >= 34) {
        lampAccum = 0;
        const side = idx % 2 === 0 ? 1 : -1;
        const lat = side * (node.w * 0.5 + 1.55);
        const lx = p.x + r.x * lat;
        const lz = p.z + r.z * lat;
        if (Math.hypot(lx - mj.x, lz - mj.z) > 22) {
          const poolX = lx - r.x * side * 1.55;
          const poolZ = lz - r.z * side * 1.55;
          lampList.push({ x: lx, y: p.y, z: lz, yaw: yaw + (side === 1 ? 0 : Math.PI), poolX, poolZ });
          chunk.lampPositions.push(new THREE.Vector3(poolX, p.y + 6.9, poolZ));
        }
      }

      if (propAccum >= 22) {
        propAccum = 0;
        const hVal = hash2D(p.x, p.z);

        if (isUrban && hVal > 0.62) {
          const side = hVal > 0.8 ? 1 : -1;
          const lat = side * (node.w * 0.5 + 2.35);
          const px = p.x + r.x * lat;
          const pz = p.z + r.z * lat;
          if (Math.hypot(px - mj.x, pz - mj.z) > 28) {
            (hVal > 0.72 ? parasolRedList : parasolBlueList).push(new THREE.Vector3(px, p.y + 0.22, pz));
            // Solid collider for parasol pole/stand so cars cannot clip through market stalls!
            chunk.solidBoxes.push({ x: px, z: pz, halfW: 0.45, halfD: 0.45, rotY: 0, label: 'souq_parasol' });
          }
        }

        if (!isUrban && idx + 5 < corridor.points.length) {
          const futT = corridor.tangents[idx + 5];
          const cross = t.x * futT.z - t.z * futT.x;
          const dot = Math.max(-1, Math.min(1, t.x * futT.x + t.z * futT.z));
          if (Math.acos(dot) > 0.22) {
            const outerSide = cross > 0 ? -1 : 1;
            const lat = outerSide * (node.w * 0.5 + 2.2);
            chevronList.push({ x: p.x + r.x * lat, y: p.y + 0.2, z: p.z + r.z * lat, yaw: yaw + Math.PI });
          }
        }

        for (const treeSide of [-1, 1] as const) {
          if (isUrban && (idx + (treeSide === 1 ? 1 : 0)) % 2 !== 0) continue;
          const hT = hash2D(p.x + treeSide * 13.7, p.z - treeSide * 9.3);
          const treeLat = treeSide * (node.w * 0.5 + (isUrban ? 5.6 + hT * 4.5 : 10.5 + hT * 24));
          const tx = p.x + r.x * treeLat;
          const tz = p.z + r.z * treeLat;
          if (Math.hypot(tx - mj.x, tz - mj.z) < 34) continue;
          const th = sampleTerrainHeight(tx, tz);
          if (th.dist < node.w * 0.5 + 4.8) continue;

          chunk.treeAnchors.push({
            pos: new THREE.Vector3(tx, th.y, tz),
            variant: Math.floor(hT * 3),
            scale: 0.9 + hT * 0.55,
            rotY: hT * Math.PI * 2,
          });
        }
      }
    }

    const dummy = new THREE.Object3D();

    // Instanced Streetlamps (5 Draw Calls total including warm golden halos!)
    if (lampList.length > 0) {
      const poleIM = new THREE.InstancedMesh(sharedGeo.lampPole, poleMat, lampList.length);
      const armIM = new THREE.InstancedMesh(sharedGeo.lampArm, poleMat, lampList.length);
      const bulbIM = new THREE.InstancedMesh(sharedGeo.lampBulb, lampBulbMat, lampList.length);
      const haloIM = new THREE.InstancedMesh(sharedGeo.lampHalo, lampHaloMat, lampList.length);
      const poolIM = new THREE.InstancedMesh(sharedGeo.lampPool, lampPoolMat, lampList.length);
      haloIM.renderOrder = 5;

      lampList.forEach((l, i) => {
        const cosY = Math.cos(l.yaw);
        const sinY = Math.sin(l.yaw);

        dummy.position.set(l.x, l.y + 4.0, l.z);
        dummy.rotation.set(0, l.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleIM.setMatrixAt(i, dummy.matrix);

        dummy.position.set(l.x - 0.8 * cosY, l.y + 7.65, l.z + 0.8 * sinY);
        dummy.updateMatrix();
        armIM.setMatrixAt(i, dummy.matrix);

        const bx = l.x - 1.55 * cosY;
        const bz = l.z + 1.55 * sinY;
        dummy.position.set(bx, l.y + 7.56, bz);
        dummy.updateMatrix();
        bulbIM.setMatrixAt(i, dummy.matrix);

        dummy.position.set(bx, l.y + 7.48, bz);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        haloIM.setMatrixAt(i, dummy.matrix);

        dummy.position.set(l.poolX, l.y + 0.06, l.poolZ);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        poolIM.setMatrixAt(i, dummy.matrix);
      });
      poleIM.instanceMatrix.needsUpdate = true;
      armIM.instanceMatrix.needsUpdate = true;
      bulbIM.instanceMatrix.needsUpdate = true;
      haloIM.instanceMatrix.needsUpdate = true;
      poolIM.instanceMatrix.needsUpdate = true;
      poleIM.computeBoundingSphere();
      armIM.computeBoundingSphere();
      bulbIM.computeBoundingSphere();
      haloIM.computeBoundingSphere();
      poolIM.computeBoundingSphere();
      group.add(poleIM, armIM, bulbIM, haloIM, poolIM);
    }

    // Instanced Souq Parasols (up to 3 Draw Calls total!)
    const allParasols = [...parasolRedList, ...parasolBlueList];
    if (allParasols.length > 0) {
      const pPoleIM = new THREE.InstancedMesh(sharedGeo.parasolPole, poleMat, allParasols.length);
      allParasols.forEach((pv, i) => {
        dummy.position.set(pv.x, pv.y + 1.38, pv.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pPoleIM.setMatrixAt(i, dummy.matrix);
      });
      pPoleIM.instanceMatrix.needsUpdate = true;
      pPoleIM.computeBoundingSphere();
      group.add(pPoleIM);

      const addCanopies = (list: THREE.Vector3[], mat: THREE.Material) => {
        if (list.length === 0) return;
        const im = new THREE.InstancedMesh(sharedGeo.parasolTop, mat, list.length);
        list.forEach((pv, i) => {
          dummy.position.set(pv.x, pv.y + 2.72, pv.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix);
        });
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingSphere();
        group.add(im);
      };
      addCanopies(parasolRedList, parasolRedMat);
      addCanopies(parasolBlueList, parasolBlueMat);
    }

    // Instanced Curve Chevrons (2 Draw Calls total!)
    if (chevronList.length > 0) {
      const cPostIM = new THREE.InstancedMesh(sharedGeo.chevronPost, poleMat, chevronList.length);
      const cPlateIM = new THREE.InstancedMesh(sharedGeo.chevronPlate, chevronMat, chevronList.length);
      chevronList.forEach((c, i) => {
        dummy.position.set(c.x, c.y + 0.92, c.z);
        dummy.rotation.set(0, c.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        cPostIM.setMatrixAt(i, dummy.matrix);

        dummy.position.set(c.x + Math.sin(c.yaw) * 0.06, c.y + 1.55, c.z + Math.cos(c.yaw) * 0.06);
        dummy.updateMatrix();
        cPlateIM.setMatrixAt(i, dummy.matrix);
      });
      cPostIM.instanceMatrix.needsUpdate = true;
      cPlateIM.instanceMatrix.needsUpdate = true;
      cPostIM.computeBoundingSphere();
      cPlateIM.computeBoundingSphere();
      group.add(cPostIM, cPlateIM);
    }

    if (treesLoaded) {
      populateInstancedGlbTrees(chunk);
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
    _camera: THREE.Camera,
    dt: number,
    lampLightEnergy: number
  ) => {
    // Animate Haisan waterfall cascade & mountain wadi stream continuously!
    waterfallTex.offset.y = (waterfallTex.offset.y + dt * 0.95) % 1.0;

    // Immediate frame-1 response when toggling Day / Sunset / Night / Rain!
    lampPoolMat.opacity = lampLightEnergy >= 22 ? 0.24 : lampLightEnergy >= 14 ? 0.18 : lampLightEnergy > 6 ? 0.10 : 0.0;
    lampHaloMat.uniforms.uOpacity.value =
      lampLightEnergy >= 22 ? 0.92 : lampLightEnergy >= 14 ? 0.72 : lampLightEnergy > 6 ? 0.36 : 0.0;

    streamAccum += dt;
    if (streamAccum < 0.2) return;
    streamAccum = 0;

    const currentCid = Math.max(0, Math.min(CHUNK_COUNT - 1, Math.floor(playerS / CHUNK_LEN)));
    const localS = playerS - currentCid * CHUNK_LEN;
    const wanted = new Set<number>([currentCid]);
    if (currentCid > 0 && localS < 260) wanted.add(currentCid - 1);
    if (currentCid < CHUNK_COUNT - 1 && CHUNK_LEN - localS < 380) wanted.add(currentCid + 1);

    for (const cid of wanted) {
      requestChunk(cid);
    }

    for (const cid of [...loadedChunks.keys()]) {
      if (!wanted.has(cid)) {
        disposeChunk(cid);
      }
    }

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
  };

  const getNearbySolidBoxes = (x: number, z: number, radius = 26): SolidBoxCollider[] => {
    const out: SolidBoxCollider[] = [];
    const r2 = radius * radius;
    for (const chunk of loadedChunks.values()) {
      for (const box of chunk.solidBoxes) {
        const dx = box.x - x;
        const dz = box.z - z;
        const pad = Math.max(box.halfW, box.halfD);
        if (dx * dx + dz * dz <= (radius + pad) * (radius + pad) && dx * dx + dz * dz <= r2 + pad * pad + 2 * radius * pad) {
          out.push(box);
        }
      }
    }
    return out;
  };

  const getNearbyLampCount = (x: number, z: number, radius = 90): number => {
    let count = 0;
    const r2 = radius * radius;
    for (const chunk of loadedChunks.values()) {
      for (const lp of chunk.lampPositions) {
        const dx = lp.x - x;
        const dz = lp.z - z;
        if (dx * dx + dz * dz <= r2) count++;
      }
    }
    return count;
  };

  return {
    root,
    materials,
    asphaltMat: materials.asphalt,
    facadeMaterials: materials.facadeMaterials,
    lampBulbMat,
    applyQuality,
    updateStreaming,
    getNearbySolidBoxes,
    getNearbyLampCount,
    sampleGroundHeight,
    getStreamingStats: () => ({
      activeChunks: [...loadedChunks.keys()].sort((a, b) => a - b),
      loadedCount: loadedChunks.size,
      disposedCount,
      totalFetched,
      treesLoaded,
      palmTreeCount: 0,
      floatingBuildingCount: 0,
      totalChunks: CHUNK_COUNT,
    }),
  };
}
