import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { makeArabicSignTexture } from '../world/textures';

export type VehicleKind = 'shas' | 'hilux' | 'farza_bus' | 'taxi' | 'water_tanker' | 'sedan';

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

interface VehicleSpec {
  url: string;
  targetLength: number;
  widthHint: number;
  heightHint: number;
  rotateY: number; // Aligns model front to -Z (Three.js vehicle forward)
  tintBody?: boolean;
}

const VEHICLE_SPECS: Record<VehicleKind, VehicleSpec> = {
  shas: {
    url: './models/vehicles/shas_4x4.glb',
    targetLength: 4.95,
    widthHint: 1.98,
    heightHint: 1.85,
    rotateY: Math.PI, // RGSDev FBX faces +Z -> rotate 180° to face -Z
    tintBody: true,
  },
  hilux: {
    url: './models/vehicles/hilux.glb',
    targetLength: 4.65,
    widthHint: 1.85,
    heightHint: 1.78,
    rotateY: Math.PI, // gt-gpu-real-size faces +Z -> rotate 180° to face -Z
  },
  farza_bus: {
    url: './models/vehicles/farza_bus.glb',
    targetLength: 5.25,
    widthHint: 2.05,
    heightHint: 2.35,
    rotateY: Math.PI,
  },
  taxi: {
    url: './models/vehicles/taxi.glb',
    targetLength: 4.55,
    widthHint: 1.86,
    heightHint: 1.56,
    rotateY: Math.PI,
  },
  water_tanker: {
    url: './models/vehicles/water_tanker.glb',
    targetLength: 6.1,
    widthHint: 2.25,
    heightHint: 2.45,
    rotateY: Math.PI,
    tintBody: true,
  },
  sedan: {
    url: './models/vehicles/sedan.glb',
    targetLength: 4.45,
    widthHint: 1.82,
    heightHint: 1.48,
    rotateY: Math.PI,
  },
};

const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);

const templateCache = new Map<VehicleKind, Promise<THREE.Group>>();
const loadedModelSet = new Set<VehicleKind>();
let sharedShadowTex: THREE.Texture | null = null;

export function setVehicleContactShadowTexture(tex: THREE.Texture): void {
  sharedShadowTex = tex;
}

export function getLoadedVehicleModels(): VehicleKind[] {
  return [...loadedModelSet];
}

function loadNormalizedTemplate(kind: VehicleKind): Promise<THREE.Group> {
  const existing = templateCache.get(kind);
  if (existing) return existing;

  const spec = VEHICLE_SPECS[kind];
  const promise = gltfLoader.loadAsync(spec.url).then((gltf) => {
    const raw = gltf.scene;
    const container = new THREE.Group();
    container.name = `Normalized_${kind}`;

    // Rotate raw scene so front faces -Z before computing bounds
    raw.rotation.y = spec.rotateY;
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

    // Ensure crisp PBR response & proper culling on all real GLB meshes
    raw.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m && 'side' in m) {
            (m as THREE.MeshStandardMaterial).side = THREE.FrontSide;
          }
        }
      }
    });

    container.add(raw);
    loadedModelSet.add(kind);
    return container;
  });

  templateCache.set(kind, promise);
  return promise;
}

/** Fast-start: loads player Shas 4x4 first so driving starts within a second! */
export function preloadCoreVehicle(): Promise<THREE.Group> {
  return loadNormalizedTemplate('shas');
}

/** Background progressive load of all traffic GLB vehicle models */
export function preloadTrafficVehicles(): Promise<unknown> {
  const kinds: VehicleKind[] = ['hilux', 'farza_bus', 'taxi', 'water_tanker', 'sedan'];
  return Promise.all(kinds.map((k) => loadNormalizedTemplate(k).catch(() => null)));
}

/**
 * Instantiates a real Meshopt-compressed GLB vehicle (ZERO BoxGeometry cars!)
 * with spinning/steering wheels, working headlights & red brake lights, and grounded contact shadow.
 */
export function createVehicleInstance(
  kind: VehicleKind,
  paintHex: number | null,
  isPlayer: boolean
): BuiltVehicle {
  const spec = VEHICLE_SPECS[kind];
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

  // 1. Soft Grounded Contact Shadow plane right underneath the vehicle tires
  if (sharedShadowTex) {
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(spec.widthHint * 1.32, spec.targetLength * 1.15),
      new THREE.MeshBasicMaterial({
        map: sharedShadowTex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.04;
    root.add(shadowPlane);
  }

  // 2. Twin Working Headlights & Red Brake Lights (positioned cleanly at vehicle front/rear bounds)
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e2,
    emissive: 0xffe4a0,
    emissiveIntensity: isPlayer ? 2.6 : 1.4,
    roughness: 0.12,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0x8f1414,
    emissive: 0xff2218,
    emissiveIntensity: 0.48,
    roughness: 0.25,
  });

  const halfL = spec.targetLength * 0.5;
  const halfW = spec.widthHint * 0.36;
  const lightY = kind === 'water_tanker' ? 0.96 : kind === 'farza_bus' ? 0.92 : 0.78;
  const lampGeo = new THREE.BoxGeometry(0.28, 0.12, 0.08);

  for (const sx of [-halfW, halfW]) {
    const hl = new THREE.Mesh(lampGeo, headlightMat);
    hl.position.set(sx, lightY, -halfL + 0.04);
    bodyGroup.add(hl);

    const bl = new THREE.Mesh(lampGeo, brakeLightMat);
    bl.position.set(sx, lightY + 0.06, halfL - 0.03);
    bodyGroup.add(bl);
  }

  // 3. Player Shas Extras: Twin Asphalt-Illuminating SpotLights, Soft Volumetric Night Beams & Yemeni Plate!
  let spotLight: THREE.SpotLight | undefined;
  let spotLightL: THREE.SpotLight | undefined;
  let beamGroup: THREE.Group | undefined;

  if (isPlayer) {
    // Crisp Right & Left Headlight SpotLights casting bright warm light onto the PBR asphalt!
    spotLight = new THREE.SpotLight(0xffe9b5, 10, 88, Math.PI * 0.3, 0.58, 1.1);
    spotLight.position.set(0.65, 0.95, -halfL + 0.05);
    const targetR = new THREE.Object3D();
    targetR.position.set(0.45, -0.35, -halfL - 28);
    bodyGroup.add(targetR);
    spotLight.target = targetR;
    bodyGroup.add(spotLight);

    spotLightL = new THREE.SpotLight(0xffe9b5, 10, 88, Math.PI * 0.3, 0.58, 1.1);
    spotLightL.position.set(-0.65, 0.95, -halfL + 0.05);
    const targetL = new THREE.Object3D();
    targetL.position.set(-0.45, -0.35, -halfL - 28);
    bodyGroup.add(targetL);
    spotLightL.target = targetL;
    bodyGroup.add(spotLightL);

    // Subtle soft volumetric night headlight cones
    beamGroup = new THREE.Group();
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe8b0,
      transparent: true,
      opacity: 0.055,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beamGeo = new THREE.ConeGeometry(2.5, 18, 16, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    for (const sx of [-0.62, 0.62]) {
      const cone = new THREE.Mesh(beamGeo, beamMat);
      cone.position.set(sx, 0.72, -halfL - 9.2);
      beamGroup.add(cone);
    }
    beamGroup.visible = false;
    bodyGroup.add(beamGroup);

    // Authentic Yemeni rear license plate ("إب 41289")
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

  // 4. Attach the real Meshopt .glb model as soon as loaded!
  loadNormalizedTemplate(kind)
    .then((tpl) => {
      const clone = tpl.clone(true);

      // Apply authentic Yemeni body paint tint on RGSDev CC0 Shas/Truck (sand-beige Shas or white friend Shas)
      if (spec.tintBody && paintHex !== null) {
        clone.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            const n = mesh.name.toLowerCase();
            if (n.includes('wheel')) return;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            const updated = mats.map((m) => {
              if (!m || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return m;
              const sm = (m as THREE.MeshStandardMaterial).clone();
              // Paint primary chassis panels while preserving dark tires, glass & chrome trim
              const hsl = { h: 0, s: 0, l: 0 };
              sm.color.getHSL(hsl);
              if (hsl.s > 0.15 || (hsl.l > 0.35 && hsl.l < 0.92 && sm.opacity > 0.95)) {
                sm.color.setHex(paintHex);
                sm.roughness = Math.min(sm.roughness, 0.38);
                sm.metalness = Math.max(sm.metalness, 0.18);
              }
              return sm;
            });
            mesh.material = Array.isArray(mesh.material) ? updated : updated[0];
          }
        });
      }

      // Detect separate wheel meshes & wrap them in clean local spin/steer pivots!
      const wheelNodes: THREE.Object3D[] = [];
      clone.traverse((obj) => {
        const lower = obj.name.toLowerCase();
        if (lower.includes('wheel') && obj.parent) {
          wheelNodes.push(obj);
        }
      });

      if (wheelNodes.length > 0) {
        clone.updateMatrixWorld(true);
        for (const wn of wheelNodes) {
          const parent = wn.parent!;
          const lower = wn.name.toLowerCase();
          const isFront = lower.includes('front');

          // Compute wheel geometric center in parent local space so it spins around its true axle!
          const wBox = new THREE.Box3().setFromObject(wn);
          const worldCenter = new THREE.Vector3();
          wBox.getCenter(worldCenter);
          const localCenter = parent.worldToLocal(worldCenter.clone());

          const steerPivot = new THREE.Group();
          steerPivot.name = `SteerPivot_${wn.name}`;
          steerPivot.position.copy(localCenter);

          const spinPivot = new THREE.Group();
          spinPivot.name = `SpinPivot_${wn.name}`;
          steerPivot.add(spinPivot);

          parent.add(steerPivot);
          // Re-parent wheel preserving world transform cleanly
          spinPivot.attach(wn);

          wheels.push(spinPivot);
          if (isFront) {
            frontPivots.push(steerPivot);
          }
        }
      }

      modelSlot.add(clone);
      built.glbLoaded = true;
    })
    .catch((err) => {
      console.error(`Failed to load vehicle GLB (${spec.url}):`, err);
    });

  return built;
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
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.7 });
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
