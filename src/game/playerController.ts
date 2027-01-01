import * as THREE from 'three';
import { Corridor, RoadProjection } from '../world/corridor';
import { BuiltVehicle, createVehicleInstance } from './vehicleModels';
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
  brakeIntensity = 0;
  cameraMode: CameraMode = 'chase';
  roadIndex = 0;
  lastProjection: RoadProjection;

  // Free orbit state
  private orbitYaw = 0;
  private orbitPitch = 0.24;
  private orbitPointerId: number | null = null;
  private lastOrbitX = 0;
  private lastOrbitY = 0;

  // Suspension body roll & pitch + dynamic chase camera lag ("محاكي اليمن" feel!)
  private bodyPitch = 0;
  private bodyRoll = 0;
  private camYawLag = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private initializedCam = false;
  private refuelCooldown = 0;
  private roadPitchSmooth = 0;

  onRefuelToast?: (msg: string) => void;

  constructor(private corridor: Corridor, canvas: HTMLCanvasElement) {
    // Authentic Yemeni Desert-Beige Toyota Shas 4x4 (Real Meshopt GLB!)
    this.vehicle = createVehicleInstance('shas', 0xd5be8e, true);

    const startIdx = corridor.checkpoints[0]?.roadIndex ?? 12;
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
    this.pos.copy(s.pos).addScaledVector(s.right, 2.2);
    this.yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
    this.speed = 0;
    this.steerAngle = 0;
    this.brakeIntensity = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.camYawLag = 0;
    this.roadPitchSmooth = s.pitch;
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
    this.vehicle.headlightMat.emissiveIntensity = on ? (strongNight ? 4.2 : 2.2) : 0.55;
    const spotIntensity = on ? (strongNight ? 28 : 8) : 0;
    if (this.vehicle.spotLight) this.vehicle.spotLight.intensity = spotIntensity;
    if (this.vehicle.spotLightL) this.vehicle.spotLightL.intensity = spotIntensity;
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

    // Silky Arcade-Sim Physics ("محاكي اليمن" feel: responsive, planted, zero flip/jitter!)
    const maxFwd = 33.5; // ~120 km/h
    const maxRev = -9.0; // ~32 km/h
    const accelRate = this.fuelPct > 0.2 ? 15.8 : 4.2;
    const brakeRate = 27.5;
    const dragRate = 3.9;

    let accelFeel = 0;
    let hardBraking = 0;

    if (input.throttle > 0.05) {
      if (this.speed < -0.2) {
        this.speed = Math.min(0, this.speed + brakeRate * cdt);
        accelFeel = 0.8;
      } else {
        const taper = 1 - Math.max(0, this.speed / maxFwd) * 0.5;
        this.speed = Math.min(maxFwd, this.speed + accelRate * taper * input.throttle * cdt);
        accelFeel = 1.0 * taper;
      }
      this.fuelPct = Math.max(0, this.fuelPct - cdt * 0.06);
    } else if (input.brake > 0.05) {
      if (this.speed > 0.8) {
        this.speed = Math.max(0, this.speed - brakeRate * input.brake * cdt);
        accelFeel = -1.2;
        hardBraking = this.speed > 7.5 ? input.brake : 0;
      } else {
        this.speed = Math.max(maxRev, this.speed - 9.8 * input.brake * cdt);
        accelFeel = -0.45;
      }
    } else {
      if (Math.abs(this.speed) < 0.14) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * dragRate * cdt;
      }
    }
    this.brakeIntensity = hardBraking;

    // Smooth non-twitchy speed-graduated steering
    const speedRatio = Math.min(1, Math.abs(this.speed) / 31);
    const maxSteer = THREE.MathUtils.lerp(0.6, 0.24, speedRatio);
    const steerLerp = Math.abs(input.steer) > 0.05 ? 7.8 : 11.5;
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, input.steer * maxSteer, Math.min(1, cdt * steerLerp));

    // Yaw rate scales cleanly with speed (zero wobble in reverse, planted on fast mountain bends!)
    const turnGain = Math.min(1, Math.abs(this.speed) / 4.0);
    const dirSign = this.speed >= 0 ? 1 : -1;
    const yawRate = this.steerAngle * 2.08 * turnGain * dirSign;
    this.yaw += yawRate * cdt;

    // Advance along heading (-sin(yaw), 0, -cos(yaw))
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    this.pos.x += fx * this.speed * cdt;
    this.pos.z += fz * this.speed * cdt;

    // Project onto silky CatmullRomCurve3 road ribbon
    const proj = this.corridor.projectXZ(this.pos.x, this.pos.z, this.roadIndex);
    this.lastProjection = proj;
    this.roadIndex = proj.sample.index;

    const maxLat = proj.sample.width * 0.5 + 1.85;
    if (Math.abs(proj.lateral) > maxLat) {
      const clampedLat = Math.sign(proj.lateral) * maxLat;
      this.pos.x = proj.sample.pos.x + proj.sample.right.x * clampedLat;
      this.pos.z = proj.sample.pos.z + proj.sample.right.z * clampedLat;
      if (Math.abs(this.speed) > 9) {
        this.damagePct = Math.min(100, this.damagePct + Math.abs(this.speed) * 0.075);
        this.speed *= 0.88;
      }
    }

    // Smooth elevation following
    const onCurb = Math.abs(proj.lateral) > proj.sample.width * 0.5;
    const targetY = proj.sample.pos.y + (onCurb ? 0.14 : 0.02);
    this.pos.y = THREE.MathUtils.lerp(this.pos.y, targetY, Math.min(1, cdt * 18));

    // Fuel & Repair Checkpoint trigger
    const nearestFuel = this.corridor.getNearestFuelStation(this.pos);
    if (nearestFuel.distM < 22 && this.refuelCooldown <= 0 && (this.fuelPct < 96 || this.damagePct > 1)) {
      this.fuelPct = 100;
      this.damagePct = 0;
      this.refuelCooldown = 14;
      this.onRefuelToast?.(`⛽ ${nearestFuel.nameAr}: تم التزود بالوقود والإصلاح وحفظ النقطة!`);
    }

    // Expressive Suspension Body Pitch & Roll (squats gently on gas, dives on brake, leans on turns!)
    const targetPitch = -accelFeel * 0.036;
    const targetRoll = -this.steerAngle * turnGain * (0.11 + speedRatio * 0.06);
    this.bodyPitch = THREE.MathUtils.lerp(this.bodyPitch, targetPitch, Math.min(1, cdt * 7.5));
    this.bodyRoll = THREE.MathUtils.lerp(this.bodyRoll, targetRoll, Math.min(1, cdt * 7.0));

    // Subtle lateral camera swing on turns for dynamic "محاكي اليمن" driving sensation!
    this.camYawLag = THREE.MathUtils.lerp(this.camYawLag, -this.steerAngle * turnGain * 0.16, Math.min(1, cdt * 4.5));

    // Real GLB wheel spin + front wheel steering + red brake lights!
    this.wheelSpin += (this.speed / 0.39) * cdt;
    this.vehicle.brakeLightMat.emissiveIntensity = input.brake > 0.05 ? 3.8 : 0.45;
    for (const w of this.vehicle.wheels) {
      w.rotation.x = -this.wheelSpin;
    }
    for (const fp of this.vehicle.frontPivots) {
      fp.rotation.y = this.steerAngle * 0.72;
    }

    // Smooth road pitch along vehicle heading
    const headingDotTangent = fx * proj.sample.tangent.x + fz * proj.sample.tangent.z;
    const targetRoadPitch = proj.sample.pitch * headingDotTangent;
    this.roadPitchSmooth = THREE.MathUtils.lerp(this.roadPitchSmooth, targetRoadPitch, Math.min(1, cdt * 9.0));
    this.syncTransform(this.roadPitchSmooth);
  }

  private syncTransform(roadPitch: number): void {
    this.vehicle.root.position.copy(this.pos);
    this.vehicle.root.rotation.order = 'YXZ';
    this.vehicle.root.rotation.set(roadPitch, this.yaw, 0);
    this.vehicle.bodyGroup.rotation.set(this.bodyPitch, 0, this.bodyRoll);
  }

  updateCamera(camera: THREE.PerspectiveCamera, dt: number): void {
    const cdt = Math.min(dt, 0.05);
    const speedKmh = this.getSpeedKmh();
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);

    // Dynamic speed-responsive FOV (62° cruising -> 70° fast highway feel!)
    const targetFov = this.cameraMode === 'chase' ? 62 + Math.min(8, speedKmh * 0.075) : 64;
    if (Math.abs(camera.fov - targetFov) > 0.08) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, cdt * 4.5));
      camera.updateProjectionMatrix();
    }

    if (this.cameraMode === 'hood') {
      const targetPos = new THREE.Vector3(this.pos.x + fx * 2.18, this.pos.y + 1.48, this.pos.z + fz * 2.18);
      const targetLook = new THREE.Vector3(this.pos.x + fx * 30, this.pos.y + 1.15, this.pos.z + fz * 30);
      camera.position.copy(targetPos);
      camera.lookAt(targetLook);
      return;
    }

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
      // Dynamic Chase Camera with natural turn swing & speed pullback!
      const camYaw = this.yaw + this.camYawLag;
      const cfx = -Math.sin(camYaw);
      const cfz = -Math.cos(camYaw);
      const pull = 6.6 + Math.min(1.85, speedKmh * 0.017);
      const height = 2.68 + Math.min(0.38, speedKmh * 0.003);
      desiredPos = new THREE.Vector3(this.pos.x - cfx * pull, this.pos.y + height, this.pos.z - cfz * pull);
      desiredLook = new THREE.Vector3(this.pos.x + fx * 13, this.pos.y + 1.38, this.pos.z + fz * 13);
    }

    if (!this.initializedCam) {
      this.camPos.copy(desiredPos);
      this.camLook.copy(desiredLook);
      this.initializedCam = true;
    } else {
      const alpha = Math.min(1, cdt * 8.5);
      this.camPos.lerp(desiredPos, alpha);
      this.camLook.lerp(desiredLook, alpha);
    }
    camera.position.copy(this.camPos);
    camera.lookAt(this.camLook);
  }
}
