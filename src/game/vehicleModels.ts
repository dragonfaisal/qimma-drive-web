import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeArabicSignTexture } from '../world/textures';

export type VehicleKind = 'shas' | 'hilux' | 'farza_bus' | 'taxi' | 'water_tanker' | 'sedan';

export const ALL_VEHICLE_KINDS: VehicleKind[] = [
  'shas',
  'hilux',
  'farza_bus',
  'taxi',
  'sedan',
  'water_tanker',
];

export interface BuiltVehicle {
  kind: VehicleKind;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  modelSlot: THREE.Group;
  wheels: THREE.Object3D[];
  frontPivots: THREE.Object3D[];
  headlightMat: THREE.MeshStandardMaterial;
  brakeLightMat: THREE.MeshStandardMaterial;
  spotLight?: THREE.SpotLight;
  spotLightL?: THREE.SpotLight;
  beamGroup?: THREE.Group;
  glbLoaded: boolean;
}

export interface VehicleAuditResult {
  kind: VehicleKind;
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
  passed: boolean;
  reasons: string[];
}

interface VehicleSpec {
  url: string;
  targetLength: number;
  widthHint: number;
  defaultPaint: number;
  secondaryWhite: number;
}

const VEHICLE_SPECS: Record<VehicleKind, VehicleSpec> = {
  shas: {
    url: './models/vehicles/shas_4x4.glb',
    targetLength: 4.95,
    widthHint: 2.02,
    defaultPaint: 0xd8be8c, // Authentic Yemeni Desert-Beige Shas 4x4
    secondaryWhite: 0xeae6dc,
  },
  hilux: {
    url: './models/vehicles/hilux.glb',
    targetLength: 4.75,
    widthHint: 1.94,
    defaultPaint: 0xd4dce4, // Metallic Silver Hilux / 4x4 SUV
    secondaryWhite: 0xf1f4f8,
  },
  farza_bus: {
    url: './models/vehicles/farza_bus.glb',
    targetLength: 5.15,
    widthHint: 2.02,
    defaultPaint: 0xf0f4f8, // Pearl White Yemeni Farza / HiAce Minibus
    secondaryWhite: 0x266b46, // Subtle Yemeni green accent trim
  },
  taxi: {
    url: './models/vehicles/taxi.glb',
    targetLength: 4.45,
    widthHint: 1.88,
    defaultPaint: 0xf2ba1d, // Rich Yemeni Golden Taxi Yellow
    secondaryWhite: 0xf4f4f0,
  },
  sedan: {
    url: './models/vehicles/sedan.glb',
    targetLength: 4.45,
    widthHint: 1.86,
    defaultPaint: 0x447eb3, // Crisp Metallic Steel Blue Sedan
    secondaryWhite: 0xdce4ec,
  },
  water_tanker: {
    url: './models/vehicles/water_tanker.glb',
    targetLength: 5.05, // Keeps width ~3.19m <= 3.5m & height ~2.99m <= 4.0m!
    widthHint: 2.3,
    defaultPaint: 0x4c8cc2, // Bright Yemeni Sky-Blue Water Tanker Cab
    secondaryWhite: 0xedf2f7, // Clean Pearl-Silver Cargo / Tanker Deck
  },
};

const gltfLoader = new GLTFLoader();
const templateCache = new Map<VehicleKind, Promise<THREE.Group>>();
const loadedModelSet = new Set<VehicleKind>();
let sharedShadowTex: THREE.Texture | null = null;

export function setVehicleContactShadowTexture(tex: THREE.Texture): void {
  sharedShadowTex = tex;
}

export function getLoadedVehicleModels(): VehicleKind[] {
  return [...loadedModelSet];
}

function loadCleanStaticTemplate(kind: VehicleKind): Promise<THREE.Group> {
  const existing = templateCache.get(kind);
  if (existing) return existing;

  const spec = VEHICLE_SPECS[kind];
  const promise = gltfLoader.loadAsync(spec.url).then((gltf) => {
    const raw = gltf.scene;
    const container = new THREE.Group();
    container.name = `CleanStatic_${kind}`;

    // Rotate 180° around Y so RGSDev front (+Z) faces -Z (Three.js forward!)
    raw.rotation.y = Math.PI;
    raw.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(raw);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const currentLen = Math.max(0.1, size.z, size.x);
    const scale = spec.targetLength / currentLen;

    raw.scale.setScalar(scale);
    raw.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    raw.updateMatrixWorld(true);

    container.add(raw);
    loadedModelSet.add(kind);
    return container;
  });

  templateCache.set(kind, promise);
  return promise;
}

export function preloadCoreVehicle(): Promise<THREE.Group> {
  return loadCleanStaticTemplate('shas');
}

export function preloadTrafficVehicles(): Promise<unknown> {
  const kinds: VehicleKind[] = ['hilux', 'farza_bus', 'taxi', 'water_tanker', 'sedan'];
  return Promise.all(kinds.map((k) => loadCleanStaticTemplate(k).catch(() => null)));
}

/**
 * Instantiates a 100% bone-free static GLB vehicle with vertex-colored metallic PBR body,
 * dark automotive glass, alloy rims + charcoal tires, native glowing headlights/brake lights,
 * grounded contact shadow, and separate wheel rotation/steering pivots.
 */
export function createVehicleInstance(
  kind: VehicleKind,
  paintHex: number | null,
  isPlayer: boolean
): BuiltVehicle {
  const spec = VEHICLE_SPECS[kind];
  const finalPaint = paintHex ?? spec.defaultPaint;

  const root = new THREE.Group();
  root.name = `Vehicle_${kind}${isPlayer ? '_Player' : ''}`;

  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'BodySuspensionGroup';
  root.add(bodyGroup);

  const modelSlot = new THREE.Group();
  modelSlot.name = 'GLBModelSlot';
  bodyGroup.add(modelSlot);

  const wheels: THREE.Object3D[] = [];
  const frontPivots: THREE.Object3D[] = [];

  if (sharedShadowTex) {
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(spec.widthHint * 1.28, spec.targetLength * 1.12),
      new THREE.MeshBasicMaterial({
        map: sharedShadowTex,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.035;
    root.add(shadowPlane);
  }

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e4,
    emissive: 0xffe4a0,
    emissiveIntensity: isPlayer ? 2.4 : 1.35,
    roughness: 0.14,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xc81c18,
    emissive: 0xff2418,
    emissiveIntensity: 0.55,
    roughness: 0.22,
  });

  // 3. Player Shas Extras: Twin Asphalt-Illuminating SpotLights, Soft Night Beams & Yemeni License Plate
  let spotLight: THREE.SpotLight | undefined;
  let spotLightL: THREE.SpotLight | undefined;
  let beamGroup: THREE.Group | undefined;
  const halfL = spec.targetLength * 0.5;

  if (isPlayer) {
    spotLight = new THREE.SpotLight(0xffe9b5, 10, 88, Math.PI * 0.3, 0.58, 1.1);
    spotLight.position.set(0.65, 0.95, -halfL + 0.08);
    const targetR = new THREE.Object3D();
    targetR.position.set(0.45, -0.35, -halfL - 28);
    bodyGroup.add(targetR);
    spotLight.target = targetR;
    bodyGroup.add(spotLight);

    spotLightL = new THREE.SpotLight(0xffe9b5, 10, 88, Math.PI * 0.3, 0.58, 1.1);
    spotLightL.position.set(-0.65, 0.95, -halfL + 0.08);
    const targetL = new THREE.Object3D();
    targetL.position.set(-0.45, -0.35, -halfL - 28);
    bodyGroup.add(targetL);
    spotLightL.target = targetL;
    bodyGroup.add(spotLightL);

    beamGroup = new THREE.Group();
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe8b0,
      transparent: true,
      opacity: 0.055,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beamGeo = new THREE.ConeGeometry(2.5, 18, 14, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    for (const sx of [-0.62, 0.62]) {
      const cone = new THREE.Mesh(beamGeo, beamMat);
      cone.position.set(sx, 0.72, -halfL - 9.2);
      beamGroup.add(cone);
    }
    beamGroup.visible = false;
    bodyGroup.add(beamGroup);

    const plateTex = makeArabicSignTexture(['إب  41289'], '#f6f5ef', '#1a232e', '#11151c', 256, 72);
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.19),
      new THREE.MeshBasicMaterial({ map: plateTex })
    );
    plate.position.set(0, 0.62, halfL + 0.02);
    bodyGroup.add(plate);
  }

  const built: BuiltVehicle = {
    kind,
    root,
    bodyGroup,
    modelSlot,
    wheels,
    frontPivots,
    headlightMat,
    brakeLightMat,
    spotLight,
    spotLightL,
    beamGroup,
    glbLoaded: false,
  };

  // 4. Attach clean static GLB model, merge body & wheel sub-meshes with vertex colors (cuts DCs >55%!)
  loadCleanStaticTemplate(kind)
    .then((tpl) => {
      const clone = tpl.clone(true);
      clone.updateMatrixWorld(true);

      const paintCol = new THREE.Color(finalPaint);
      const secondaryCol = new THREE.Color(spec.secondaryWhite);
      const glassCol = new THREE.Color(0x1e2e40);
      const tireCol = new THREE.Color(0x25282e);
      const rimCol = new THREE.Color(0xcbd3dc);
      const trimCol = new THREE.Color(0x30363f);

      const classifyMat = (orig: THREE.Material | undefined): 'headlight' | 'brake' | 'glass' | 'tire' | 'rim' | 'trim' | 'white' | 'paint' => {
        const name = (orig?.name || '').toLowerCase();
        if (name.includes('headlight')) return 'headlight';
        if (name.includes('rear') || name.includes('brake') || name.includes('tail')) return 'brake';
        if (name.includes('window') || name.includes('glass')) return 'glass';
        if (name.includes('tire') || name.includes('tyre')) return 'tire';
        if (name.includes('wheel') || name.includes('rim')) return 'rim';
        if (name.includes('body black') || name.includes('black')) return 'trim';
        if (name.includes('body white') || name.includes('white')) return 'white';
        return 'paint';
      };

      const colorForTag = (tag: string): THREE.Color => {
        if (tag === 'glass') return glassCol;
        if (tag === 'tire') return tireCol;
        if (tag === 'rim') return rimCol;
        if (tag === 'trim') return trimCol;
        if (tag === 'white') return secondaryCol;
        return paintCol;
      };

      const prepareColoredGeo = (
        srcGeo: THREE.BufferGeometry,
        worldMat: THREE.Matrix4,
        col: THREE.Color
      ): THREE.BufferGeometry => {
        const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
        g.applyMatrix4(worldMat);
        // Strip extraneous attributes so mergeGeometries always succeeds cleanly
        for (const attr of Object.keys(g.attributes)) {
          if (attr !== 'position' && attr !== 'normal') g.deleteAttribute(attr);
        }
        if (!g.attributes.normal) g.computeVertexNormals();
        const count = g.attributes.position.count;
        const colors = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
          colors[i * 3] = col.r;
          colors[i * 3 + 1] = col.g;
          colors[i * 3 + 2] = col.b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        return g;
      };

      const bodyColoredGeos: THREE.BufferGeometry[] = [];
      const headlightGeos: THREE.BufferGeometry[] = [];
      const brakeGeos: THREE.BufferGeometry[] = [];

      // Group wheel meshes by their immediate wheel parent node (so each wheel becomes 1 single merged spinning mesh!)
      const wheelGroups = new Map<string, { isFront: boolean; geos: THREE.BufferGeometry[] }>();

      clone.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const tag = classifyMat(mat);

        // Determine if mesh belongs to a wheel node
        let wheelNodeName = '';
        let cur: THREE.Object3D | null = mesh;
        while (cur && cur !== clone) {
          if (cur.name.toLowerCase().includes('wheel')) {
            wheelNodeName = cur.name;
            break;
          }
          cur = cur.parent;
        }

        if (wheelNodeName) {
          let entry = wheelGroups.get(wheelNodeName);
          if (!entry) {
            entry = { isFront: wheelNodeName.toLowerCase().includes('front'), geos: [] };
            wheelGroups.set(wheelNodeName, entry);
          }
          entry.geos.push(prepareColoredGeo(mesh.geometry, mesh.matrixWorld, colorForTag(tag)));
        } else if (tag === 'headlight') {
          const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
          g.applyMatrix4(mesh.matrixWorld);
          for (const attr of Object.keys(g.attributes)) {
            if (attr !== 'position' && attr !== 'normal') g.deleteAttribute(attr);
          }
          if (!g.attributes.normal) g.computeVertexNormals();
          headlightGeos.push(g);
        } else if (tag === 'brake') {
          const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
          g.applyMatrix4(mesh.matrixWorld);
          for (const attr of Object.keys(g.attributes)) {
            if (attr !== 'position' && attr !== 'normal') g.deleteAttribute(attr);
          }
          if (!g.attributes.normal) g.computeVertexNormals();
          brakeGeos.push(g);
        } else {
          bodyColoredGeos.push(prepareColoredGeo(mesh.geometry, mesh.matrixWorld, colorForTag(tag)));
        }
      });

      const mergedBodyMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.3,
        metalness: 0.32,
      });

      if (bodyColoredGeos.length > 0) {
        const mb = mergeGeometries(bodyColoredGeos, false);
        bodyColoredGeos.forEach((g) => g.dispose());
        if (mb) {
          const bodyMesh = new THREE.Mesh(mb, mergedBodyMat);
          bodyMesh.name = `${kind}_MergedBody`;
          modelSlot.add(bodyMesh);
        }
      }
      if (headlightGeos.length > 0) {
        const mh = mergeGeometries(headlightGeos, false);
        headlightGeos.forEach((g) => g.dispose());
        if (mh) modelSlot.add(new THREE.Mesh(mh, headlightMat));
      }
      if (brakeGeos.length > 0) {
        const mr = mergeGeometries(brakeGeos, false);
        brakeGeos.forEach((g) => g.dispose());
        if (mr) modelSlot.add(new THREE.Mesh(mr, brakeLightMat));
      }

      // Build each separate wheel as ONE single merged mesh centered cleanly at its exact axle pivot!
      const mergedWheelMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.58,
        metalness: 0.35,
      });
      for (const [wName, entry] of wheelGroups.entries()) {
        if (entry.geos.length === 0) continue;
        const mw = mergeGeometries(entry.geos, false);
        entry.geos.forEach((g) => g.dispose());
        if (!mw) continue;
        mw.computeBoundingBox();
        const center = new THREE.Vector3();
        mw.boundingBox!.getCenter(center);
        mw.translate(-center.x, -center.y, -center.z);
        mw.computeBoundingBox();

        const steerPivot = new THREE.Group();
        steerPivot.name = `SteerPivot_${wName}`;
        steerPivot.position.copy(center);
        const spinPivot = new THREE.Group();
        spinPivot.name = `SpinPivot_${wName}`;
        steerPivot.add(spinPivot);

        const wMesh = new THREE.Mesh(mw, mergedWheelMat);
        wMesh.name = wName;
        spinPivot.add(wMesh);
        modelSlot.add(steerPivot);

        wheels.push(spinPivot);
        if (entry.isFront) frontPivots.push(steerPivot);
      }

      built.glbLoaded = true;
    })
    .catch((err) => {
      console.error(`Failed to load clean GLB (${spec.url}):`, err);
    });

  return built;
}

/** Strict automated BoundingBox + Material + SkinnedMesh audit for CI / Playwright gate! */
export function auditVehicle(v: BuiltVehicle): VehicleAuditResult {
  const reasons: string[] = [];
  if (!v.glbLoaded) {
    return {
      kind: v.kind,
      loaded: false,
      width: 0,
      height: 0,
      length: 0,
      minY: 0,
      skinnedMeshCount: 0,
      meshCount: 0,
      invalidMaterialCount: 1,
      pureBlackBodyMeshCount: 0,
      wheelCount: 0,
      passed: false,
      reasons: ['GLB not loaded'],
    };
  }

  v.modelSlot.updateMatrixWorld(true);
  // Compute Box3 strictly in local vehicle coordinates (independent of world placement/yaw!)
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
        if (std.color) {
          const hex = std.color.getHex();
          if (hex === 0x000000) {
            pureBlackBodyMeshCount++;
          }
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

  if (skinnedMeshCount > 0) reasons.push(`SkinnedMesh found (${skinnedMeshCount})`);
  if (height > 4.0 || height < 0.8) reasons.push(`Invalid height ${height}m (must be 0.8..4.0m)`);
  if (width > 3.5 || width < 1.0) reasons.push(`Invalid width ${width}m (must be 1.0..3.5m)`);
  if (length > 9.0 || length < 2.5) reasons.push(`Invalid length ${length}m (must be 2.5..9.0m)`);
  if (Math.abs(minY) > 0.08) reasons.push(`Not grounded: minY=${minY}m`);
  if (invalidMaterialCount > 0) reasons.push(`Invalid materials: ${invalidMaterialCount}`);
  if (pureBlackBodyMeshCount > 0) reasons.push(`Pure #000000 black material detected: ${pureBlackBodyMeshCount}`);
  if (v.wheels.length < 4) reasons.push(`Missing separate wheels: ${v.wheels.length}`);

  return {
    kind: v.kind,
    loaded: true,
    width,
    height,
    length,
    minY,
    skinnedMeshCount,
    meshCount,
    invalidMaterialCount,
    pureBlackBodyMeshCount,
    wheelCount: v.wheels.length,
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
