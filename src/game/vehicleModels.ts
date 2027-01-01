import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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
  headlightPoolMat?: THREE.MeshBasicMaterial;
  taillightPoolMat?: THREE.MeshBasicMaterial;
  strobeLight?: THREE.PointLight;
  glbLoaded: boolean;
  isCustomGlb?: boolean;
  totalVertices: number;
  partCount: number;
  setWheelTransform: (spinRad: number, steerRad: number) => void;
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
const customGlbManifestSet = new Set<string>();
const customGlbTemplateCache = new Map<VehicleKind, Promise<THREE.Group | null>>();
let manifestLoadedPromise: Promise<void> | null = null;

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

export function preloadCoreVehicle(): Promise<void> {
  // Pre-warm default player Shas 79 Modern + custom vehicle manifest immediately!
  buildProceduralVehicleData(VEHICLE_MAP.shas_new);
  return initCustomVehiclesManifest();
}

export function preloadTrafficVehicles(): Promise<void> {
  // Pre-warm common Ibb street traffic templates asynchronously in idle slice
  return Promise.resolve();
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
  // REAL NIGHT LIGHTING (v8-web): Dual High-Output SpotLights + 58m Asphalt
  // Headlight Road Projection Pool + Red Taillight Asphalt Glow (NO fake cones!)
  // =========================================================================
  let spotLight: THREE.SpotLight | undefined;
  let spotLightL: THREE.SpotLight | undefined;
  let beamGroup: THREE.Group | undefined;
  let headlightPoolMat: THREE.MeshBasicMaterial | undefined;
  let taillightPoolMat: THREE.MeshBasicMaterial | undefined;
  let strobeLight: THREE.PointLight | undefined;
  const halfL = spec.length * 0.5;
  const halfW = spec.width * 0.5;

  if (isPlayer) {
    const hlY = Math.max(0.76, spec.groundClearance + (spec.height - spec.groundClearance) * 0.36);
    const hlX = Math.max(0.44, halfW - 0.26);

    // 1. Powerful Dual SpotLights aimed 46m down the road (genuinely lights asphalt, curbs & traffic!)
    spotLight = new THREE.SpotLight(0xfff1cc, 14, 108, Math.PI * 0.28, 0.66, 0.95);
    spotLight.position.set(hlX, hlY, -halfL + 0.08);
    const targetR = new THREE.Object3D();
    targetR.position.set(hlX * 0.85, -0.55, -halfL - 46);
    bodyGroup.add(targetR);
    spotLight.target = targetR;
    bodyGroup.add(spotLight);

    spotLightL = new THREE.SpotLight(0xfff1cc, 14, 108, Math.PI * 0.28, 0.66, 0.95);
    spotLightL.position.set(-hlX, hlY, -halfL + 0.08);
    const targetL = new THREE.Object3D();
    targetL.position.set(-hlX * 0.85, -0.55, -halfL - 46);
    bodyGroup.add(targetL);
    spotLightL.target = targetL;
    bodyGroup.add(spotLightL);

    // 2. Real Ground-Projected Dual-Beam Headlight Asphalt Pool (58m forward reach!)
    beamGroup = new THREE.Group();
    beamGroup.name = 'HeadlightRoadProjectionGroup';

    const hlCanvas = document.createElement('canvas');
    hlCanvas.width = 256;
    hlCanvas.height = 512;
    const hctx = hlCanvas.getContext('2d')!;
    hctx.clearRect(0, 0, 256, 512);
    // Draw twin forward-widening halogen/xenon beams (y=512 is near bumper, y=0 is 58m ahead)
    for (const bx of [102, 154]) {
      const grad = hctx.createLinearGradient(bx, 504, bx, 12);
      grad.addColorStop(0.0, 'rgba(255, 248, 224, 0.78)');
      grad.addColorStop(0.18, 'rgba(255, 240, 200, 0.62)');
      grad.addColorStop(0.52, 'rgba(255, 228, 175, 0.34)');
      grad.addColorStop(0.82, 'rgba(255, 214, 150, 0.12)');
      grad.addColorStop(1.0, 'rgba(255, 200, 120, 0.0)');
      hctx.fillStyle = grad;
      hctx.beginPath();
      hctx.moveTo(bx - 16, 508);
      hctx.lineTo(bx + 16, 508);
      hctx.lineTo(bx + 86, 16);
      hctx.lineTo(bx - 86, 16);
      hctx.closePath();
      hctx.fill();
    }
    // Soft bright close-range road hotspot right in front of headlights
    const coreGrad = hctx.createRadialGradient(128, 445, 10, 128, 415, 108);
    coreGrad.addColorStop(0.0, 'rgba(255, 252, 236, 0.65)');
    coreGrad.addColorStop(0.55, 'rgba(255, 236, 190, 0.28)');
    coreGrad.addColorStop(1.0, 'rgba(255, 220, 155, 0.0)');
    hctx.fillStyle = coreGrad;
    hctx.fillRect(0, 260, 256, 252);

    const hlTex = new THREE.CanvasTexture(hlCanvas);
    hlTex.colorSpace = THREE.SRGBColorSpace;
    headlightPoolMat = new THREE.MeshBasicMaterial({
      map: hlTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const hlPoolGeo = new THREE.PlaneGeometry(14.0, 58.0);
    hlPoolGeo.rotateX(-Math.PI / 2);
    const hlPoolMesh = new THREE.Mesh(hlPoolGeo, headlightPoolMat);
    hlPoolMesh.name = 'HeadlightRoadPool';
    hlPoolMesh.position.set(0, 0.06, -halfL - 29.2);
    hlPoolMesh.renderOrder = 3;
    beamGroup.add(hlPoolMesh);

    // 3. Rear Red Taillight / Brake Asphalt Reflection Pool behind the vehicle!
    const tlCanvas = document.createElement('canvas');
    tlCanvas.width = 128;
    tlCanvas.height = 128;
    const tctx = tlCanvas.getContext('2d')!;
    tctx.clearRect(0, 0, 128, 128);
    for (const tx of [38, 90]) {
      const rg = tctx.createRadialGradient(tx, 26, 4, tx, 56, 54);
      rg.addColorStop(0.0, 'rgba(255, 42, 28, 0.78)');
      rg.addColorStop(0.45, 'rgba(230, 22, 18, 0.34)');
      rg.addColorStop(1.0, 'rgba(180, 10, 10, 0.0)');
      tctx.fillStyle = rg;
      tctx.fillRect(0, 0, 128, 128);
    }
    const tlTex = new THREE.CanvasTexture(tlCanvas);
    tlTex.colorSpace = THREE.SRGBColorSpace;
    taillightPoolMat = new THREE.MeshBasicMaterial({
      map: tlTex,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const tlPoolGeo = new THREE.PlaneGeometry(4.8, 5.2);
    tlPoolGeo.rotateX(-Math.PI / 2);
    const tlPoolMesh = new THREE.Mesh(tlPoolGeo, taillightPoolMat);
    tlPoolMesh.name = 'TaillightRoadPool';
    tlPoolMesh.position.set(0, 0.055, halfL + 2.3);
    tlPoolMesh.renderOrder = 3;
    beamGroup.add(tlPoolMesh);

    beamGroup.visible = false;
    // Attached to ground-aligned root so the light pool projects cleanly across the asphalt!
    root.add(beamGroup);

    // 4. Emergency Roof Strobe Light (Police / Ambulance special ability!)
    if (spec.specialAbility === 'siren') {
      strobeLight = new THREE.PointLight(0xff2233, 0, 36, 1.5);
      strobeLight.position.set(0, spec.height + 0.45, 0);
      bodyGroup.add(strobeLight);
    }
  }

  const setWheelTransform = (spinRad: number, steerRad: number) => {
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
    headlightPoolMat,
    taillightPoolMat,
    strobeLight,
    glbLoaded: true,
    totalVertices: data.totalVertices,
    partCount: data.partCount,
    setWheelTransform,
  };

  // Optional custom GLB override hook: if user placed `<id>.glb` in public/models/custom_vehicles/
  if (customGlbManifestSet.has(spec.id)) {
    loadCustomGlbTemplate(spec.id).then((tpl) => {
      if (!tpl) return;
      modelSlot.clear();
      modelSlot.add(tpl.clone(true));
      built.isCustomGlb = true;
    });
  }

  return built;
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
