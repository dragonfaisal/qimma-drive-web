import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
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
// SHARED PHYSICAL MATERIALS, LOCAL DRACO DECODER & CUSTOM GLB OVERRIDE SUPPORT
// ============================================================================
let sharedShadowTex: THREE.Texture | null = null;
const gltfLoader = new GLTFLoader();
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('./draco/');
dracoLoader.preload();
gltfLoader.setDRACOLoader(dracoLoader);
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const customGlbManifestSet = new Set<string>();
const customGlbTemplateCache = new Map<VehicleKind, Promise<THREE.Group | null>>();
const realGlbRawCache = new Map<string, Promise<THREE.Group | null>>();
let manifestLoadedPromise: Promise<void> | null = null;

// ============================================================================
// REAL 3D VEHICLE GLB MAPPING — 17 AUTHENTIC HIGH-DETAIL DRACO MODELS!
// (13 Sketchfab + 4 Clean Google Drive cardo — ZERO duplicates, ZERO diorama scans, ZERO legacy models!)
// ============================================================================
export const SKETCHFAB_VEHICLES: VehicleKind[] = [
  'santafe_new',     // 1.  تويوتا فورتشنر 2021 (fortuner_2021.glb)
  'lc_300_new',      // 2.  تويوتا برادو 2025 (toyota_prado_2025.glb) [Drive cardo]
  'hilux_new',       // 3.  تويوتا هايلكس 2026 (hilux_2026.glb)
  'hilux_old',       // 4.  تويوتا هايلكس أوف رود 4x4 (toyota_hilux_classic.glb) [Drive cardo]
  'shas_double',     // 5.  ميتسوبيشي L200 دبل (l200_pickup.glb)
  'lc_80_old',       // 6.  مرسيدس G63 AMG (g63_amg.glb)
  'vitara_old',      // 7.  تويوتا راف فور TRD (rav4_trd.glb)
  'dump_truck',      // 8.  شاحنة مرسيدس Zetros 4x4 (zetros_4x4.glb)
  'hiace_2012',      // 9.  باص فرزة هايس 2005 (hiace_2005.glb) [Drive cardo]
  'hiace_old',       // 10. باص هايس 1982 كومبي (hiace_1982.glb) [Drive cardo]
  'corolla_new',     // 11. تويوتا كورولا 2020 (corolla_2020.glb)
  'corolla_2008',    // 12. تويوتا كورولا 2017 (corolla_2017.glb)
  'camry_old',       // 13. تويوتا كامري 2022 هايبرد (camry_xv70.glb)
  'sunny_old',       // 14. تويوتا كامري V80 (camry_v80.glb)
  'elantra_new',     // 15. هيونداي إلنترا N 2026 (elantra_2026.glb)
  'echo_yaris',      // 16. هيونداي i10 / أورا (i10_aura.glb)
  'accent_old',      // 17. مرسيدس مايباخ 2022 (maybach_2022.glb)
];

export type GarageFilterGroup = '4x4' | 'van' | 'sedan';

// Apply authentic Arabic names, subtitles, default paints, and exact normalized metric dimensions to all 17 authentic entries!
export type V96EngineClass = 'diesel_pickup_truck' | 'bus_van_diesel' | 'sedan_petrol_4cyl' | 'v8_luxury_sport';

const SKETCHFAB_META_OVERRIDES: Partial<
  Record<
    VehicleKind,
    {
      nameAr: string;
      subtitleAr: string;
      era: 'قديم' | 'متوسط' | 'حديث';
      length: number;
      width: number;
      height: number;
      group: GarageFilterGroup;
      defaultPaint?: number;
      engineClass: V96EngineClass;
      hornType?: 'horn_car' | 'horn_bus' | 'horn_truck';
    }
  >
> = {
  santafe_new:  { nameAr: 'تويوتا فورتشنر 2021',       subtitleAr: 'SUV عائلي دفع رباعي • تيربو ديزل',   era: 'حديث',  length: 4.80, width: 2.08, height: 1.82, group: '4x4', engineClass: 'diesel_pickup_truck', hornType: 'horn_car' },
  lc_300_new:   { nameAr: 'تويوتا برادو 2025',          subtitleAr: 'لاندكروزر برادو الجديد • V8 / 4×4', era: 'حديث',  length: 4.92, width: 2.10, height: 1.88, group: '4x4', engineClass: 'v8_luxury_sport',     hornType: 'horn_car' },
  hilux_new:    { nameAr: 'تويوتا هايلكس 2026',        subtitleAr: 'بيك أب غمارتين دفع رباعي • ديزل',   era: 'حديث',  length: 5.32, width: 2.10, height: 1.84, group: '4x4', engineClass: 'diesel_pickup_truck', hornType: 'horn_car' },
  hilux_old:    { nameAr: 'تويوتا هايلكس أوف رود 4x4', subtitleAr: 'بيك أب مجهز بسنوركل وسلة • دفع رباعي', era: 'حديث', length: 5.18, width: 2.08, height: 2.04, group: '4x4', defaultPaint: 0xd6c7a9, engineClass: 'diesel_pickup_truck', hornType: 'horn_car' },
  shas_double:  { nameAr: 'ميتسوبيشي L200 دبل',        subtitleAr: 'بيك أب دبل كابين • عزم جبلي ديزل',  era: 'حديث',  length: 5.22, width: 2.13, height: 1.87, group: '4x4', engineClass: 'diesel_pickup_truck', hornType: 'horn_car' },
  lc_80_old:    { nameAr: 'مرسيدس G63 AMG',            subtitleAr: 'دفع رباعي فاخر • V8 بيتيربو',       era: 'حديث',  length: 4.86, width: 2.15, height: 1.93, group: '4x4', engineClass: 'v8_luxury_sport',     hornType: 'horn_car' },
  vitara_old:   { nameAr: 'تويوتا راف فور TRD',        subtitleAr: 'كروس أوفر رياضي • دفع كلي AWD',     era: 'حديث',  length: 4.62, width: 2.18, height: 1.78, group: '4x4', engineClass: 'sedan_petrol_4cyl',   hornType: 'horn_car' },
  dump_truck:   { nameAr: 'شاحنة مرسيدس Zetros 4x4',   subtitleAr: 'شاحنة جبلية ثقيلة • ديزل 4×4',       era: 'متوسط', length: 6.40, width: 2.32, height: 2.92, group: '4x4', engineClass: 'diesel_pickup_truck', hornType: 'horn_truck' },
  hiace_2012:   { nameAr: 'باص فرزة هايس 2005',        subtitleAr: 'باص فرزة يمني • نقل ركاب إب-بعدان', era: 'متوسط', length: 5.05, width: 1.94, height: 2.12, group: 'van', engineClass: 'bus_van_diesel',      hornType: 'horn_bus' },
  hiace_old:    { nameAr: 'باص هايس 1982 كومبي',       subtitleAr: 'باص كلاسيكي تاريخي • ديزل',         era: 'قديم',  length: 4.78, width: 1.96, height: 1.97, group: 'van', engineClass: 'bus_van_diesel',      hornType: 'horn_bus' },
  corolla_new:  { nameAr: 'تويوتا كورولا 2020',        subtitleAr: 'سيدان اقتصادية • ثبات عالٍ',        era: 'حديث',  length: 4.66, width: 2.09, height: 1.64, group: 'sedan', engineClass: 'sedan_petrol_4cyl', hornType: 'horn_car' },
  corolla_2008: { nameAr: 'تويوتا كورولا 2017',        subtitleAr: 'سيدان عملية شعبية • E170',          era: 'متوسط', length: 4.64, width: 2.08, height: 1.62, group: 'sedan', defaultPaint: 0xcfd6df, engineClass: 'sedan_petrol_4cyl', hornType: 'horn_car' },
  camry_old:    { nameAr: 'تويوتا كامري 2022 هايبرد',  subtitleAr: 'سيدان XV70 هجين • قيادة ناعمة',     era: 'حديث',  length: 4.88, width: 2.09, height: 1.56, group: 'sedan', engineClass: 'sedan_petrol_4cyl', hornType: 'horn_car' },
  sunny_old:    { nameAr: 'تويوتا كامري V80',          subtitleAr: 'سيدان عصرية • تسارع وثبات',         era: 'حديث',  length: 4.90, width: 2.08, height: 1.56, group: 'sedan', engineClass: 'sedan_petrol_4cyl', hornType: 'horn_car' },
  elantra_new:  { nameAr: 'هيونداي إلنترا N 2026',     subtitleAr: 'سيدان رياضية تيربو • N-Line',       era: 'حديث',  length: 4.68, width: 2.08, height: 1.54, group: 'sedan', engineClass: 'sedan_petrol_4cyl', hornType: 'horn_car' },
  echo_yaris:   { nameAr: 'هيونداي i10 / أورا',        subtitleAr: 'هاتشباك رشيقة للمدينة والمنعطفات',  era: 'حديث',  length: 4.02, width: 1.95, height: 1.50, group: 'sedan', engineClass: 'sedan_petrol_4cyl', hornType: 'horn_car' },
  accent_old:   { nameAr: 'مرسيدس مايباخ 2022',        subtitleAr: 'سيدان فارهة S-Class • V8 هادئ',     era: 'حديث',  length: 5.38, width: 2.13, height: 1.61, group: 'sedan', defaultPaint: 0xc8aa6e, engineClass: 'v8_luxury_sport', hornType: 'horn_car' },
};

const ENGINE_CLASS_TO_BANK: Record<V96EngineClass, VehicleCatalogEntry['engineBank']> = {
  diesel_pickup_truck: 'bank_heavy_truck_diesel',
  bus_van_diesel: 'bank_van_diesel',
  sedan_petrol_4cyl: 'bank_modern_sedan',
  v8_luxury_sport: 'bank_v8_luxury',
};

export function getVehicleEngineClass(kind: VehicleKind): V96EngineClass {
  return SKETCHFAB_META_OVERRIDES[kind]?.engineClass ?? 'sedan_petrol_4cyl';
}

for (const kind of SKETCHFAB_VEHICLES) {
  const ov = SKETCHFAB_META_OVERRIDES[kind];
  const entry = VEHICLE_MAP[kind];
  if (ov && entry) {
    entry.nameAr = ov.nameAr;
    entry.subtitleAr = ov.subtitleAr;
    entry.era = ov.era;
    entry.length = ov.length;
    entry.width = ov.width;
    entry.height = ov.height;
    if (ov.defaultPaint !== undefined) entry.defaultPaint = ov.defaultPaint;
    if (ov.hornType) entry.hornType = ov.hornType;
    entry.engineBank = ENGINE_CLASS_TO_BANK[ov.engineClass];
  }
}

export const UNIQUE_GARAGE_CATALOG: VehicleCatalogEntry[] = SKETCHFAB_VEHICLES.map((id) => VEHICLE_MAP[id]);

export function getGarageFilterGroup(kind: VehicleKind): GarageFilterGroup {
  return SKETCHFAB_META_OVERRIDES[kind]?.group ?? 'sedan';
}

export function isSketchfabVehicle(kind: string): kind is VehicleKind {
  return (SKETCHFAB_VEHICLES as string[]).includes(kind);
}

export const FLAGSHIP_REAL_VEHICLES: VehicleKind[] = [...SKETCHFAB_VEHICLES];

interface RealGlbSpec {
  path: string;     // Relative to ./models/
  lodPath?: string; // Lightweight Traffic LOD (<= 18K tris)
  yaw: number;
  isSketchfab?: boolean;
}

const REAL_GLB_CONFIG: Partial<Record<VehicleKind, RealGlbSpec>> = {
  // === 17 AUTHENTIC NORMALIZED DRACO MODELS (13 Sketchfab + 4 Clean Drive cardo) ===
  santafe_new:  { path: 'sketchfab/fortuner_2021.glb',        lodPath: 'sketchfab/fortuner_2021_lod.glb',        yaw: Math.PI, isSketchfab: true },
  lc_300_new:   { path: 'sketchfab/toyota_prado_2025.glb',    lodPath: 'sketchfab/toyota_prado_2025_lod.glb',    yaw: Math.PI, isSketchfab: true },
  hilux_new:    { path: 'sketchfab/hilux_2026.glb',           lodPath: 'sketchfab/hilux_2026_lod.glb',           yaw: Math.PI, isSketchfab: true },
  hilux_old:    { path: 'sketchfab/toyota_hilux_classic.glb', lodPath: 'sketchfab/toyota_hilux_classic_lod.glb', yaw: Math.PI, isSketchfab: true },
  shas_double:  { path: 'sketchfab/l200_pickup.glb',          lodPath: 'sketchfab/l200_pickup_lod.glb',          yaw: Math.PI, isSketchfab: true },
  lc_80_old:    { path: 'sketchfab/g63_amg.glb',              lodPath: 'sketchfab/g63_amg_lod.glb',              yaw: Math.PI, isSketchfab: true },
  vitara_old:   { path: 'sketchfab/rav4_trd.glb',             lodPath: 'sketchfab/rav4_trd_lod.glb',             yaw: 0,       isSketchfab: true },
  dump_truck:   { path: 'sketchfab/zetros_4x4.glb',           lodPath: 'sketchfab/zetros_4x4_lod.glb',           yaw: Math.PI, isSketchfab: true },
  hiace_2012:   { path: 'sketchfab/hiace_2005.glb',           lodPath: 'sketchfab/hiace_2005_lod.glb',           yaw: 0,       isSketchfab: true },
  hiace_old:    { path: 'sketchfab/hiace_1982.glb',           lodPath: 'sketchfab/hiace_1982_lod.glb',           yaw: Math.PI, isSketchfab: true },
  corolla_new:  { path: 'sketchfab/corolla_2020.glb',         lodPath: 'sketchfab/corolla_2020_lod.glb',         yaw: Math.PI, isSketchfab: true },
  corolla_2008: { path: 'sketchfab/corolla_2017.glb',         lodPath: 'sketchfab/corolla_2017_lod.glb',         yaw: Math.PI, isSketchfab: true },
  camry_old:    { path: 'sketchfab/camry_xv70.glb',           lodPath: 'sketchfab/camry_xv70_lod.glb',           yaw: Math.PI, isSketchfab: true },
  sunny_old:    { path: 'sketchfab/camry_v80.glb',            lodPath: 'sketchfab/camry_v80_lod.glb',            yaw: Math.PI, isSketchfab: true },
  elantra_new:  { path: 'sketchfab/elantra_2026.glb',         lodPath: 'sketchfab/elantra_2026_lod.glb',         yaw: Math.PI, isSketchfab: true },
  echo_yaris:   { path: 'sketchfab/i10_aura.glb',             lodPath: 'sketchfab/i10_aura_lod.glb',             yaw: Math.PI, isSketchfab: true },
  accent_old:   { path: 'sketchfab/maybach_2022.glb',         lodPath: 'sketchfab/maybach_2022_lod.glb',         yaw: Math.PI, isSketchfab: true },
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
              const isTire = mn.includes('tire_rubber') || mn.includes('offroad_armor') || mn.includes('grille_black');
              const isGlass = mn.startsWith('glass');
              // Preserve original Sketchfab/Drive PBR roughnessMap, metalnessMap, normalMap & emissiveMap!
              if (isGlass) {
                m.envMapIntensity = 2.1;
              } else if (isTire) {
                m.envMapIntensity = 0.65;
              } else if (mn.startsWith('body_paint')) {
                m.envMapIntensity = 1.45;
                if (m instanceof THREE.MeshPhysicalMaterial) {
                  m.clearcoat = Math.max(m.clearcoat, 0.72);
                  m.clearcoatRoughness = Math.min(m.clearcoatRoughness || 0.16, 0.16);
                }
              } else {
                m.envMapIntensity = 1.30;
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

/**
 * Computes robust vehicle body Box3 excluding any Acc_* helper meshes and outlier artifacts
 * so NO car can ever shrink to microscopic scale or float above ground!
 */
export function computeCoreVehicleBox(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const box = new THREE.Box3();
  const meshBoxes: { b: THREE.Box3; diag: number }[] = [];

  root.traverse((obj) => {
    if ((obj.name || '').startsWith('Acc_')) return;
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      if (!mesh.visible || !mesh.geometry) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingBox) return;
      const b = mesh.geometry.boundingBox.clone();
      const localMat = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
      b.applyMatrix4(localMat);
      const sz = new THREE.Vector3();
      b.getSize(sz);
      const diag = sz.length();
      if (Number.isFinite(diag) && diag > 0.001) {
        meshBoxes.push({ b, diag });
      }
    }
  });

  if (meshBoxes.length === 0) {
    box.setFromObject(root);
    return box;
  }

  // Reject any extreme stray outlier mesh (> 4.5x median diagonal when multiple meshes exist)
  if (meshBoxes.length >= 4) {
    const sortedDiags = meshBoxes.map((m) => m.diag).sort((a, b) => a - b);
    const refDiag = Math.max(0.25, sortedDiags[Math.floor(sortedDiags.length * 0.75)]);
    for (const item of meshBoxes) {
      if (item.diag <= refDiag * 4.5) {
        box.union(item.b);
      }
    }
  }
  if (box.isEmpty()) {
    for (const item of meshBoxes) box.union(item.b);
  }
  return box;
}

/**
 * Procedurally attaches the 6 crisp, toggleable Yemeni accessories directly sized & seated flush
 * to the car's exact normalized (width, height, length) bounding box (ZERO floating or giant bars!).
 */
function attachFittedYemeniAccessories(container: THREE.Group, sz: THREE.Vector3, spec: VehicleCatalogEntry): void {
  const w = sz.x;
  const h = sz.y;
  const l = sz.z;
  const halfL = l * 0.5;
  const isPickup = spec.id === 'hilux_new' || spec.id === 'shas_double';
  const isSuv = spec.id === 'santafe_new' || spec.id === 'lc_80_old' || spec.id === 'vitara_old';

  const steelMat = new THREE.MeshStandardMaterial({
    name: 'Acc_Steel_Mat',
    color: 0x1a1e24,
    metalness: 0.78,
    roughness: 0.34,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    name: 'Acc_SpareTire_Mat',
    color: 0x15171b,
    metalness: 0.06,
    roughness: 0.86,
  });
  const taxiMat = new THREE.MeshStandardMaterial({
    name: 'Acc_TaxiSign_Mat',
    color: 0xf6c322,
    emissive: 0xffc824,
    emissiveIntensity: 1.4,
    roughness: 0.28,
  });
  const plateMat = new THREE.MeshStandardMaterial({
    name: 'Acc_Plate_Mat',
    color: 0xf4f4ef,
    metalness: 0.06,
    roughness: 0.36,
  });

  // 1. Acc_Rollbar (pickup bed hoop or sporty rear utility bar)
  const rollbar = new THREE.Group();
  rollbar.name = 'Acc_Rollbar';
  const rbW = w * 0.72;
  const rbH = isPickup ? h * 0.38 : h * 0.16;
  const rbZ = isPickup ? l * 0.12 : l * 0.24;
  const rbBaseY = isPickup ? h * 0.56 : h * 0.80;
  const postGeo = new THREE.BoxGeometry(0.06, rbH, 0.06);
  const topGeo = new THREE.BoxGeometry(rbW + 0.06, 0.06, 0.06);
  const pL = new THREE.Mesh(postGeo, steelMat);
  pL.position.set(-rbW * 0.5, rbBaseY + rbH * 0.5, rbZ);
  const pR = new THREE.Mesh(postGeo, steelMat);
  pR.position.set(rbW * 0.5, rbBaseY + rbH * 0.5, rbZ);
  const pT = new THREE.Mesh(topGeo, steelMat);
  pT.position.set(0, rbBaseY + rbH, rbZ);
  rollbar.add(pL, pR, pT);
  rollbar.visible = false;
  container.add(rollbar);

  // 2. Acc_RoofRack (seated flush on roof)
  const roofRack = new THREE.Group();
  roofRack.name = 'Acc_RoofRack';
  const rrW = w * 0.64;
  const rrLen = l * (isSuv ? 0.36 : 0.24);
  const rrY = h + 0.035;
  const rrZ = isSuv ? l * 0.04 : -l * 0.02;
  const sideBar = new THREE.BoxGeometry(0.045, 0.065, rrLen);
  const crossBar = new THREE.BoxGeometry(rrW, 0.045, 0.045);
  const rL = new THREE.Mesh(sideBar, steelMat); rL.position.set(-rrW * 0.5, rrY, rrZ);
  const rR = new THREE.Mesh(sideBar, steelMat); rR.position.set(rrW * 0.5, rrY, rrZ);
  const rF = new THREE.Mesh(crossBar, steelMat); rF.position.set(0, rrY, rrZ - rrLen * 0.48);
  const rB = new THREE.Mesh(crossBar, steelMat); rB.position.set(0, rrY, rrZ + rrLen * 0.48);
  const rM = new THREE.Mesh(crossBar, steelMat); rM.position.set(0, rrY - 0.015, rrZ);
  roofRack.add(rL, rR, rF, rB, rM);
  roofRack.visible = false;
  container.add(roofRack);

  // 3. Acc_SpareTire (bed-mounted for pickup, tailgate-mounted for SUV/sedan)
  const spareGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 18);
  const spare = new THREE.Mesh(spareGeo, tireMat);
  spare.name = 'Acc_SpareTire';
  if (isPickup) {
    spare.position.set(0, h * 0.55, l * 0.24);
  } else {
    spare.rotation.x = Math.PI * 0.5;
    spare.position.set(0, h * 0.46, halfL + 0.11);
  }
  spare.visible = false;
  container.add(spare);

  // 4. Acc_Bullbar (seated snugly at front bumper -halfL - 0.05!)
  const bullbar = new THREE.Group();
  bullbar.name = 'Acc_Bullbar';
  const bbW = w * 0.62;
  const bbZ = -halfL - 0.05;
  const bbY = h * 0.31;
  const bbTop = new THREE.Mesh(new THREE.BoxGeometry(bbW, 0.055, 0.055), steelMat);
  bbTop.position.set(0, bbY + 0.18, bbZ);
  const bbBot = new THREE.Mesh(new THREE.BoxGeometry(bbW * 0.92, 0.055, 0.055), steelMat);
  bbBot.position.set(0, bbY - 0.08, bbZ);
  const bbUpGeo = new THREE.BoxGeometry(0.055, 0.32, 0.12);
  const bbL = new THREE.Mesh(bbUpGeo, steelMat); bbL.position.set(-bbW * 0.26, bbY + 0.05, bbZ + 0.04);
  const bbR = new THREE.Mesh(bbUpGeo, steelMat); bbR.position.set(bbW * 0.26, bbY + 0.05, bbZ + 0.04);
  bullbar.add(bbTop, bbBot, bbL, bbR);
  bullbar.visible = false;
  container.add(bullbar);

  // 5. Acc_TaxiSign (glowing roof taxi sign)
  const taxiSign = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.15, 0.18), taxiMat);
  taxiSign.name = 'Acc_TaxiSign';
  taxiSign.position.set(0, h + 0.075, -l * 0.02);
  taxiSign.visible = false;
  container.add(taxiSign);

  // 6. Acc_Plate (front & rear plates seated +0.014m proud of exact front/rear bumper -> ZERO z-fighting & ZERO floating!)
  const plateGroup = new THREE.Group();
  plateGroup.name = 'Acc_Plate';
  const plateGeo = new THREE.BoxGeometry(0.44, 0.12, 0.014);
  const plF = new THREE.Mesh(plateGeo, plateMat);
  plF.name = 'Acc_Plate';
  plF.position.set(0, h * 0.24, -halfL - 0.012);
  const plR = new THREE.Mesh(plateGeo, plateMat);
  plR.name = 'Acc_Plate';
  plR.position.set(0, h * 0.31, halfL + 0.012);
  plateGroup.add(plF, plR);
  container.add(plateGroup);
}

function buildFittedRealGlb(
  rawTemplate: THREE.Group,
  spec: VehicleCatalogEntry,
  yaw: number,
  attachAccessories = false
): THREE.Group {
  const clone = rawTemplate.clone(true);
  clone.rotation.set(0, yaw, 0);
  clone.updateMatrixWorld(true);
  const box = computeCoreVehicleBox(clone);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const container = new THREE.Group();
  container.name = `RealGlbFitted_${spec.id}`;

  // Guarantee exact real-world metric length (3.8m .. 6.8m), centered X=0/Z=0, and exact minY = 0.000!
  const targetLen = THREE.MathUtils.clamp(spec.length, 3.8, 6.8);
  const curLen = Math.max(0.15, size.z, size.x * 0.45);
  const uni = targetLen / curLen;
  clone.scale.setScalar(uni);
  clone.position.set(-center.x * uni, -box.min.y * uni, -center.z * uni);
  clone.updateMatrixWorld(true);
  container.add(clone);

  if (attachAccessories) {
    const fittedSize = size.clone().multiplyScalar(uni);
    attachFittedYemeniAccessories(container, fittedSize, spec);
  }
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
  return initCustomVehiclesManifest();
}

export async function preloadTrafficVehicles(): Promise<void> {
  const trafficPaths = Array.from(
    new Set(Object.values(REAL_GLB_CONFIG).map((c) => c!.lodPath || c!.path))
  );
  // Stagger LOD loading sequentially so Draco WASM decode never blocks main thread or spikes mobile RAM!
  for (const f of trafficPaths) {
    await new Promise((r) => setTimeout(r, 140));
    await loadRealGlbRaw(f);
  }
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

    // Discover ONLY properly centered Wheel_FL/FR/RL/RR & Steer_FL/FR nodes (prevents any off-center wheel from swinging into the air!)
    glbWheelNodes.length = 0;
    glbSteerNodes.length = 0;
    const _wBox = new THREE.Box3();
    const _wCenter = new THREE.Vector3();
    fitted.traverse((obj) => {
      const nm = obj.name || '';
      if (nm === 'Wheel_FL' || nm === 'Wheel_FR' || nm === 'Wheel_RL' || nm === 'Wheel_RR') {
        // Compute local mesh center relative to obj's own origin; skip if pivot is off-center!
        let maxOffset = 0;
        let hasGeom = false;
        obj.traverse((ch) => {
          if ((ch as THREE.Mesh).isMesh && (ch as THREE.Mesh).geometry) {
            const g = (ch as THREE.Mesh).geometry;
            if (!g.boundingBox) g.computeBoundingBox();
            if (g.boundingBox) {
              _wBox.copy(g.boundingBox);
              _wBox.getCenter(_wCenter);
              maxOffset = Math.max(maxOffset, _wCenter.length());
              hasGeom = true;
            }
          }
        });
        if (hasGeom && maxOffset <= 0.14) {
          glbWheelNodes.push(obj);
        }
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
      const fitted = buildFittedRealGlb(rawTpl, spec, cfgEntry.yaw, Boolean(cfgEntry.isSketchfab && isPlayer));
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
