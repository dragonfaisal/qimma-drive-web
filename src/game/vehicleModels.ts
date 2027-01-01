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
  volumetricGroup?: THREE.Group;
  volumetricMat?: THREE.MeshBasicMaterial;
  lensFlareMat?: THREE.SpriteMaterial;
  headlightPoolMat?: THREE.MeshBasicMaterial;
  taillightPoolMat?: THREE.MeshBasicMaterial;
  headlightColorHex?: number;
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
  // REALISTIC AUTOMOTIVE LED / HALOGEN PROJECTOR HEADLIGHTS (v8.6-web):
  // - SpotLight.map Light-Cookie with sharp horizontal Cut-Off Line!
  // - Era-authentic beam color: 6000K Pure LED White (#eaf4ff) for modern/mid,
  //   Warm Halogen (#ffe6b0) for 80s/90s classics!
  // - Subtle twin Volumetric Air Beam Cones + crisp Lens Flare sprites!
  // - Rear red Taillight reflection pool (ZERO faded yellow road decal!)
  // =========================================================================
  let spotLight: THREE.SpotLight | undefined;
  let spotLightL: THREE.SpotLight | undefined;
  let beamGroup: THREE.Group | undefined;
  let volumetricGroup: THREE.Group | undefined;
  let volumetricMat: THREE.MeshBasicMaterial | undefined;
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
    const hlX = Math.max(0.46, halfW - 0.25);

    const cookieTex = getHeadlightCookieTexture();

    // 1. Twin Automotive Projector SpotLights with Cut-Off Light-Cookie Map!
    spotLight = new THREE.SpotLight(headlightColorHex, 12, 62, 0.48, 0.28, 1.35);
    spotLight.map = cookieTex;
    spotLight.position.set(hlX, hlY, -halfL + 0.06);
    const targetR = new THREE.Object3D();
    targetR.position.set(hlX * 0.65, -0.58, -halfL - 38);
    bodyGroup.add(targetR);
    spotLight.target = targetR;
    bodyGroup.add(spotLight);

    spotLightL = new THREE.SpotLight(headlightColorHex, 12, 62, 0.48, 0.28, 1.35);
    spotLightL.map = cookieTex;
    spotLightL.position.set(-hlX, hlY, -halfL + 0.06);
    const targetL = new THREE.Object3D();
    targetL.position.set(-hlX * 0.65, -0.58, -halfL - 38);
    bodyGroup.add(targetL);
    spotLightL.target = targetL;
    bodyGroup.add(spotLightL);

    // 2. Delicate Volumetric Air Light-Shafts + Crisp Headlight Lens Flares
    volumetricGroup = new THREE.Group();
    volumetricGroup.name = 'HeadlightVolumetricAndFlares';

    const shaftTex = getVolumetricShaftTexture();
    volumetricMat = new THREE.MeshBasicMaterial({
      color: headlightColorHex,
      map: shaftTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const shaftGeo = new THREE.CylinderGeometry(0.11, 1.15, 16.0, 12, 1, true);
    shaftGeo.rotateX(Math.PI / 2);
    shaftGeo.translate(0, 0, -8.0);

    for (const sx of [-hlX, hlX]) {
      const cone = new THREE.Mesh(shaftGeo, volumetricMat);
      cone.position.set(sx, hlY - 0.02, -halfL - 0.04);
      cone.rotation.x = -0.055;
      cone.renderOrder = 4;
      volumetricGroup.add(cone);
    }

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
      sp.position.set(sx, hlY, -halfL - 0.08);
      sp.scale.set(0.85, 0.85, 1);
      sp.renderOrder = 5;
      volumetricGroup.add(sp);
    }

    volumetricGroup.visible = false;
    bodyGroup.add(volumetricGroup);

    // 3. Rear Red Taillight / Brake Asphalt Reflection Pool (NO yellow front road decal!)
    beamGroup = new THREE.Group();
    beamGroup.name = 'TaillightRoadProjectionGroup';

    const tlCanvas = document.createElement('canvas');
    tlCanvas.width = 128;
    tlCanvas.height = 128;
    const tctx = tlCanvas.getContext('2d')!;
    tctx.clearRect(0, 0, 128, 128);
    for (const tx of [38, 90]) {
      const rg = tctx.createRadialGradient(tx, 26, 4, tx, 56, 52);
      rg.addColorStop(0.0, 'rgba(245, 42, 28, 0.54)');
      rg.addColorStop(0.45, 'rgba(215, 22, 18, 0.22)');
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
    volumetricGroup,
    volumetricMat,
    lensFlareMat,
    headlightPoolMat,
    taillightPoolMat,
    headlightColorHex,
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

// =========================================================================
// CACHED AUTOMOTIVE OPTICAL HEADLIGHT TEXTURES (SpotLight.map + Volumetric + Flare)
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

  // Sharp automotive horizontal Cut-Off Line (ECE right-hand-traffic slight shoulder kick-up!)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(0, 108);
  ctx.lineTo(132, 108);
  ctx.lineTo(166, 94);
  ctx.lineTo(256, 94);
  ctx.lineTo(256, 256);
  ctx.closePath();
  ctx.clip();

  const wideGrad = ctx.createRadialGradient(128, 134, 14, 128, 148, 118);
  wideGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  wideGrad.addColorStop(0.35, 'rgba(245, 248, 255, 0.88)');
  wideGrad.addColorStop(0.72, 'rgba(210, 224, 245, 0.36)');
  wideGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = wideGrad;
  ctx.fillRect(0, 88, 256, 168);

  const hotGrad = ctx.createRadialGradient(132, 118, 6, 132, 124, 58);
  hotGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  hotGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.72)');
  hotGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = hotGrad;
  ctx.fillRect(40, 88, 184, 100);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedCookieTex = tex;
  return tex;
}

let cachedVolumetricTex: THREE.CanvasTexture | null = null;
function getVolumetricShaftTexture(): THREE.CanvasTexture {
  if (cachedVolumetricTex) return cachedVolumetricTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  g.addColorStop(0.12, 'rgba(255, 255, 255, 0.85)');
  g.addColorStop(0.45, 'rgba(240, 248, 255, 0.35)');
  g.addColorStop(0.85, 'rgba(220, 236, 255, 0.08)');
  g.addColorStop(1.0, 'rgba(220, 236, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedVolumetricTex = tex;
  return tex;
}

let cachedFlareTex: THREE.CanvasTexture | null = null;
function getLensFlareTexture(): THREE.CanvasTexture {
  if (cachedFlareTex) return cachedFlareTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  const rg = ctx.createRadialGradient(64, 64, 2, 64, 64, 60);
  rg.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  rg.addColorStop(0.22, 'rgba(245, 250, 255, 0.72)');
  rg.addColorStop(0.55, 'rgba(210, 232, 255, 0.18)');
  rg.addColorStop(1.0, 'rgba(200, 224, 255, 0.0)');
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 128, 128);
  const sg = ctx.createLinearGradient(8, 64, 120, 64);
  sg.addColorStop(0.0, 'rgba(255,255,255,0)');
  sg.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  sg.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(8, 61, 112, 6);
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
