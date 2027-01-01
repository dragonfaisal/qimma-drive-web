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

  // Collision & anti-stuck telemetry (Sprint A verification!)
  wallSlideCount = 0;
  stuck = false;
  private stuckTimer = 0;
  private lastCheckPos = new THREE.Vector3();

  // Free orbit state
  private orbitYaw = 0;
  private orbitPitch = 0.24;
  private orbitPointerId: number | null = null;
  private lastOrbitX = 0;
  private lastOrbitY = 0;

  // Weighty suspension & smooth input feel
  private throttleSmooth = 0;
  private brakeSmooth = 0;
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
    this.lastCheckPos.copy(this.pos);
    this.yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
    this.speed = 0;
    this.steerAngle = 0;
    this.throttleSmooth = 0;
    this.brakeSmooth = 0;
    this.brakeIntensity = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.camYawLag = 0;
    this.stuck = false;
    this.stuckTimer = 0;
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

    // Smooth pedal ramp gives realistic 4x4 Shas weight (never jerky or twitchy!)
    this.throttleSmooth = THREE.MathUtils.lerp(this.throttleSmooth, input.throttle, Math.min(1, cdt * 7.5));
    this.brakeSmooth = THREE.MathUtils.lerp(this.brakeSmooth, input.brake, Math.min(1, cdt * 9.0));

    const maxFwd = 33.5; // ~120 km/h
    const maxRev = -9.0; // ~32 km/h
    const accelRate = this.fuelPct > 0.2 ? 14.2 : 4.2;
    const brakeRate = 25.0;
    const dragRate = 3.1;

    let accelFeel = 0;
    let hardBraking = 0;

    if (this.throttleSmooth > 0.04) {
      if (this.speed < -0.2) {
        this.speed = Math.min(0, this.speed + brakeRate * cdt);
        accelFeel = 0.7;
      } else {
        const taper = 1 - Math.max(0, this.speed / maxFwd) * 0.48;
        this.speed = Math.min(maxFwd, this.speed + accelRate * taper * this.throttleSmooth * cdt);
        accelFeel = 1.0 * taper * this.throttleSmooth;
      }
      this.fuelPct = Math.max(0, this.fuelPct - cdt * 0.055);
    } else if (this.brakeSmooth > 0.04) {
      if (this.speed > 0.7) {
        this.speed = Math.max(0, this.speed - brakeRate * this.brakeSmooth * cdt);
        accelFeel = -1.1 * this.brakeSmooth;
        // STRICT SPRINT A RULE: Brake sound ONLY on hard braking above 50 km/h!
        hardBraking = this.getSpeedKmh() >= 50 && input.brake > 0.45 ? this.brakeSmooth : 0;
      } else {
        this.speed = Math.max(maxRev, this.speed - 9.2 * this.brakeSmooth * cdt);
        accelFeel = -0.4;
      }
    } else {
      if (Math.abs(this.speed) < 0.14) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * dragRate * cdt;
      }
    }
    this.brakeIntensity = hardBraking;

    // Balanced non-twitchy speed-graduated steering
    const speedRatio = Math.min(1, Math.abs(this.speed) / 31);
    const maxSteer = THREE.MathUtils.lerp(0.55, 0.21, speedRatio);
    const steerLerp = Math.abs(input.steer) > 0.05 ? 6.2 : 9.6;
    this.steerAngle = THREE.MathUtils.lerp(this.steerAngle, input.steer * maxSteer, Math.min(1, cdt * steerLerp));

    // Smooth yaw turn proportional to speed (planted on mountain switchbacks!)
    const turnGain = Math.min(1, Math.abs(this.speed) / 4.2);
    const dirSign = this.speed >= 0 ? 1 : -1;
    this.yaw += this.steerAngle * 2.02 * turnGain * dirSign * cdt;

    // Advance along heading (-sin(yaw), 0, -cos(yaw))
    let fx = -Math.sin(this.yaw);
    let fz = -Math.cos(this.yaw);
    this.pos.x += fx * this.speed * cdt;
    this.pos.z += fz * this.speed * cdt;

    // Project onto silky CatmullRomCurve3 road ribbon
    const proj = this.corridor.projectXZ(this.pos.x, this.pos.z, this.roadIndex);
    this.lastProjection = proj;
    this.roadIndex = proj.sample.index;

    // =========================================================================
    // PUSH-OUT + SMOOTH WALL-SLIDING GUARDRAIL BOUNDARY (ZERO STICKING!)
    // =========================================================================
    const maxLat = proj.sample.width * 0.5 + 1.35;
    if (Math.abs(proj.lateral) > maxLat) {
      this.wallSlideCount++;
      const wallSign = Math.sign(proj.lateral);
      // 1. Clean Push-Out strictly inside road shoulder (never touches buildings!)
      const safeLat = wallSign * (maxLat - 0.06);
      this.pos.x = proj.sample.pos.x + proj.sample.right.x * safeLat;
      this.pos.z = proj.sample.pos.z + proj.sample.right.z * safeLat;

      // 2. Smooth Wall-Sliding: gently align heading toward road tangent so car glides instead of wedging!
      const roadDirSign = fx * proj.sample.tangent.x + fz * proj.sample.tangent.z >= 0 ? 1 : -1;
      const targetYaw = Math.atan2(
        -proj.sample.tangent.x * roadDirSign,
        -proj.sample.tangent.z * roadDirSign
      );
      let dYaw = targetYaw - this.yaw;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      // Gently steer car away from the wall so pressing gas slides forward smoothly!
      this.yaw += THREE.MathUtils.clamp(dYaw, -0.35, 0.35) * Math.min(1, cdt * 7.5);
      fx = -Math.sin(this.yaw);
      fz = -Math.cos(this.yaw);

      // Gentle glancing friction (retains forward slide momentum, never dead-stops!)
      if (Math.abs(this.speed) > 6) {
        this.speed *= 0.94;
        this.damagePct = Math.min(100, this.damagePct + Math.abs(this.speed) * 0.035);
      }
    }

    // Anti-Stuck Watchdog: guarantees player NEVER remains pinned when pressing gas!
    if (input.throttle > 0.5) {
      this.stuckTimer += cdt;
      if (this.stuckTimer >= 0.65) {
        const moved = this.pos.distanceTo(this.lastCheckPos);
        if (moved < 0.45) {
          // Gently slide laterally toward road center so car glides free!
          const nudgeLat = proj.lateral * 0.72;
          this.pos.x = proj.sample.pos.x + proj.sample.right.x * nudgeLat;
          this.pos.z = proj.sample.pos.z + proj.sample.right.z * nudgeLat;
          this.speed = Math.max(this.speed, 6.5);
          this.stuck = false;
        } else {
          this.stuck = false;
        }
        this.stuckTimer = 0;
        this.lastCheckPos.copy(this.pos);
      }
    } else {
      this.stuckTimer = 0;
      this.stuck = false;
      this.lastCheckPos.copy(this.pos);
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

    // Natural Suspension Body Roll & Pitch
    const targetPitch = -accelFeel * 0.034;
    const targetRoll = -this.steerAngle * turnGain * (0.11 + speedRatio * 0.06);
    this.bodyPitch = THREE.MathUtils.lerp(this.bodyPitch, targetPitch, Math.min(1, cdt * 7.0));
    this.bodyRoll = THREE.MathUtils.lerp(this.bodyRoll, targetRoll, Math.min(1, cdt * 6.5));

    this.camYawLag = THREE.MathUtils.lerp(this.camYawLag, -this.steerAngle * turnGain * 0.15, Math.min(1, cdt * 4.5));

    // Real GLB wheel spin + front steering + working red brake lights
    this.wheelSpin += (this.speed / 0.39) * cdt;
    this.vehicle.brakeLightMat.emissiveIntensity = input.brake > 0.05 ? 3.8 : 0.45;
    for (const w of this.vehicle.wheels) {
      w.rotation.x = -this.wheelSpin;
    }
    for (const fp of this.vehicle.frontPivots) {
      fp.rotation.y = this.steerAngle * 0.72;
    }

    const headingDotTangent = fx * proj.sample.tangent.x + fz * proj.sample.tangent.z;
    const targetRoadPitch = proj.sample.pitch * headingDotTangent;
    this.roadPitchSmooth = THREE.MathUtils.lerp(this.roadPitchSmooth, targetRoadPitch, Math.min(1, cdt * 9.0));
    this.syncTransform(this.roadPitchSmooth);
  }

  /** Called by TrafficAndEvents after smooth push-out separation to sync transform immediately */
  syncPostCollision(): void {
    const proj = this.corridor.projectXZ(this.pos.x, this.pos.z, this.roadIndex);
    this.lastProjection = proj;
    this.roadIndex = proj.sample.index;
    const maxLat = proj.sample.width * 0.5 + 1.3;
    if (Math.abs(proj.lateral) > maxLat) {
      const clamped = Math.sign(proj.lateral) * maxLat;
      this.pos.x = proj.sample.pos.x + proj.sample.right.x * clamped;
      this.pos.z = proj.sample.pos.z + proj.sample.right.z * clamped;
    }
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

    const targetFov = this.cameraMode === 'chase' ? 62 + Math.min(8, speedKmh * 0.072) : 64;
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
