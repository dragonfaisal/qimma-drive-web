import * as THREE from 'three';
import { Corridor, RoadProjection } from '../world/corridor';
import { BuiltVehicle, createVehicleMesh } from './vehicleModels';
import { ControlState } from './controls';

export type CameraMode = 'chase' | 'hood' | 'free';

const CAMERA_LABELS_AR: Record<CameraMode, string> = {
  chase: 'مطاردة',
  hood: 'كبوت',
  free: 'حرة',
};

export class PlayerController {
  readonly vehicle: BuiltVehicle;
  readonly pos = new THREE.Vector3();
  yaw = 0; // radians; Three.js forward is (-sin(yaw), 0, -cos(yaw))
  speed = 0; // m/s (positive forward, negative reverse)
  steerAngle = 0;
  wheelSpin = 0;
  fuelPct = 100;
  damagePct = 0;
  cameraMode: CameraMode = 'chase';
  roadIndex = 0;
  lastProjection: RoadProjection;

  // Free orbit state
  private orbitYaw = 0;
  private orbitPitch = 0.24;
  private orbitPointerId: number | null = null;
  private lastOrbitX = 0;
  private lastOrbitY = 0;

  private bodyPitch = 0;
  private bodyRoll = 0;
  private savedCheckpointIdx = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private initializedCam = false;
  private refuelCooldown = 0;

  onRefuelToast?: (msg: string) => void;

  constructor(private corridor: Corridor, canvas: HTMLCanvasElement) {
    this.vehicle = createVehicleMesh('shas', 0xc8b080, true);
    // Start at Al-Muwassalat (or Thalatheen St. Checkpoint 0 -> smooth scenic start right inside Ibb!)
    const startIdx = corridor.checkpoints[0]?.roadIndex ?? 10;
    this.savedCheckpointIdx = startIdx;
    this.lastProjection = corridor.projectXZ(corridor.points[startIdx].x, corridor.points[startIdx].z, startIdx);
    this.resetToIndex(startIdx);

    // Drag canvas in Free 360 camera mode
    canvas.addEventListener('pointerdown', (e) => {
      if (this.cameraMode !== 'free') return;
      this.orbitPointerId = e.pointerId;
      this.lastOrbitX = e.clientX;
      this.lastOrbitY = e.clientY;
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.cameraMode !== 'free' || this.orbitPointerId !== e.pointerId) return;
      this.orbitYaw -= (e.clientX - this.lastOrbitX) * 0.007;
      this.orbitPitch = Math.max(0.06, Math.min(0.85, this.orbitPitch + (e.clientY - this.lastOrbitY) * 0.005));
      this.lastOrbitX = e.clientX;
      this.lastOrbitY = e.clientY;
    });
    const endOrbit = (e: PointerEvent) => {
      if (this.orbitPointerId === e.pointerId) this.orbitPointerId = null;
    };
    canvas.addEventListener('pointerup', endOrbit);
    canvas.addEventListener('pointercancel', endOrbit);
  }

  resetToIndex(idx: number): void {
    const s = this.corridor.sampleAtIndex(idx);
    // Spawn slightly in the right-hand lane facing forward along the route
    this.pos.copy(s.pos).addScaledVector(s.right, 2.2);
    this.yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
    this.speed = 0;
    this.steerAngle = 0;
    this.roadIndex = idx;
    this.lastProjection = this.corridor.projectXZ(this.pos.x, this.pos.z, idx);
    this.syncTransform(s.pitch);
    this.initializedCam = false;
  }

  resetToRoad(): void {
    const idx = Math.max(0, Math.min(this.corridor.points.length - 2, this.roadIndex));
    this.resetToIndex(idx);
  }

  cycleCamera(): string {
    const order: CameraMode[] = ['chase', 'hood', 'free'];
    this.cameraMode = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.initializedCam = false;
    return CAMERA_LABELS_AR[this.cameraMode];
  }

  setHeadlights(on: boolean, strongNight: boolean): void {
    this.vehicle.headlightMat.emissiveIntensity = on ? (strongNight ? 3.8 : 2.2) : 0.6;
    if (this.vehicle.spotLight) {
      this.vehicle.spotLight.intensity = on ? (strongNight ? 18 : 6) : 0;
    }
    if (this.vehicle.beamGroup) {
      this.vehicle.beamGroup.visible = on && strongNight;
    }
  }

  getSpeedKmh(): number {
    return Math.abs(this.speed) * 3.6;
  }

  getGearLabel(): string {
    if (this.speed < -0.5) return 'R';
    const kmh = this.getSpeedKmh();
    if (kmh < 22) return 'D1';
    if (kmh < 46) return 'D2';
    if (kmh < 72) return 'D3';
    if (kmh < 96) return 'D4';
    return 'D5';
  }

  getRpmNorm(): number {
    const kmh = this.getSpeedKmh();
    return Math.min(1, 0.14 + ((kmh % 26) / 26) * 0.62 + (kmh / 120) * 0.24);
  }

  update(dt: number, input: ControlState): void {
    const cdt = Math.min(dt, 0.05);
    if (this.refuelCooldown > 0) this.refuelCooldown -= cdt;

    // Arcade-Sim Responsive Acceleration, Braking & Smooth Reverse (like محاكي اليمن / مقص!)
    const maxFwd = 32.5; // ~117 km/h
    const maxRev = -8.5; // ~30 km/h
    const accelRate = this.fuelPct > 0.2 ? 15.5 : 4.0;
    const brakeRate = 26.0;
    const dragRate = 4.2;

    let accelInput = 0;
    if (input.throttle > 0.05) {
      if (this.speed < 0) {
        this.speed = Math.min(0, this.speed + brakeRate * cdt);
      } else {
        const taper = 1 - Math.max(0, this.speed / maxFwd) * 0.52;
        this.speed = Math.min(maxFwd, this.speed + accelRate * taper * input.throttle * cdt);
      }
      accelInput = 1;
      this.fuelPct = Math.max(0, this.fuelPct - cdt * 0.065);
    } else if (input.brake > 0.05) {
      if (this.speed > 0.8) {
        this.speed = Math.max(0, this.speed - brakeRate * input.brake * cdt);
        accelInput = -1;
      } else {
        // Effortless smooth reverse gear!
        this.speed = Math.max(maxRev, this.speed - 9.5 * input.brake * cdt);
        accelInput = -0.5;
      }
    } else {
      // Natural smooth coasting deceleration
      if (Math.abs(this.speed) < 0.15) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * dragRate * cdt;
      }
    }

    // Smooth speed-graduated arcade-sim steering (snappy at city speeds, rock-solid at highway speeds!)
    const speedRatio = Math.min(1, Math.abs(this.speed) / 30);
    const maxSteer = THREE.MathUtils.lerp(0.62, 0.26, speedRatio);
    const steerLerp = Math.abs(input.steer) > 0.05 ? 9.5 : 12.0;
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, input.steer * maxSteer, Math.min(1, cdt * steerLerp));

    // Yaw turn rate proportional to velocity (never spins in place or wobbles in reverse!)
    const turnGain = Math.min(1, Math.abs(this.speed) / 3.8);
    const dirSign = this.speed >= 0 ? 1 : -1;
    this.yaw += this.steerAngle * 2.15 * turnGain * dirSign * cdt;

    // Advance along heading (-sin(yaw), 0, -cos(yaw))
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    this.pos.x += fx * this.speed * cdt;
    this.pos.z += fz * this.speed * cdt;

    // Project onto clean 3D road ribbon (guarantees smooth height + soft guardrail boundary!)
    const proj = this.corridor.projectXZ(this.pos.x, this.pos.z, this.roadIndex);
    this.lastProjection = proj;
    this.roadIndex = proj.sample.index;

    const maxLat = proj.sample.width * 0.5 + 1.85;
    if (Math.abs(proj.lateral) > maxLat) {
      const clampedLat = Math.sign(proj.lateral) * maxLat;
      this.pos.x = proj.sample.pos.x + proj.sample.right.x * clampedLat;
      this.pos.z = proj.sample.pos.z + proj.sample.right.z * clampedLat;
      if (Math.abs(this.speed) > 9) {
        this.damagePct = Math.min(100, this.damagePct + Math.abs(this.speed) * 0.08);
        this.speed *= 0.88;
      }
    }

    // Smooth elevation following (slightly raised over sidewalk curb if riding shoulder)
    const onCurb = Math.abs(proj.lateral) > proj.sample.width * 0.5;
    const targetY = proj.sample.pos.y + (onCurb ? 0.14 : 0.02);
    this.pos.y = THREE.MathUtils.lerp(this.pos.y, targetY, Math.min(1, cdt * 18));

    // Check Fuel & Repair Checkpoint trigger!
    const nearestFuel = this.corridor.getNearestFuelStation(this.pos);
    if (nearestFuel.distM < 22 && this.refuelCooldown <= 0 && (this.fuelPct < 96 || this.damagePct > 1)) {
      this.fuelPct = 100;
      this.damagePct = 0;
      this.savedCheckpointIdx = nearestFuel.station.roadIndex;
      this.refuelCooldown = 14;
      this.onRefuelToast?.(`⛽ ${nearestFuel.nameAr}: تم التزود بالوقود والإصلاح وحفظ النقطة!`);
    }

    // Suspension pitch & roll + wheel spin/steering + brake lights
    this.bodyPitch = THREE.MathUtils.lerp(this.bodyPitch, -accelInput * 0.028, Math.min(1, cdt * 8));
    this.bodyRoll = THREE.MathUtils.lerp(this.bodyRoll, -this.steerAngle * turnGain * 0.095, Math.min(1, cdt * 8));
    this.wheelSpin += (this.speed / 0.38) * cdt;

    this.vehicle.brakeLightMat.emissiveIntensity = input.brake > 0.05 ? 3.2 : 0.45;
    for (const w of this.vehicle.wheels) {
      w.rotation.x = -this.wheelSpin;
    }
    for (const fp of this.vehicle.frontPivots) {
      fp.rotation.y = this.steerAngle * 0.72;
    }

    // Align chassis pitch smoothly with road slope along vehicle heading
    const headingDotTangent = fx * proj.sample.tangent.x + fz * proj.sample.tangent.z;
    const roadPitch = proj.sample.pitch * headingDotTangent;
    this.syncTransform(roadPitch);
  }

  private syncTransform(roadPitch: number): void {
    this.vehicle.root.position.copy(this.pos);
    this.vehicle.root.rotation.order = 'YXZ';
    this.vehicle.root.rotation.set(roadPitch, this.yaw, 0);
    this.vehicle.bodyGroup.rotation.set(this.bodyPitch, 0, this.bodyRoll);
  }

  updateCamera(camera: THREE.PerspectiveCamera, dt: number): void {
    const cdt = Math.min(dt, 0.05);
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);

    if (this.cameraMode === 'hood') {
      const targetPos = new THREE.Vector3(this.pos.x + fx * 0.55, this.pos.y + 1.56, this.pos.z + fz * 0.55);
      const targetLook = new THREE.Vector3(this.pos.x + fx * 22, this.pos.y + 1.28, this.pos.z + fz * 22);
      camera.position.copy(targetPos);
      camera.lookAt(targetLook);
      this.vehicle.bodyGroup.visible = true;
      return;
    }

    this.vehicle.bodyGroup.visible = true;
    let desiredPos: THREE.Vector3;
    let desiredLook: THREE.Vector3;

    if (this.cameraMode === 'free') {
      const dist = 7.8;
      const totalYaw = this.yaw + this.orbitYaw;
      desiredPos = new THREE.Vector3(
        this.pos.x + Math.sin(totalYaw) * Math.cos(this.orbitPitch) * dist,
        this.pos.y + 1.6 + Math.sin(this.orbitPitch) * dist,
        this.pos.z + Math.cos(totalYaw) * Math.cos(this.orbitPitch) * dist
      );
      desiredLook = new THREE.Vector3(this.pos.x, this.pos.y + 1.2, this.pos.z);
    } else {
      // Smooth Responsive Chase Camera (slight dynamic pull-back at speed!)
      const pull = 6.9 + Math.min(1.6, this.getSpeedKmh() * 0.015);
      desiredPos = new THREE.Vector3(this.pos.x - fx * pull, this.pos.y + 2.85, this.pos.z - fz * pull);
      desiredLook = new THREE.Vector3(this.pos.x + fx * 12, this.pos.y + 1.45, this.pos.z + fz * 12);
    }

    if (!this.initializedCam) {
      this.camPos.copy(desiredPos);
      this.camLook.copy(desiredLook);
      this.initializedCam = true;
    } else {
      const alpha = Math.min(1, cdt * 9.5);
      this.camPos.lerp(desiredPos, alpha);
      this.camLook.lerp(desiredLook, alpha);
    }
    camera.position.copy(this.camPos);
    camera.lookAt(this.camLook);
  }
}
