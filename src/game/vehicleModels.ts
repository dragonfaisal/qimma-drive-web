import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ALL_VEHICLE_KINDS,
  CATEGORY_LABELS_AR,
  getCatalogByCategory,
  VEHICLE_CATALOG,
  VEHICLE_MAP,
  VehicleCatalogEntry,
  VehicleCategory,
  VehicleKind,
} from './vehicleCatalog';
import { buildProceduralVehicleData, getYemeniPlateAtlasTexture, WheelMount } from './vehicleBuilder';

export { ALL_VEHICLE_KINDS, CATEGORY_LABELS_AR, getCatalogByCategory, VEHICLE_CATALOG, VEHICLE_MAP };
export type { VehicleCatalogEntry, VehicleCategory, VehicleKind };

export interface BuiltVehicle {
  kind: VehicleKind;
  spec: VehicleCatalogEntry;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  modelSlot: THREE.Group;
  wheels: THREE.Object3D[];
  frontPivots: THREE.Object3D[];
  instancedWheels?: {
    mesh: THREE.InstancedMesh;
    mounts: WheelMount[];
  };
  headlightMat: THREE.MeshStandardMaterial;
  brakeLightMat: THREE.MeshStandardMaterial;
  spotLight?: THREE.SpotLight;
  spotLightL?: THREE.SpotLight;
  beamGroup?: THREE.Group;
  volumetricGroup?: THREE.Group;
  volumetricMat?: THREE.ShaderMaterial;
  lensFlareMat?: THREE.SpriteMaterial;
  headlightPoolMat?: THREE.MeshBasicMaterial;
  taillightPoolMat?: THREE.MeshBasicMaterial;
  headlightColorHex?: number;
  strobeLight?: THREE.PointLight;
  glbLoaded: boolean;
  isRealGlb?: boolean;
  isSketchfabGlb?: boolean;
  realGlbFile?: string;
  isCustomGlb?: boolean;
  rideHeightOffsetM?: number;
  brokenHeadlightSide: -1 | 0 | 1;
  totalVertices: number;
  partCount: number;
  onModelMounted?: () => void;
  setWheelTransform: (spinRad: number, steerRad: number) => void;
  applyVisualDamage: (frontDmg: number, rearDmg: number, sideDmg: number, brokenSide: -1 | 0 | 1) => void;
}

export interface VehicleAuditResult {
  kind: VehicleKind;
  nameAr: string;
  category: VehicleCategory;
  era: string;
  archetype: string;
  loaded: boolean;
  width: number;
  height: number;
  length: number;
  minY: number;
  skinnedMeshCount: number;
  meshCount: number;
  invalidMaterialCount: number;
  pureBlackBodyMeshCount: number;
  wheelCount: number;
  frontSteerCount: number;
  totalVertices: number;
  partCount: number;
  geometrySignature: string;
  passed: boolean;
  reasons: string[];
}

// ============================================================================
// SHARED PHYSICAL MATERIALS & CUSTOM GLB OVERRIDE SUPPORT
// ============================================================================
let sharedShadowTex: THREE.Texture | null = null;
const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const customGlbManifestSet = new Set<string>();
const customGlbTemplateCache = new Map<VehicleKind, Promise<THREE.Group | null>>();
const realGlbRawCache = new Map<string, Promise<THREE.Group | null>>();
let manifestLoadedPromise: Promise<void> | null = null;

// ============================================================================
// REAL 3D VEHICLE GLB MAPPING (13 Headless-Blender Sketchfab Models + CC0 Base)
// ============================================================================
export const SKETCHFAB_VEHICLES: VehicleKind[] = [
  'hilux_new',       // 2026 Toyota Hilux
  'shas_double',     // Mitsubishi L200 Double Cab
  'vitara_old',      // 2020 Toyota RAV4 TRD
  'santafe_new',     // Toyota Fortuner 2021
  'lc_80_old',       // 2020 Mercedes-Benz G-Class AMG G63
  'dump_truck',      // 2009 Mercedes-Benz Zetros 1833 4x4
  'corolla_new',     // Toyota Corolla 2020
  'corolla_2008',    // Toyota Corolla E170 2017
  'camry_old',       // 2022 Toyota Camry XV70 Hybrid
  'sunny_old',       // Toyota Camry V80
  'elantra_new',     // Hyundai Elantra N (2026)
  'echo_yaris',      // Hyundai i10 Aura
  'accent_old',      // Mercedes-Benz Maybach 2022
];

export const FLAGSHIP_REAL_VEHICLES: VehicleKind[] = [
  'hilux_new',
  'shas_double',
  'santafe_new',
  'vitara_old',
  'lc_80_old',
  'corolla_new',
  'camry_old',
  'elantra_new',
  'dump_truck',
  'accent_old',
];

interface RealGlbSpec {
  path: string;     // Relative to ./models/
  lodPath?: string; // Lightweight Traffic LOD (<= 18K tris)
  yaw: number;
  isSketchfab?: boolean;
}

const REAL_GLB_CONFIG: Partial<Record<VehicleKind, RealGlbSpec>> = {
  // === 13 PROCESSED SKETCHFAB REAL MODELS (Headless Blender 4.0 + Meshopt/WebP, forward = -Z -> yaw 0) ===
  hilux_new:    { path: 'sketchfab/hilux_2026.glb',    lodPath: 'sketchfab/hilux_2026_lod.glb',    yaw: 0, isSketchfab: true },
  shas_double:  { path: 'sketchfab/l200_pickup.glb',   lodPath: 'sketchfab/l200_pickup_lod.glb',   yaw: 0, isSketchfab: true },
  hilux_2010:   { path: 'sketchfab/l200_pickup.glb',   lodPath: 'sketchfab/l200_pickup_lod.glb',   yaw: 0, isSketchfab: true },
  hilux_old:    { path: 'sketchfab/l200_pickup.glb',   lodPath: 'sketchfab/l200_pickup_lod.glb',   yaw: 0, isSketchfab: true },
  vitara_old:   { path: 'sketchfab/rav4_trd.glb',      lodPath: 'sketchfab/rav4_trd_lod.glb',      yaw: 0, isSketchfab: true },
  santafe_new:  { path: 'sketchfab/fortuner_2021.glb', lodPath: 'sketchfab/fortuner_2021_lod.glb', yaw: 0, isSketchfab: true },
  police_traffic: { path: 'sketchfab/fortuner_2021.glb', lodPath: 'sketchfab/fortuner_2021_lod.glb', yaw: 0, isSketchfab: true },
  lc_80_old:    { path: 'sketchfab/g63_amg.glb',       lodPath: 'sketchfab/g63_amg_lod.glb',       yaw: 0, isSketchfab: true },
  lc70_short:   { path: 'sketchfab/g63_amg.glb',       lodPath: 'sketchfab/g63_amg_lod.glb',       yaw: 0, isSketchfab: true },
  dump_truck:   { path: 'sketchfab/zetros_4x4.glb',    lodPath: 'sketchfab/zetros_4x4_lod.glb',    yaw: Math.PI, isSketchfab: true },
  dyna_cargo:   { path: 'sketchfab/zetros_4x4.glb',    lodPath: 'sketchfab/zetros_4x4_lod.glb',    yaw: Math.PI, isSketchfab: true },
  corolla_new:  { path: 'sketchfab/corolla_2020.glb',  lodPath: 'sketchfab/corolla_2020_lod.glb',  yaw: 0, isSketchfab: true },
  corolla_2008: { path: 'sketchfab/corolla_2017.glb',  lodPath: 'sketchfab/corolla_2017_lod.glb',  yaw: 0, isSketchfab: true },
  corolla_95_taxi: { path: 'sketchfab/corolla_2017.glb', lodPath: 'sketchfab/corolla_2017_lod.glb', yaw: 0, isSketchfab: true },
  camry_old:    { path: 'sketchfab/camry_xv70.glb',    lodPath: 'sketchfab/camry_xv70_lod.glb',    yaw: 0, isSketchfab: true },
  sunny_old:    { path: 'sketchfab/camry_v80.glb',     lodPath: 'sketchfab/camry_v80_lod.glb',     yaw: 0, isSketchfab: true },
  elantra_new:  { path: 'sketchfab/elantra_2026.glb',  lodPath: 'sketchfab/elantra_2026_lod.glb',  yaw: Math.PI, isSketchfab: true },
  echo_yaris:   { path: 'sketchfab/i10_aura.glb',      lodPath: 'sketchfab/i10_aura_lod.glb',      yaw: 0, isSketchfab: true },
  accent_old:   { path: 'sketchfab/maybach_2022.glb',  lodPath: 'sketchfab/maybach_2022_lod.glb',  yaw: Math.PI, isSketchfab: true },

  // === YEMENI SPECIALTY CC0 MODELS (Shas 79, LC300, HiAce Farza, Dabab, Water Tanker) ===
  shas_new:           { path: 'real_vehicles/shas.glb',         yaw: Math.PI },
  shas_2000:          { path: 'real_vehicles/shas.glb',         yaw: Math.PI },
  shas_old:           { path: 'real_vehicles/shas.glb',         yaw: Math.PI },
  lc_300_new:         { path: 'real_vehicles/landcruiser.glb',  yaw: Math.PI },
  hiace_2012:         { path: 'real_vehicles/hiace.glb',        yaw: Math.PI },
  hiace_old:          { path: 'real_vehicles/hiace.glb',        yaw: Math.PI },
  voxy_bus:           { path: 'real_vehicles/hiace.glb',        yaw: Math.PI },
  h1_starex:          { path: 'real_vehicles/hiace.glb',        yaw: Math.PI },
  dabab_suzuki:       { path: 'real_vehicles/dabab.glb',        yaw: Math.PI },
  dabab_damas:        { path: 'real_vehicles/dabab.glb',        yaw: Math.PI },
  dabab_changan:      { path: 'real_vehicles/dabab.glb',        yaw: Math.PI },
  water_tanker_big:   { path: 'real_vehicles/water_tanker.glb', yaw: Math.PI },
  water_tanker_small: { path: 'real_vehicles/water_tanker.glb', yaw: Math.PI },
};

// Shared reusable PBR materials (low shader compilation & GPU state churn!)
let sharedGlassMat: THREE.MeshPhysicalMaterial | null = null;
let sharedChromeMat: THREE.MeshPhysicalMaterial | null = null;
let sharedInteriorMat: THREE.MeshStandardMaterial | null = null;
let sharedWheelMat: THREE.MeshStandardMaterial | null = null;
let sharedPlateMat: THREE.MeshStandardMaterial | null = null;
let sharedTrafficTrimMat: THREE.MeshStandardMaterial | null = null;

function getSharedGlassMat(): THREE.MeshPhysicalMaterial {
  if (!sharedGlassMat) {
    sharedGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x162535,
      transparent: true,
      opacity: 0.56,
      roughness: 0.08,
      metalness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 2.2,
      depthWrite: false,
    });
  }
  return sharedGlassMat;
}

function getSharedChromeMat(): THREE.MeshPhysicalMaterial {
  if (!sharedChromeMat) {
    sharedChromeMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      metalness: 0.88,
      roughness: 0.18,
      clearcoat: 0.6,
      clearcoatRoughness: 0.12,
      envMapIntensity: 2.0,
    });
  }
  return sharedChromeMat;
}

function getSharedInteriorMat(): THREE.MeshStandardMaterial {
  if (!sharedInteriorMat) {
    sharedInteriorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.08,
      envMapIntensity: 0.45,
    });
  }
  return sharedInteriorMat;
}

function getSharedTrafficTrimMat(): THREE.MeshStandardMaterial {
  if (!sharedTrafficTrimMat) {
    sharedTrafficTrimMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.48,
      envMapIntensity: 1.2,
    });
  }
  return sharedTrafficTrimMat;
}

function getSharedWheelMat(): THREE.MeshStandardMaterial {
  if (!sharedWheelMat) {
    sharedWheelMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.48,
      metalness: 0.42,
      envMapIntensity: 1.35,
    });
  }
  return sharedWheelMat;
}

function getSharedPlateMat(): THREE.MeshStandardMaterial {
  if (!sharedPlateMat) {
    sharedPlateMat = new THREE.MeshStandardMaterial({
      map: getYemeniPlateAtlasTexture(),
      roughness: 0.35,
      metalness: 0.12,
      envMapIntensity: 0.8,
    });
  }
  return sharedPlateMat;
}

// Cache Clearcoat MeshPhysicalMaterial per (metalness, roughness) bucket so GPU shares programs!
const bodyMatCache = new Map<string, THREE.MeshPhysicalMaterial>();
function getClearcoatBodyMat(metalness: number, roughness: number): THREE.MeshPhysicalMaterial {
  const m = Math.max(0.45, Math.min(0.65, metalness));
  const r = Math.max(0.25, Math.min(0.35, roughness));
  const key = `${m.toFixed(2)}_${r.toFixed(2)}`;
  let mat = bodyMatCache.get(key);
  if (!mat) {
    mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      clearcoat: 1.0,
      clearcoatRoughness: 0.14,
      metalness: m,
      roughness: r,
      envMapIntensity: 1.75,
    });
    bodyMatCache.set(key, mat);
  }
  return mat;
}

export function setVehicleContactShadowTexture(tex: THREE.Texture): void {
  sharedShadowTex = tex;
}

export function getLoadedVehicleModels(): VehicleKind[] {
  return [...ALL_VEHICLE_KINDS];
}

/**
 * Loads optional custom GLB override list from public/models/custom_vehicles/manifest.json.
 * Default manifest is `[]` so ZERO 404 console errors occur while keeping instant custom GLB drop-in ready!
 */
export function initCustomVehiclesManifest(): Promise<void> {
  if (manifestLoadedPromise) return manifestLoadedPromise;
  manifestLoadedPromise = fetch('./models/custom_vehicles/manifest.json')
    .then((r) => (r.ok ? r.json() : []))
    .then((arr: unknown) => {
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (typeof item === 'string') customGlbManifestSet.add(item);
        }
      }
    })
    .catch(() => {
      // Optional manifest — silently fallback to high-detail procedural fleet
    });
  return manifestLoadedPromise;
}

function loadCustomGlbTemplate(kind: VehicleKind): Promise<THREE.Group | null> {
  if (!customGlbManifestSet.has(kind)) return Promise.resolve(null);
  const existing = customGlbTemplateCache.get(kind);
  if (existing) return existing;

  const spec = VEHICLE_MAP[kind];
  const url = `./models/custom_vehicles/${kind}.glb`;
  const p = gltfLoader
    .loadAsync(url)
    .then((gltf) => {
      const raw = gltf.scene;
      // Reject any SkinnedMesh custom GLB automatically for safety
      let hasSkin = false;
      raw.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh) hasSkin = true;
      });
      if (hasSkin) return null;

      const container = new THREE.Group();
      raw.rotation.y = Math.PI;
      raw.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(raw);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const curLen = Math.max(0.1, size.z, size.x);
      const scale = spec.length / curLen;
      raw.scale.setScalar(scale);
      raw.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
      raw.updateMatrixWorld(true);
      container.add(raw);
      return container;
    })
    .catch(() => null);

  customGlbTemplateCache.set(kind, p);
  return p;
}

function loadRealGlbRaw(relPath: string): Promise<THREE.Group | null> {
  const existing = realGlbRawCache.get(relPath);
  if (existing) return existing;
  const p = gltfLoader
    .loadAsync(`./models/${relPath}`)
    .then((gltf) => {
      const raw = gltf.scene;
      let hasSkin = false;
      raw.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh) hasSkin = true;
        if ((o as THREE.Mesh).isMesh) {
          const mesh = o as THREE.Mesh;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (m instanceof THREE.MeshStandardMaterial) {
              const mn = (m.name || '').toLowerCase();
              m.envMapIntensity = mn.startsWith('glass') ? 2.1 : 1.35;
              if (mn.startsWith('body_paint')) {
                // Anti-glare hood roughness >= 0.48 prevents night LED blowout under AgX!
                m.roughness = Math.max(0.48, Math.min(0.75, m.roughness));
              } else if (!mn.startsWith('glass') && !mn.startsWith('rim_mat')) {
                m.roughness = Math.min(0.88, Math.max(0.28, m.roughness));
              }
              m.needsUpdate = true;
            }
          }
        }
      });
      if (hasSkin) return null;
      return raw;
    })
    .catch(() => null);
  realGlbRawCache.set(relPath, p);
  return p;
}

function buildFittedRealGlb(
  rawTemplate: THREE.Group,
  spec: VehicleCatalogEntry,
  yaw: number,
  isSketchfab = false
): THREE.Group {
  const clone = rawTemplate.clone(true);
  clone.rotation.set(0, yaw, 0);
  clone.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(clone);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const container = new THREE.Group();
  container.name = `RealGlbFitted_${spec.id}`;

  if (isSketchfab) {
    // Sketchfab models are already scaled to real-world meters in Blender!
    // Use PURE UNIFORM scale so spinning Wheel_FL/FR/RL/RR remain 100% circular!
    const uni = THREE.MathUtils.clamp(spec.length / Math.max(0.2, size.z), 0.72, 1.28);
    clone.scale.setScalar(uni);
    clone.position.set(-center.x * uni, -box.min.y * uni, -center.z * uni);
  } else {
    const sx = spec.width / Math.max(0.1, size.x);
    const sy = spec.height / Math.max(0.1, size.y);
    const sz = spec.length / Math.max(0.1, size.z);
    const uniScale = Math.min(sz, Math.min(sx * 1.16, sy * 1.24));
    const fx = THREE.MathUtils.lerp(uniScale, sx, 0.55);
    const fy = THREE.MathUtils.lerp(uniScale, sy, 0.55);
    const fz = THREE.MathUtils.lerp(uniScale, sz, 0.85);
    clone.scale.set(fx, fy, fz);
    clone.position.set(-center.x * fx, -box.min.y * fy, -center.z * fz);
  }
  clone.updateMatrixWorld(true);
  container.add(clone);
  return container;
}

export function getRealGlbFileForKind(kind: VehicleKind): string | null {
  return REAL_GLB_CONFIG[kind]?.path ?? null;
}

export function preloadAllRealVehicles(): Promise<void> {
  const uniquePaths = Array.from(new Set(Object.values(REAL_GLB_CONFIG).map((c) => c!.path)));
  return Promise.all(uniquePaths.map((f) => loadRealGlbRaw(f))).then(() => undefined);
}

export function preloadSketchfabVehicles(): Promise<void> {
  const uniquePaths = Array.from(
    new Set(
      SKETCHFAB_VEHICLES.map((k) => REAL_GLB_CONFIG[k]?.path).filter((p): p is string => Boolean(p))
    )
  );
  return Promise.all(uniquePaths.map((f) => loadRealGlbRaw(f))).then(() => undefined);
}

export function preloadCoreVehicle(): Promise<void> {
  buildProceduralVehicleData(VEHICLE_MAP.shas_new);
  return Promise.all([
    initCustomVehiclesManifest(),
    loadRealGlbRaw('real_vehicles/shas.glb'),
    loadRealGlbRaw('sketchfab/hilux_2026.glb'),
  ]).then(() => undefined);
}

export function preloadTrafficVehicles(): Promise<void> {
  const trafficPaths = Array.from(
    new Set(Object.values(REAL_GLB_CONFIG).map((c) => c!.lodPath || c!.path))
  );
  return Promise.all(trafficPaths.map((f) => loadRealGlbRaw(f))).then(() => undefined);
}

const _instDummy = new THREE.Object3D();

/**
 * Instantiates any of the 34 authentic Yemeni vehicles with:
 * - Sculpted beveled automotive clearcoat body (MeshPhysicalMaterial)
 * - Chrome grilles/bumpers/trim + dark transparent physical glass + visible cabin interior
 * - Split rear taillights (red brake + amber indicator + white reverse)
 * - High-detail 3D 5-spoke spinning & steering wheels
 * - Yemeni license plates (إب — خصوصي / أجرة / نقل)
 * - Automatic drop-in custom GLB override if present in public/models/custom_vehicles/
 */
export function createVehicleInstance(
  kind: VehicleKind,
  paintHex: number | null,
  isPlayer: boolean,
  isTrafficLite = false
): BuiltVehicle {
  const spec = VEHICLE_MAP[kind] ?? VEHICLE_MAP.shas_new;
  const finalPaint = paintHex ?? spec.defaultPaint;

  const root = new THREE.Group();
  root.name = `Vehicle_${spec.id}${isPlayer ? '_Player' : ''}`;

  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'BodySuspensionGroup';
  root.add(bodyGroup);

  const modelSlot = new THREE.Group();
  modelSlot.name = 'VehicleModelSlot';
  bodyGroup.add(modelSlot);

  const wheels: THREE.Object3D[] = [];
  const frontPivots: THREE.Object3D[] = [];

  // Grounded contact shadow plane (skip per-car shadow for trafficLite since TrafficPool batches shadows in 1 InstancedMesh!)
  if (sharedShadowTex && !isTrafficLite) {
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(spec.width * 1.24, spec.length * 1.12),
      new THREE.MeshBasicMaterial({
        map: sharedShadowTex,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.03;
    root.add(shadowPlane);
  }

  // Per-vehicle headlights & split rear brake materials (vertex-colored so amber/white/red & taxi/lightbar shine authentically!)
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    emissive: 0xffffff,
    emissiveIntensity: isPlayer ? 1.85 : 1.05,
    roughness: 0.14,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    emissive: 0xff3b24,
    emissiveIntensity: 0.42,
    roughness: 0.2,
  });

  // Build sculpted high-detail procedural geometry (cached per kind+paint!)
  const data = buildProceduralVehicleData(spec, finalPaint);

  // 1. Clearcoat Automotive Body Mesh (1 DC)
  const bodyMesh = new THREE.Mesh(data.bodyGeo, getClearcoatBodyMat(spec.metalness, spec.roughness));
  bodyMesh.name = `${spec.id}_ClearcoatBody`;
  modelSlot.add(bodyMesh);

  // 2. Chrome & Interior
  if (isTrafficLite) {
    // Merge Chrome + Interior into 1 single draw call for traffic pool (keeps live DCs strictly <= 150!)
    const mergedTrim = mergeGeometries([data.chromeGeo, data.interiorGeo], false);
    if (mergedTrim) {
      const trimMesh = new THREE.Mesh(mergedTrim, getSharedTrafficTrimMat());
      trimMesh.name = `${spec.id}_TrimAndInterior`;
      modelSlot.add(trimMesh);
    }
  } else {
    const chromeMesh = new THREE.Mesh(data.chromeGeo, getSharedChromeMat());
    chromeMesh.name = `${spec.id}_ChromeTrim`;
    modelSlot.add(chromeMesh);

    const interiorMesh = new THREE.Mesh(data.interiorGeo, getSharedInteriorMat());
    interiorMesh.name = `${spec.id}_CabinInterior`;
    modelSlot.add(interiorMesh);

    const plateMesh = new THREE.Mesh(data.plateGeo, getSharedPlateMat());
    plateMesh.name = `${spec.id}_YemeniPlates`;
    modelSlot.add(plateMesh);
  }

  // 3. Dark Semi-Transparent Physical Glass (1 DC)
  const glassMesh = new THREE.Mesh(data.glassGeo, getSharedGlassMat());
  glassMesh.name = `${spec.id}_PhysicalGlass`;
  modelSlot.add(glassMesh);

  // 4. Headlights + Roof Lamps / Taxi Sign / Emergency Lightbar (1 DC)
  const headMesh = new THREE.Mesh(data.headlightGeo, headlightMat);
  headMesh.name = `${spec.id}_Headlights`;
  modelSlot.add(headMesh);

  // 5. Split Rear Taillights: Red Brake + Amber Indicator + White Reverse (1 DC)
  const brakeMesh = new THREE.Mesh(data.brakeGeo, brakeLightMat);
  brakeMesh.name = `${spec.id}_SplitTaillights`;
  modelSlot.add(brakeMesh);

  // 6. High-Detail 3D 5-Spoke Grooved Wheels
  let instancedWheels: { mesh: THREE.InstancedMesh; mounts: WheelMount[] } | undefined;

  if (isTrafficLite) {
    // Traffic Pool: ALL 4 or 6 wheels in ONE single InstancedMesh draw call (saves 3-5 DCs per car!)
    const iMesh = new THREE.InstancedMesh(data.wheelGeo, getSharedWheelMat(), data.wheelMounts.length);
    iMesh.name = `${spec.id}_InstancedWheels`;
    iMesh.frustumCulled = false;
    data.wheelMounts.forEach((m, idx) => {
      _instDummy.position.set(m.x, m.y, m.z);
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.scale.set(1, 1, 1);
      _instDummy.updateMatrix();
      iMesh.setMatrixAt(idx, _instDummy.matrix);
    });
    iMesh.instanceMatrix.needsUpdate = true;
    modelSlot.add(iMesh);
    instancedWheels = { mesh: iMesh, mounts: data.wheelMounts };
  } else {
    // Player & Showcase: Independent SteerPivot -> SpinPivot per wheel (visibly steers & spins!)
    data.wheelMounts.forEach((m, idx) => {
      const steerPivot = new THREE.Group();
      steerPivot.name = `SteerPivot_${idx}`;
      steerPivot.position.set(m.x, m.y, m.z);

      const spinPivot = new THREE.Group();
      spinPivot.name = `SpinPivot_${idx}`;
      steerPivot.add(spinPivot);

      const wMesh = new THREE.Mesh(data.wheelGeo, getSharedWheelMat());
      wMesh.name = `Wheel_${idx}`;
      spinPivot.add(wMesh);

      if (isPlayer) {
        root.add(steerPivot);
      } else {
        modelSlot.add(steerPivot);
      }
      wheels.push(spinPivot);
      if (m.isFront) frontPivots.push(steerPivot);
    });
  }

  // =========================================================================
  // CINEMATIC AUTOMOTIVE LED / HALOGEN PROJECTOR HEADLIGHTS (v8.6.1):
  // - Dual SpotLight.map Light-Cookies with luminous ECE Cut-Off Line!
  // - Fresnel-feathered GLSL ShaderMaterial dual-layer Volumetric Air Beams
  //   (1 merged draw call, ZERO hard geometric cone edges!)
  // - Anamorphic LED Lens Flares at both hood corners + luminous near-field
  //   dual-lobe asphalt wash + rear red taillight asphalt pool!
  // =========================================================================
  let spotLight: THREE.SpotLight | undefined;
  let spotLightL: THREE.SpotLight | undefined;
  let beamGroup: THREE.Group | undefined;
  let volumetricGroup: THREE.Group | undefined;
  let volumetricMat: THREE.ShaderMaterial | undefined;
  let lensFlareMat: THREE.SpriteMaterial | undefined;
  let headlightPoolMat: THREE.MeshBasicMaterial | undefined;
  let taillightPoolMat: THREE.MeshBasicMaterial | undefined;
  let strobeLight: THREE.PointLight | undefined;
  const halfL = spec.length * 0.5;
  const halfW = spec.width * 0.5;
  const headlightColorHex = spec.era === 'قديم' ? 0xffe6b0 : 0xeaf4ff;
  headlightMat.emissive.setHex(headlightColorHex);

  if (isPlayer) {
    const hlY = Math.max(0.78, spec.groundClearance + (spec.height - spec.groundClearance) * 0.38);
    const hlX = Math.max(0.48, halfW - 0.22);

    const cookieTex = getHeadlightCookieTexture();

    // 1. Twin Automotive Projector SpotLights (+0.40m ahead of front bumper -> ZERO hood burnout!)
    spotLight = new THREE.SpotLight(headlightColorHex, 16, 115, 0.58, 0.44, 0.82);
    spotLight.map = cookieTex;
    spotLight.position.set(hlX, hlY + 0.04, -halfL - 0.40);
    const targetR = new THREE.Object3D();
    targetR.position.set(hlX * 0.38, -0.35, -halfL - 36);
    bodyGroup.add(targetR);
    spotLight.target = targetR;
    bodyGroup.add(spotLight);

    spotLightL = new THREE.SpotLight(headlightColorHex, 16, 115, 0.58, 0.44, 0.82);
    spotLightL.map = cookieTex;
    spotLightL.position.set(-hlX, hlY + 0.04, -halfL - 0.40);
    const targetL = new THREE.Object3D();
    targetL.position.set(-hlX * 0.38, -0.35, -halfL - 36);
    bodyGroup.add(targetL);
    spotLightL.target = targetL;
    bodyGroup.add(spotLightL);

    // 2. Fresnel-Feathered GLSL Dual-Layer Volumetric Air Beams (Merged into 1 Draw Call!)
    //    Twin distinct beams fading softly at the lens via smoothstep(0.0, 0.08, distT)!
    volumetricGroup = new THREE.Group();
    volumetricGroup.name = 'HeadlightVolumetricAndFlares';

    volumetricMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(headlightColorHex) },
        uOpacity: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          // vUv.y: 1.0 at headlight lens -> 0.0 at far end of beam
          float distT = 1.0 - vUv.y;
          float along = smoothstep(0.0, 0.08, distT) * pow(clamp(1.0 - distT, 0.0, 1.0), 1.65);
          // True Fresnel soft edge feathering: zero hard geometric triangle border!
          float facing = abs(dot(normalize(vNormalView), normalize(vViewDir)));
          float edgeSoft = pow(clamp(facing, 0.0, 1.0), 1.65);
          float hotOrigin = pow(clamp(1.0 - distT, 0.0, 1.0), 4.2) * 0.85 * smoothstep(0.0, 0.025, distT);
          float alpha = uOpacity * edgeSoft * (along * 0.72 + hotOrigin);
          if (alpha < 0.002) discard;
          vec3 col = mix(uColor, vec3(1.0, 1.0, 1.0), clamp(hotOrigin * 0.85, 0.0, 0.75));
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    const shaftParts: THREE.BufferGeometry[] = [];
    for (const sx of [-hlX, hlX]) {
      const toeX = sx > 0 ? -0.045 : 0.045;
      // Inner luminous focused twin LED ray
      const inner = new THREE.CylinderGeometry(0.11, 1.48, 17.5, 20, 1, true);
      inner.rotateX(Math.PI / 2);
      inner.translate(0, 0, -8.75);
      inner.rotateX(-0.068);
      inner.rotateY(toeX);
      inner.translate(sx, hlY + 0.06, -halfL - 0.04);
      shaftParts.push(inner);

      // Outer soft misty atmospheric glow cone
      const outer = new THREE.CylinderGeometry(0.20, 2.55, 23.0, 20, 1, true);
      outer.rotateX(Math.PI / 2);
      outer.translate(0, 0, -11.5);
      outer.rotateX(-0.072);
      outer.rotateY(toeX * 0.75);
      outer.translate(sx, hlY + 0.06, -halfL - 0.04);
      shaftParts.push(outer);
    }
    const mergedShafts = mergeGeometries(shaftParts, false);
    shaftParts.forEach((g) => g.dispose());
    if (mergedShafts) {
      const shaftMesh = new THREE.Mesh(mergedShafts, volumetricMat);
      shaftMesh.name = 'HeadlightVolumetricMesh';
      shaftMesh.renderOrder = 4;
      volumetricGroup.add(shaftMesh);
    }

    // Crisp Anamorphic Automotive Headlight Lens Flares right at both hood corners!
    const flareTex = getLensFlareTexture();
    lensFlareMat = new THREE.SpriteMaterial({
      color: headlightColorHex,
      map: flareTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    for (const sx of [-hlX, hlX]) {
      const sp = new THREE.Sprite(lensFlareMat);
      sp.position.set(sx * 1.02, hlY + 0.14, -halfL - 0.10);
      sp.scale.set(1.65, 0.85, 1);
      sp.renderOrder = 6;
      volumetricGroup.add(sp);
    }

    volumetricGroup.visible = false;
    bodyGroup.add(volumetricGroup);

    // 3. Near-Field Dual-Lobe LED/Halogen Road Wash + Rear Red Taillight Asphalt Pool!
    beamGroup = new THREE.Group();
    beamGroup.name = 'HeadlightAndTaillightRoadPools';

    // Pure additive near-field twin-beam luminous wash on cracked tarmac (matches headlightColorHex!)
    const hlWashTex = getHeadlightNearWashTexture();
    headlightPoolMat = new THREE.MeshBasicMaterial({
      color: headlightColorHex,
      map: hlWashTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const hlWashGeo = new THREE.PlaneGeometry(9.6, 23.0);
    hlWashGeo.rotateX(-Math.PI / 2);
    const hlWashMesh = new THREE.Mesh(hlWashGeo, headlightPoolMat);
    hlWashMesh.name = 'HeadlightNearRoadWash';
    hlWashMesh.position.set(0, 0.055, -halfL - 11.4);
    hlWashMesh.renderOrder = 3;
    beamGroup.add(hlWashMesh);

    const tlCanvas = document.createElement('canvas');
    tlCanvas.width = 128;
    tlCanvas.height = 128;
    const tctx = tlCanvas.getContext('2d')!;
    tctx.clearRect(0, 0, 128, 128);
    for (const tx of [38, 90]) {
      const rg = tctx.createRadialGradient(tx, 26, 4, tx, 56, 52);
      rg.addColorStop(0.0, 'rgba(245, 42, 28, 0.56)');
      rg.addColorStop(0.45, 'rgba(215, 22, 18, 0.24)');
      rg.addColorStop(1.0, 'rgba(160, 10, 10, 0.0)');
      tctx.fillStyle = rg;
      tctx.fillRect(0, 0, 128, 128);
    }
    const tlTex = new THREE.CanvasTexture(tlCanvas);
    tlTex.colorSpace = THREE.SRGBColorSpace;
    taillightPoolMat = new THREE.MeshBasicMaterial({
      map: tlTex,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      blending: THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const tlPoolGeo = new THREE.PlaneGeometry(4.6, 5.0);
    tlPoolGeo.rotateX(-Math.PI / 2);
    const tlPoolMesh = new THREE.Mesh(tlPoolGeo, taillightPoolMat);
    tlPoolMesh.name = 'TaillightRoadPool';
    tlPoolMesh.position.set(0, 0.05, halfL + 2.2);
    tlPoolMesh.renderOrder = 3;
    beamGroup.add(tlPoolMesh);

    beamGroup.visible = false;
    root.add(beamGroup);

    // 4. Emergency Roof Strobe Light (Police / Ambulance special ability!)
    if (spec.specialAbility === 'siren') {
      strobeLight = new THREE.PointLight(0xff2233, 0, 36, 1.5);
      strobeLight.position.set(0, spec.height + 0.45, 0);
      bodyGroup.add(strobeLight);
    }
  }

  const glbWheelNodes: THREE.Object3D[] = [];
  const glbSteerNodes: THREE.Object3D[] = [];

  const setWheelTransform = (spinRad: number, steerRad: number) => {
    if (glbWheelNodes.length > 0 || glbSteerNodes.length > 0) {
      for (const sp of glbSteerNodes) sp.rotation.y = steerRad;
      for (const w of glbWheelNodes) w.rotation.x = -spinRad;
    }
    if (instancedWheels) {
      const { mesh, mounts } = instancedWheels;
      for (let i = 0; i < mounts.length; i++) {
        const m = mounts[i];
        _instDummy.position.set(m.x, m.y, m.z);
        _instDummy.rotation.order = 'YXZ';
        _instDummy.rotation.set(-spinRad, m.isFront ? steerRad : 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        mesh.setMatrixAt(i, _instDummy.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    } else {
      for (const w of wheels) w.rotation.x = -spinRad;
      for (const fp of frontPivots) fp.rotation.y = steerRad;
    }
  };

  // Visual Deformation Overlay for medium & heavy impacts (hidden at 0% damage -> 0 draw calls when pristine!)
  const deformGroup = new THREE.Group();
  deformGroup.name = 'VisualDamageDeformation';
  deformGroup.visible = false;
  const bentBumperMat = new THREE.MeshStandardMaterial({
    color: 0x2c3038,
    roughness: 0.72,
    metalness: 0.45,
  });
  const bentBumperFront = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width * 0.92, 0.16, 0.18),
    bentBumperMat
  );
  bentBumperFront.position.set(0, Math.max(0.32, spec.groundClearance + 0.08), -halfL - 0.04);
  const bentHoodEdge = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width * 0.78, 0.06, 0.42),
    getClearcoatBodyMat(spec.metalness, spec.roughness)
  );
  const hoodLipY = spec.groundClearance + (spec.height - spec.groundClearance) * 0.46;
  bentHoodEdge.position.set(0, hoodLipY + 0.04, -halfL + 0.28);
  const bentBumperRear = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width * 0.90, 0.16, 0.16),
    bentBumperMat
  );
  bentBumperRear.position.set(0, Math.max(0.34, spec.groundClearance + 0.10), halfL + 0.03);
  deformGroup.add(bentBumperFront, bentHoodEdge, bentBumperRear);
  bodyGroup.add(deformGroup);

  const applyVisualDamage = (frontDmg: number, rearDmg: number, sideDmg: number, brokenSide: -1 | 0 | 1) => {
    built.brokenHeadlightSide = brokenSide;
    const f = THREE.MathUtils.clamp(frontDmg, 0, 1);
    const r = THREE.MathUtils.clamp(rearDmg, 0, 1);
    const s = THREE.MathUtils.clamp(sideDmg, -1, 1);

    if (f < 0.05 && r < 0.05 && Math.abs(s) < 0.05 && brokenSide === 0) {
      modelSlot.scale.set(1, 1, 1);
      modelSlot.rotation.set(0, 0, 0);
      modelSlot.position.set(0, 0, 0);
      deformGroup.visible = false;
      return;
    }

    // Real physical-looking chassis crunch & nose/tail skew
    const zCrush = 1.0 - Math.min(0.065, (f + r) * 0.042);
    modelSlot.scale.set(1.0 + Math.abs(s) * 0.015, 1.0, zCrush);
    modelSlot.rotation.set((f - r) * 0.032, s * 0.022, s * 0.036);
    modelSlot.position.set(0, 0, (f - r) * 0.045);

    // Visible bent bumper & popped hood lip on medium/heavy crashes!
    const showOverlay = f >= 0.25 || r >= 0.25;
    deformGroup.visible = showOverlay;
    if (showOverlay) {
      bentBumperFront.visible = f >= 0.25;
      bentBumperFront.rotation.set(f * 0.18, s * 0.14, (s >= 0 ? 1 : -1) * f * 0.14);
      bentBumperFront.position.y = Math.max(0.24, spec.groundClearance + 0.08 - f * 0.10);

      bentHoodEdge.visible = f >= 0.30;
      bentHoodEdge.rotation.set(-f * 0.22, 0, s * 0.08);
      bentHoodEdge.position.y = hoodLipY + 0.03 + f * 0.09;

      bentBumperRear.visible = r >= 0.25;
      bentBumperRear.rotation.set(-r * 0.16, -s * 0.12, -r * 0.12);
    }
  };

  const cfgEntry = REAL_GLB_CONFIG[spec.id];
  const chosenPath = cfgEntry ? (isTrafficLite && cfgEntry.lodPath ? cfgEntry.lodPath : cfgEntry.path) : undefined;

  const built: BuiltVehicle = {
    kind: spec.id,
    spec,
    root,
    bodyGroup,
    modelSlot,
    wheels,
    frontPivots,
    instancedWheels,
    headlightMat,
    brakeLightMat,
    spotLight,
    spotLightL,
    beamGroup,
    volumetricGroup,
    volumetricMat,
    lensFlareMat,
    headlightPoolMat,
    taillightPoolMat,
    headlightColorHex,
    strobeLight,
    glbLoaded: true,
    isRealGlb: false,
    isSketchfabGlb: Boolean(cfgEntry?.isSketchfab),
    realGlbFile: chosenPath,
    brokenHeadlightSide: 0,
    totalVertices: data.totalVertices,
    partCount: data.partCount,
    setWheelTransform,
    applyVisualDamage,
  };

  // Helper to mount a real GLB cleanly while binding Blender-separated Wheel_*/Steer_* nodes!
  const mountRealGlbIntoSlot = (fitted: THREE.Group, isCustom: boolean) => {
    for (const ch of [...modelSlot.children]) {
      ch.visible = false;
    }
    if (instancedWheels) {
      instancedWheels.mesh.visible = false;
    } else {
      for (const fp of frontPivots) fp.visible = false;
      for (const w of wheels) {
        if (w.parent && w.parent !== root) w.parent.visible = false;
        w.visible = false;
      }
    }

    // Discover Blender-rigged Wheel_FL/FR/RL/RR, Steer_FL/FR & hide optional Acc_* accessories by default
    glbWheelNodes.length = 0;
    glbSteerNodes.length = 0;
    fitted.traverse((obj) => {
      const nm = obj.name || '';
      if (nm === 'Wheel_FL' || nm === 'Wheel_FR' || nm === 'Wheel_RL' || nm === 'Wheel_RR') {
        glbWheelNodes.push(obj);
      } else if (nm === 'Steer_FL' || nm === 'Steer_FR') {
        glbSteerNodes.push(obj);
      } else if (
        nm === 'Acc_Rollbar' ||
        nm === 'Acc_RoofRack' ||
        nm === 'Acc_SpareTire' ||
        nm === 'Acc_Bullbar' ||
        nm === 'Acc_TaxiSign'
      ) {
        obj.visible = nm === 'Acc_TaxiSign' && spec.id === 'corolla_95_taxi';
      }
    });

    modelSlot.add(fitted);
    built.isRealGlb = true;
    if (isCustom) built.isCustomGlb = true;
    built.onModelMounted?.();
  };

  // 1. Optional user custom GLB override (highest priority!)
  if (customGlbManifestSet.has(spec.id)) {
    loadCustomGlbTemplate(spec.id).then((tpl) => {
      if (!tpl) return;
      mountRealGlbIntoSlot(tpl.clone(true), true);
    });
  } else if (cfgEntry && chosenPath) {
    // 2. Real Headless-Blender Sketchfab GLB (<= 55K Player / <= 18K Traffic LOD) or CC0 Yemeni Specialty GLB!
    loadRealGlbRaw(chosenPath).then((rawTpl) => {
      if (!rawTpl || built.isCustomGlb) return;
      const fitted = buildFittedRealGlb(rawTpl, spec, cfgEntry.yaw, Boolean(cfgEntry.isSketchfab));
      mountRealGlbIntoSlot(fitted, false);
    });
  }

  return built;
}

// =========================================================================
// CACHED AUTOMOTIVE OPTICAL HEADLIGHT TEXTURES (SpotLight.map + Wash + Flare)
// =========================================================================
let cachedCookieTex: THREE.CanvasTexture | null = null;
function getHeadlightCookieTexture(): THREE.CanvasTexture {
  if (cachedCookieTex) return cachedCookieTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 256, 256);

  // Wide Dark-Mountain ECE Cut-Off Line: broad lateral shoulder & curve spread + crisp center throw!
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(0, 88);
  ctx.lineTo(132, 88);
  ctx.lineTo(170, 74);
  ctx.lineTo(256, 74);
  ctx.lineTo(256, 256);
  ctx.closePath();
  ctx.clip();

  // Wide elliptical horizontal mountain hairpin throw
  ctx.save();
  ctx.translate(128, 142);
  ctx.scale(1.32, 0.92);
  const wideGrad = ctx.createRadialGradient(0, 0, 18, 0, 8, 118);
  wideGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  wideGrad.addColorStop(0.45, 'rgba(248, 252, 255, 0.92)');
  wideGrad.addColorStop(0.78, 'rgba(220, 234, 252, 0.48)');
  wideGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = wideGrad;
  ctx.fillRect(-130, -120, 260, 240);
  ctx.restore();

  const hotGrad = ctx.createRadialGradient(128, 112, 8, 128, 118, 72);
  hotGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  hotGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.80)');
  hotGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = hotGrad;
  ctx.fillRect(28, 72, 200, 114);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedCookieTex = tex;
  return tex;
}

let cachedNearWashTex: THREE.CanvasTexture | null = null;
function getHeadlightNearWashTexture(): THREE.CanvasTexture {
  if (cachedNearWashTex) return cachedNearWashTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  // Two clearly distinct left & right LED beams pouring forward & merging naturally at mid-range!
  const beams: [number, number][] = [
    [94, 0.14],
    [162, -0.14],
  ];
  for (const [cx, angle] of beams) {
    ctx.save();
    ctx.translate(cx, 248);
    ctx.rotate(angle);
    ctx.scale(0.62, 1.85);
    const rg = ctx.createRadialGradient(0, -48, 3, 0, -56, 76);
    rg.addColorStop(0.0, 'rgba(255, 255, 255, 0.85)');
    rg.addColorStop(0.30, 'rgba(240, 248, 255, 0.52)');
    rg.addColorStop(0.65, 'rgba(218, 236, 255, 0.18)');
    rg.addColorStop(1.0, 'rgba(200, 224, 255, 0.0)');
    ctx.fillStyle = rg;
    ctx.fillRect(-85, -145, 170, 155);
    ctx.restore();
  }

  // Smooth fade right under the bumper
  const mask = ctx.createLinearGradient(0, 232, 0, 256);
  mask.addColorStop(0.0, 'rgba(0,0,0,0)');
  mask.addColorStop(1.0, 'rgba(0,0,0,1)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = mask;
  ctx.fillRect(0, 232, 256, 24);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedNearWashTex = tex;
  return tex;
}

let cachedFlareTex: THREE.CanvasTexture | null = null;
function getLensFlareTexture(): THREE.CanvasTexture {
  if (cachedFlareTex) return cachedFlareTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  // Soft wide bloom halo
  const halo = ctx.createRadialGradient(128, 128, 4, 128, 128, 122);
  halo.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  halo.addColorStop(0.16, 'rgba(248, 252, 255, 0.90)');
  halo.addColorStop(0.38, 'rgba(225, 240, 255, 0.36)');
  halo.addColorStop(0.72, 'rgba(200, 226, 255, 0.08)');
  halo.addColorStop(1.0, 'rgba(180, 215, 255, 0.0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 256, 256);

  // Crisp automotive horizontal anamorphic streak
  const streak = ctx.createLinearGradient(8, 128, 248, 128);
  streak.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  streak.addColorStop(0.28, 'rgba(235, 246, 255, 0.28)');
  streak.addColorStop(0.5, 'rgba(255, 255, 255, 0.92)');
  streak.addColorStop(0.72, 'rgba(235, 246, 255, 0.28)');
  streak.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = streak;
  ctx.fillRect(8, 121, 240, 14);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedFlareTex = tex;
  return tex;
}

/**
 * Strict automated BoundingBox + Material + SkinnedMesh + Steering + Geometric Uniqueness audit!
 */
export function auditVehicle(v: BuiltVehicle): VehicleAuditResult {
  const reasons: string[] = [];

  v.modelSlot.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const invRoot = new THREE.Matrix4().copy(v.root.matrixWorld).invert();

  let skinnedMeshCount = 0;
  let meshCount = 0;
  let invalidMaterialCount = 0;
  let pureBlackBodyMeshCount = 0;

  v.modelSlot.traverse((obj) => {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      skinnedMeshCount++;
    }
    if ((obj as THREE.Mesh).isMesh) {
      meshCount++;
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
          const b = mesh.geometry.boundingBox.clone();
          const localMat = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
          b.applyMatrix4(localMat);
          box.union(b);
        }
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (!mats.length) invalidMaterialCount++;
      for (const m of mats) {
        if (!m) {
          invalidMaterialCount++;
          continue;
        }
        const std = m as THREE.MeshStandardMaterial;
        if (std.color && std.color.getHex() === 0x000000) {
          pureBlackBodyMeshCount++;
        }
      }
    }
  });

  const size = new THREE.Vector3();
  box.getSize(size);
  const width = Number(size.x.toFixed(3));
  const height = Number(size.y.toFixed(3));
  const length = Number(size.z.toFixed(3));
  const minY = Number(box.min.y.toFixed(3));

  const wheelCount = v.instancedWheels ? v.instancedWheels.mounts.length : v.wheels.length;
  const frontSteerCount = v.frontPivots.length;

  if (skinnedMeshCount > 0) reasons.push(`SkinnedMesh found (${skinnedMeshCount})`);
  if (height > 4.2 || height < 1.0) reasons.push(`Invalid height ${height}m (must be 1.0..4.2m)`);
  if (width > 3.5 || width < 1.2) reasons.push(`Invalid width ${width}m (must be 1.2..3.5m)`);
  if (length > 9.0 || length < 2.8) reasons.push(`Invalid length ${length}m (must be 2.8..9.0m)`);
  if (Math.abs(minY) > 0.04) reasons.push(`Not grounded: minY=${minY}m`);
  if (invalidMaterialCount > 0) reasons.push(`Invalid materials: ${invalidMaterialCount}`);
  if (pureBlackBodyMeshCount > 0) reasons.push(`Pure #000000 black material detected: ${pureBlackBodyMeshCount}`);
  if (wheelCount < 4) reasons.push(`Missing separate wheels: ${wheelCount}`);
  if (!v.instancedWheels && frontSteerCount < 2) reasons.push(`Missing front steering pivots: ${frontSteerCount}`);

  const geometrySignature = `${v.spec.archetype}|L${length.toFixed(2)}_W${width.toFixed(2)}_H${height.toFixed(2)}|V${v.totalVertices}_P${v.partCount}`;

  return {
    kind: v.kind,
    nameAr: v.spec.nameAr,
    category: v.spec.category,
    era: v.spec.era,
    archetype: v.spec.archetype,
    loaded: true,
    width,
    height,
    length,
    minY,
    skinnedMeshCount,
    meshCount,
    invalidMaterialCount,
    pureBlackBodyMeshCount,
    wheelCount,
    frontSteerCount,
    totalVertices: v.totalVertices,
    partCount: v.partCount,
    geometrySignature,
    passed: reasons.length === 0,
    reasons,
  };
}

/** Reflective Red Emergency Warning Triangle for Breakdown Live Event */
export function createWarningTriangle(): THREE.Group {
  const g = new THREE.Group();
  const redMat = new THREE.MeshStandardMaterial({
    color: 0xff2218,
    emissive: 0xff2210,
    emissiveIntensity: 1.6,
    roughness: 0.25,
  });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x282d36, roughness: 0.7 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.06, 0.22), baseMat);
  base.position.y = 0.03;
  g.add(base);

  const barGeo = new THREE.BoxGeometry(0.58, 0.07, 0.05);
  const bot = new THREE.Mesh(barGeo, redMat);
  bot.position.set(0, 0.12, 0);
  const left = new THREE.Mesh(barGeo, redMat);
  left.position.set(-0.145, 0.37, 0);
  left.rotation.z = Math.PI / 3;
  const right = new THREE.Mesh(barGeo, redMat);
  right.position.set(0.145, 0.37, 0);
  right.rotation.z = -Math.PI / 3;
  g.add(bot, left, right);
  return g;
}
