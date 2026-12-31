import * as THREE from 'three';

export type VehicleKind = 'shas' | 'hilux' | 'farza_bus' | 'taxi' | 'water_tanker' | 'sedan';

export interface BuiltVehicle {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: THREE.Object3D[]; // [FL, FR, RL, RR]
  frontPivots: THREE.Object3D[]; // [FL, FR]
  headlightMat: THREE.MeshStandardMaterial;
  brakeLightMat: THREE.MeshStandardMaterial;
  beamGroup?: THREE.Group;
  spotLight?: THREE.SpotLight;
  spotTarget?: THREE.Object3D;
}

const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 12);
wheelGeo.rotateZ(Math.PI / 2);
const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.3, 8);
rimGeo.rotateZ(Math.PI / 2);

const tireMat = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.88 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xcfd4dc, roughness: 0.35, metalness: 0.6 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x223244, roughness: 0.18, metalness: 0.45 });
const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.72 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xdce1e8, roughness: 0.28, metalness: 0.75 });

export function createVehicleMesh(
  kind: VehicleKind,
  paintHex: number,
  withPlayerLights = false
): BuiltVehicle {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const paintMat = new THREE.MeshStandardMaterial({
    color: paintHex,
    roughness: 0.42,
    metalness: 0.18,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e6,
    emissive: 0xffe4a0,
    emissiveIntensity: withPlayerLights ? 2.2 : 1.0,
    roughness: 0.2,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xb81d18,
    emissive: 0xff2218,
    emissiveIntensity: 0.45,
    roughness: 0.3,
  });

  // Note: vehicle faces -Z (Three.js forward!)
  let wheelOffsets: [number, number, number][] = [
    [-0.92, 0.38, -1.42],
    [0.92, 0.38, -1.42],
    [-0.92, 0.38, 1.38],
    [0.92, 0.38, 1.38],
  ];

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    bodyGroup.add(m);
    return m;
  };

  if (kind === 'shas') {
    // Classic Yemeni Land Cruiser 70 Shas 4x4: long nose, single cab, deep rear cargo bed + bullbar + spare tire!
    addBox(1.88, 0.62, 4.72, 0, 0.72, 0, paintMat); // main chassis & lower body
    addBox(1.78, 0.72, 1.48, 0, 1.38, -0.35, paintMat); // cabin
    addBox(1.66, 0.56, 1.54, 0, 1.39, -0.36, glassMat); // windshield & cab glass
    addBox(1.74, 0.12, 1.52, 0, 1.76, -0.35, paintMat); // cab roof
    // Cargo bed inner dark cavity + bed side rails
    addBox(1.62, 0.25, 1.85, 0, 0.96, 1.34, darkTrimMat);
    addBox(0.12, 0.42, 1.92, -0.88, 1.12, 1.34, paintMat);
    addBox(0.12, 0.42, 1.92, 0.88, 1.12, 1.34, paintMat);
    addBox(1.84, 0.42, 0.14, 0, 1.12, 2.28, paintMat);
    // Steel front bullbar & classic grille
    addBox(1.94, 0.24, 0.22, 0, 0.56, -2.42, chromeMat);
    addBox(1.42, 0.36, 0.12, 0, 0.78, -2.38, darkTrimMat);
    // Spare tire mounted cleanly in rear bed
    const spare = new THREE.Mesh(wheelGeo, tireMat);
    spare.rotation.y = Math.PI / 2;
    spare.position.set(0, 1.05, 0.65);
    bodyGroup.add(spare);
    // Classic Yemeni Shas side stripe accent
    addBox(1.91, 0.1, 4.4, 0, 0.82, 0.05, new THREE.MeshStandardMaterial({ color: 0xa63a28, roughness: 0.5 }));
    // Side mirrors
    addBox(0.22, 0.16, 0.12, -1.04, 1.34, -0.82, darkTrimMat);
    addBox(0.22, 0.16, 0.12, 1.04, 1.34, -0.82, darkTrimMat);
    // Headlights & Taillights
    addBox(0.36, 0.22, 0.08, -0.64, 0.84, -2.37, headlightMat);
    addBox(0.36, 0.22, 0.08, 0.64, 0.84, -2.37, headlightMat);
    addBox(0.38, 0.2, 0.08, -0.68, 0.84, 2.37, brakeLightMat);
    addBox(0.38, 0.2, 0.08, 0.68, 0.84, 2.37, brakeLightMat);
  } else if (kind === 'hilux') {
    // Double-cab Yemeni Hilux pickup
    addBox(1.86, 0.58, 4.65, 0, 0.68, 0, paintMat);
    addBox(1.74, 0.68, 2.05, 0, 1.3, -0.22, paintMat);
    addBox(1.64, 0.52, 2.1, 0, 1.32, -0.22, glassMat);
    addBox(1.62, 0.22, 1.45, 0, 0.94, 1.52, darkTrimMat);
    addBox(1.9, 0.2, 0.2, 0, 0.5, -2.35, darkTrimMat);
    addBox(0.34, 0.2, 0.08, -0.64, 0.8, -2.34, headlightMat);
    addBox(0.34, 0.2, 0.08, 0.64, 0.8, -2.34, headlightMat);
    addBox(0.34, 0.18, 0.08, -0.68, 0.8, 2.34, brakeLightMat);
    addBox(0.34, 0.18, 0.08, 0.68, 0.8, 2.34, brakeLightMat);
  } else if (kind === 'farza_bus') {
    // Iconic Yemeni Farza Minibus (HiAce / Dabab) with blue side band & roof rack
    wheelOffsets = [
      [-0.95, 0.38, -1.6],
      [0.95, 0.38, -1.6],
      [-0.95, 0.38, 1.6],
      [0.95, 0.38, 1.6],
    ];
    addBox(1.96, 1.65, 5.2, 0, 1.22, 0, paintMat);
    addBox(1.99, 0.24, 5.22, 0, 0.92, 0, new THREE.MeshStandardMaterial({ color: 0x1c69a8, roughness: 0.45 }));
    addBox(1.88, 0.62, 4.9, 0, 1.52, -0.1, glassMat);
    addBox(1.75, 0.12, 3.6, 0, 2.1, 0.25, chromeMat); // roof luggage rack
    addBox(0.36, 0.22, 0.08, -0.68, 0.78, -2.62, headlightMat);
    addBox(0.36, 0.22, 0.08, 0.68, 0.78, -2.62, headlightMat);
    addBox(0.32, 0.26, 0.08, -0.72, 0.85, 2.62, brakeLightMat);
    addBox(0.32, 0.26, 0.08, 0.72, 0.85, 2.62, brakeLightMat);
  } else if (kind === 'water_tanker') {
    // Mountain Water Tanker (وايت ماء)
    wheelOffsets = [
      [-1.02, 0.44, -1.85],
      [1.02, 0.44, -1.85],
      [-1.02, 0.44, 1.75],
      [1.02, 0.44, 1.75],
    ];
    addBox(2.08, 0.42, 5.8, 0, 0.66, 0, darkTrimMat);
    addBox(1.98, 1.48, 1.75, 0, 1.52, -1.9, paintMat); // cab
    addBox(1.88, 0.58, 1.8, 0, 1.75, -1.92, glassMat);
    // Big silver/blue cylindrical Yemeni water tank
    const tankGeo = new THREE.CylinderGeometry(0.95, 0.95, 3.65, 14);
    tankGeo.rotateX(Math.PI / 2);
    const tankMat = new THREE.MeshStandardMaterial({ color: 0x3b86ba, roughness: 0.35, metalness: 0.38 });
    const tank = new THREE.Mesh(tankGeo, tankMat);
    tank.position.set(0, 1.75, 0.95);
    bodyGroup.add(tank);
    addBox(0.36, 0.22, 0.08, -0.72, 0.96, -2.8, headlightMat);
    addBox(0.36, 0.22, 0.08, 0.72, 0.96, -2.8, headlightMat);
    addBox(0.38, 0.22, 0.08, -0.76, 0.8, 2.92, brakeLightMat);
    addBox(0.38, 0.22, 0.08, 0.76, 0.8, 2.92, brakeLightMat);
  } else {
    // Taxi or Sedan
    addBox(1.78, 0.52, 4.35, 0, 0.62, 0, paintMat);
    addBox(1.62, 0.56, 2.15, 0, 1.14, 0.06, paintMat);
    addBox(1.54, 0.44, 2.22, 0, 1.16, 0.06, glassMat);
    if (kind === 'taxi') {
      addBox(0.56, 0.2, 0.24, 0, 1.5, -0.1, new THREE.MeshStandardMaterial({ color: 0xfff0b0, emissive: 0xffd040, emissiveIntensity: 0.8 }));
    }
    addBox(0.34, 0.18, 0.08, -0.62, 0.68, -2.18, headlightMat);
    addBox(0.34, 0.18, 0.08, 0.62, 0.68, -2.18, headlightMat);
    addBox(0.36, 0.18, 0.08, -0.62, 0.7, 2.18, brakeLightMat);
    addBox(0.36, 0.18, 0.08, 0.62, 0.7, 2.18, brakeLightMat);
  }

  // Wheels + Front Steering Pivots
  const wheels: THREE.Object3D[] = [];
  const frontPivots: THREE.Object3D[] = [];
  wheelOffsets.forEach(([wx, wy, wz], idx) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, wy, wz);
    const wMesh = new THREE.Group();
    wMesh.add(new THREE.Mesh(wheelGeo, tireMat));
    wMesh.add(new THREE.Mesh(rimGeo, rimMat));
    pivot.add(wMesh);
    root.add(pivot);
    wheels.push(wMesh);
    if (idx < 2) frontPivots.push(pivot);
  });

  const built: BuiltVehicle = {
    root,
    bodyGroup,
    wheels,
    frontPivots,
    headlightMat,
    brakeLightMat,
  };

  if (withPlayerLights) {
    // Real forward SpotLight + subtle volumetric light cones for dramatic Night driving!
    const spot = new THREE.SpotLight(0xfff1cc, 0, 88, Math.PI * 0.28, 0.55, 1.1);
    spot.position.set(0, 1.05, -2.35);
    const target = new THREE.Object3D();
    target.position.set(0, -0.35, -26);
    root.add(spot, target);
    spot.target = target;

    const beamGroup = new THREE.Group();
    const coneGeo = new THREE.ConeGeometry(3.2, 22, 12, 1, true);
    coneGeo.rotateX(Math.PI / 2);
    coneGeo.translate(0, 0, -11);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xffe9b0,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    for (const sx of [-0.64, 0.64]) {
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(sx, 0.84, -2.38);
      cone.rotation.x = -0.05;
      beamGroup.add(cone);
    }
    beamGroup.visible = false;
    root.add(beamGroup);

    built.spotLight = spot;
    built.spotTarget = target;
    built.beamGroup = beamGroup;
  }

  return built;
}

export function createWarningTriangle(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xff3b1f,
    emissive: 0xff3010,
    emissiveIntensity: 1.4,
    roughness: 0.3,
  });
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.1, 0.1), mat);
  base.position.y = 0.08;
  const left = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.1), mat);
  left.position.set(-0.22, 0.48, 0);
  left.rotation.z = 1.05;
  const right = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.1, 0.1), mat);
  right.position.set(0.22, 0.48, 0);
  right.rotation.z = -1.05;
  g.add(base, left, right);
  return g;
}
