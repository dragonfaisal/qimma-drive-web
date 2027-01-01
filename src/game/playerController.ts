import * as THREE from 'three';
import { Corridor, RoadProjection } from '../world/corridor';
import { BuiltVehicle, createVehicleInstance, VEHICLE_MAP, VehicleKind } from './vehicleModels';
import { ControlState } from './controls';
import { VehicleEffectsManager } from './vehicleEffects';

export type CameraMode = 'chase' | 'hood' | 'free';

const CAMERA_LABELS_AR: Record<CameraMode, string> = {
  chase: 'مطاردة',
  hood: 'كبوت',
  free: 'حرة',
};

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export class PlayerController {
  vehicle: BuiltVehicle;
  readonly pos = new THREE.Vector3();
  yaw = 0;       // Heading yaw (nose direction): forward is (-sin(yaw), 0, -cos(yaw))
  velYaw = 0;    // Velocity travel yaw (decoupled from heading during drift!)
  speed = 0;     // m/s (positive forward, negative reverse)
  steerAngle = 0;
  wheelSpin = 0;
  fuelPct = 100;
  damagePct = 0;
  brakeIntensity = 0;
  tireSlipIntensity = 0;
  driftAngleDeg = 0;
  maxDriftAngleDeg = 0;
  isDrifting = false;
  cameraMode: CameraMode = 'chase';
  roadIndex = 0;
  lastProjection: RoadProjection;

  // Repair zone state
  isInRepairZone = false;
  nearestRepairName = '';
  nearestRepairDistM = 9999;
  repairCount = 0;

  // Collision & anti-stuck telemetry
  wallSlideCount = 0;
  stuck = false;
  private stuckTimer = 0;
  private lastCheckPos = new THREE.Vector3();
  private lastWallImpactAt = 0;

  // Clean Reverse state machine (0ms brake, NO accidental reverse!)
  private brakingFromForward = false;
  private brakeStoppedHoldSec = 0;

  // Headlight state remembered across garage vehicle swaps
  private lastHeadlightsOn = true;
  private lastStrongNight = false;

  // Free orbit state
  private orbitYaw = 0;
  private orbitPitch = 0.24;
  private orbitPointerId: number | null = null;
  private lastOrbitX = 0;
  private lastOrbitY = 0;

  // Expressive Suspension Pitch & Roll + Camera Shake
  private throttleSmooth = 0;
  private bodyPitch = 0;
  private bodyRoll = 0;
  private brakeDiveImpulse = 0;
  private camYawLag = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private initializedCam = false;
  private refuelCooldown = 0;
  private roadPitchSmooth = 0;
  private camShakeAmp = 0;
  private camShakePhase = 0;

  private effects: VehicleEffectsManager | null = null;

  // Scratch vectors to avoid per-frame allocations
  private readonly _rearLeftWorld = new THREE.Vector3();
  private readonly _rearRightWorld = new THREE.Vector3();
  private readonly _hoodWorld = new THREE.Vector3();
  private readonly _impactPos = new THREE.Vector3();

  onRefuelToast?: (msg: string) => void;
  onImpact?: (speedKmh: number) => void;
  onRepair?: (msg: string) => void;

  constructor(private corridor: Corridor, canvas: HTMLCanvasElement, initialKind: VehicleKind = 'shas_new') {
    const validKind: VehicleKind = VEHICLE_MAP[initialKind] ? initialKind : 'shas_new';
    this.vehicle = createVehicleInstance(validKind, null, true, false);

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

  attachEffects(fx: VehicleEffectsManager): void {
    this.effects = fx;
  }

  /** Called directly on pointerdown/keydown for true 0ms brake engagement (lights + nose-dive + initial caliper bite)! */
  onBrakeImmediate(): void {
    this.vehicle.brakeLightMat.emissiveIntensity = 4.5;
    if (this.speed > 0.55) {
      this.brakingFromForward = true;
      this.brakeStoppedHoldSec = 0;
      const phys = this.vehicle.spec.physics;
      // Instant hydraulic caliper bite proportional to vehicle brakeForce (0ms response!)
      const instantBiteMs = Math.min(this.speed, phys.brakeForce * 0.032);
      this.speed = Math.max(0, this.speed - instantBiteMs);
      this.brakeDiveImpulse = Math.min(0.055, (this.getSpeedKmh() / 90) * 0.045);
    }
  }

  /** Instant Garage Swap: switches player to any of the 34 Yemeni vehicles & adapts camera + physics! */
  setVehicle(kind: VehicleKind, scene: THREE.Scene): BuiltVehicle {
    const targetKind: VehicleKind = VEHICLE_MAP[kind] ? kind : 'shas_new';
    const oldRoot = this.vehicle.root;
    scene.remove(oldRoot);

    this.vehicle = createVehicleInstance(targetKind, null, true, false);
    scene.add(this.vehicle.root);
    this.setHeadlights(this.lastHeadlightsOn, this.lastStrongNight);
    this.syncTransform(this.roadPitchSmooth);
    this.vehicle.setWheelTransform(this.wheelSpin, this.steerAngle * 0.72);
    this.initializedCam = false;
    return this.vehicle;
  }

  resetToIndex(idx: number): void {
    const s = this.corridor.sampleAtIndex(idx);
    this.pos.copy(s.pos).addScaledVector(s.right, 2.2);
    this.lastCheckPos.copy(this.pos);
    this.yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
    this.velYaw = this.yaw;
    this.speed = 0;
    this.steerAngle = 0;
    this.throttleSmooth = 0;
    this.brakeIntensity = 0;
    this.tireSlipIntensity = 0;
    this.driftAngleDeg = 0;
    this.isDrifting = false;
    this.brakingFromForward = false;
    this.brakeStoppedHoldSec = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.brakeDiveImpulse = 0;
    this.camYawLag = 0;
    this.camShakeAmp = 0;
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
    this.lastHeadlightsOn = on;
    this.lastStrongNight = strongNight;
    this.vehicle.headlightMat.emissiveIntensity = on ? (strongNight ? 3.8 : 1.9) : 0.55;
    const spotIntensity = on ? (strongNight ? 28 : 8) : 0;
    if (this.vehicle.spotLight) this.vehicle.spotLight.intensity = spotIntensity;
    if (this.vehicle.spotLightL) this.vehicle.spotLightL.intensity = spotIntensity;
    if (this.vehicle.beamGroup) {
      this.vehicle.beamGroup.visible = on && strongNight;
    }
  }

  triggerCameraShake(intensity: number): void {
    this.camShakeAmp = Math.max(this.camShakeAmp, THREE.MathUtils.clamp(intensity, 0.08, 0.85));
  }

  /** Unified realistic collision feedback: sparks + camera shake + damage + impact audio */
  registerCollisionImpact(impactSpeedKmh: number, contactWorldPos: THREE.Vector3, damageDelta: number): void {
    const strength = THREE.MathUtils.clamp(impactSpeedKmh / 85, 0.15, 1.0);
    this.damagePct = Math.min(100, this.damagePct + damageDelta);
    if (impactSpeedKmh >= 16) {
      this.triggerCameraShake(strength * 0.72);
      this.onImpact?.(impactSpeedKmh);
    }
    if (impactSpeedKmh >= 24) {
      this.effects?.emitSparks(contactWorldPos, strength);
    }
  }

  /** Full workshop / fuel station / emergency repair back to 0% damage and 100% fuel! */
  repairVehicle(stationLabel?: string): boolean {
    if (this.damagePct <= 0.1 && this.fuelPct >= 99.5) return false;
    this.damagePct = 0;
    this.fuelPct = 100;
    this.repairCount++;
    this.refuelCooldown = 8;
    this.effects?.clearHoodSmoke();
    const label = stationLabel
      ? `🔧 ${stationLabel}: تم إصلاح السيارة (ضرر 0%) وتعبئة الوقود 100%!`
      : '🔧 تم إصلاح السيارة بالكامل (ضرر 0% • وقود 100%) واختفى دخان الكبوت!';
    this.onRepair?.(label);
    this.onRefuelToast?.(label);
    return true;
  }

  getSpeedKmh(): number {
    return Math.abs(this.speed) * 3.6;
  }

  getSuspensionState(): { bodyPitch: number; bodyRoll: number } {
    return {
      bodyPitch: Number(this.bodyPitch.toFixed(4)),
      bodyRoll: Number(this.bodyRoll.toFixed(4)),
    };
  }

  getGearLabel(): string {
    if (this.speed < -0.5) return 'R';
    const kmh = this.getSpeedKmh();
    if (kmh < 26) return 'D1';
    if (kmh < 56) return 'D2';
    if (kmh < 90) return 'D3';
    if (kmh < 126) return 'D4';
    return 'D5';
  }

  getRpmNorm(): number {
    const kmh = this.getSpeedKmh();
    if (kmh < 1.5) return 0.14;
    if (this.speed < -0.5) return Math.min(0.75, 0.20 + (kmh / 34) * 0.55);
    const maxSpd = Math.max(110, this.vehicle.spec.physics.maxSpeedKmh);
    const bands: [number, number][] = [
      [0, 26],
      [26, 56],
      [56, 90],
      [90, 126],
      [126, Math.max(145, maxSpd)],
    ];
    let gearIdx = 0;
    for (let i = 0; i < bands.length; i++) {
      if (kmh >= bands[i][0]) gearIdx = i;
    }
    const [lo, hi] = bands[gearIdx];
    const inGear = Math.max(0, Math.min(1, (kmh - lo) / Math.max(14, hi - lo)));
    const floorRpm = gearIdx === 0 ? 0.16 : 0.34;
    // Slight RPM flare during active drift power-slide!
    const driftFlare = this.isDrifting ? 0.12 : 0;
    return Math.min(0.98, floorRpm + inGear * (0.86 - floorRpm) + gearIdx * 0.02 + driftFlare);
  }

  update(dt: number, input: ControlState): void {
    const cdt = Math.min(dt, 0.05);
    if (this.refuelCooldown > 0) this.refuelCooldown -= cdt;
    if (this.brakeDiveImpulse > 0) this.brakeDiveImpulse = Math.max(0, this.brakeDiveImpulse - cdt * 0.22);

    const phys = this.vehicle.spec.physics;
    const spec = this.vehicle.spec;

    // 1. Vehicle-differentiated throttle response (Dabab snappy, Water Tanker gradual heavy pull!)
    const massAccelResp = THREE.MathUtils.clamp(2100 / phys.massKg, 0.42, 1.45);
    this.throttleSmooth = THREE.MathUtils.lerp(
      this.throttleSmooth,
      input.throttle,
      Math.min(1, cdt * (7.5 * massAccelResp))
    );

    const maxFwd = phys.maxSpeedKmh / 3.6;
    const maxRev = -Math.min(10.5, maxFwd * 0.32);

    // Damage > 60% reduces engine torque by 15% as realistic warning!
    const damageTorqueMult = this.damagePct > 60 ? 0.85 : 1.0;

    // Uphill Ba'dan mountain torque factor (Shas/Hilux/Tankers pull strong uphill!)
    const uphillPenalty = Math.max(0, this.roadPitchSmooth) * Math.max(0.15, 1.18 - phys.hillClimbTorque / 100) * 14.5;
    const baseAccel = Math.max(4.4, (phys.accelForce - uphillPenalty) * damageTorqueMult);
    const accelRate = this.fuelPct > 0.2 ? baseAccel : 3.8;
    const dragRate = 2.6 + (phys.massKg / 12000) * 0.9;

    let accelFeel = 0;
    let hardBrakeSlip = 0;

    // =========================================================================
    // 2. 0ms INSTANT BRAKE + CLEAN REVERSE LOCKOUT (NO ACCIDENTAL REVERSE!)
    // =========================================================================
    const brakePressed = input.brake > 0.5;
    if (!brakePressed) {
      this.brakingFromForward = false;
      this.brakeStoppedHoldSec = 0;
    }

    if (brakePressed) {
      // ZERO ramp delay: full phys.brakeForce applies on Frame 1!
      if (this.speed > 0.55) {
        // Forward speed > 2 km/h -> pure strong braking, NEVER crosses into reverse!
        this.brakingFromForward = true;
        this.brakeStoppedHoldSec = 0;
        const speedKmhBefore = this.getSpeedKmh();
        const highSpeedBite = speedKmhBefore >= 70 ? 1.10 : 1.0;
        this.speed = Math.max(0, this.speed - phys.brakeForce * highSpeedBite * cdt);
        accelFeel = -1.35;
        // Hard-braking tire scrub ONLY >= 65 km/h
        hardBrakeSlip = speedKmhBefore >= 65 ? 0.72 : 0;
      } else if (this.speed >= -0.05) {
        // Stopped (< 2 km/h): require 0.35s hold if coming straight from forward braking, OR immediate if released & pressed again
        if (this.brakingFromForward && this.brakeStoppedHoldSec < 0.35) {
          this.speed = 0;
          this.brakeStoppedHoldSec += cdt;
          accelFeel = -0.25;
        } else {
          this.brakingFromForward = false;
          const revAccel = Math.max(5.5, phys.accelForce * 0.62);
          this.speed = Math.max(maxRev, this.speed - revAccel * cdt);
          accelFeel = -0.45;
        }
      } else {
        // Already reversing
        const revAccel = Math.max(5.5, phys.accelForce * 0.62);
        this.speed = Math.max(maxRev, this.speed - revAccel * cdt);
        accelFeel = -0.45;
      }
    } else if (this.throttleSmooth > 0.04) {
      if (this.speed < -0.2) {
        // Instant brake out of reverse when pressing gas
        this.speed = Math.min(0, this.speed + phys.brakeForce * 0.9 * cdt);
        accelFeel = 0.85;
      } else {
        const speedFrac = Math.max(0, this.speed / maxFwd);
        const taper = Math.max(0.18, 1 - speedFrac * 0.56);
        this.speed = Math.min(maxFwd, this.speed + accelRate * taper * this.throttleSmooth * cdt);
        accelFeel = 1.05 * taper * this.throttleSmooth;
      }
      this.fuelPct = Math.max(0, this.fuelPct - cdt * 0.05);
    } else {
      if (Math.abs(this.speed) < 0.14) {
        this.speed = 0;
      } else {
        this.speed -= Math.sign(this.speed) * dragRate * cdt;
      }
    }

    // Handbrake drag when pulled
    const speedKmh = this.getSpeedKmh();
    if (input.handbrake && this.speed > 0.4) {
      // Gentle controlled speed bleed during drift (higher if going straight without throttle)
      const hbDecel = input.throttle > 0.5 ? 3.8 : 11.5;
      this.speed = Math.max(0, this.speed - hbDecel * cdt);
      if (input.throttle <= 0.5) accelFeel = Math.min(accelFeel, -0.65);
    }

    // =========================================================================
    // 3. SPEED-SENSITIVE DYNAMIC STEERING + PROFESSIONAL DRIFT SYSTEM (15°–32°)
    // =========================================================================
    const speedRatio = Math.min(1, speedKmh / Math.max(100, phys.maxSpeedKmh));
    // Smooth speed-sensitive max steer that stays agile on Ibb/Ba'dan curves at 55-95 km/h!
    const dynamicMaxSteer = THREE.MathUtils.lerp(phys.maxSteerAngle, phys.maxSteerAngle * 0.56, speedRatio * 0.82);
    const steerLerp = Math.abs(input.steer) > 0.05 ? 10.5 : 13.5;
    this.steerAngle = THREE.MathUtils.lerp(
      this.steerAngle,
      input.steer * dynamicMaxSteer,
      Math.min(1, cdt * steerLerp)
    );

    const turnGain = Math.min(1, Math.abs(this.speed) / 3.4);
    const dirSign = this.speed >= 0 ? 1 : -1;

    const handbrakeActive = input.handbrake && this.speed > 5.5; // >= ~20 km/h forward
    const driftBoost = handbrakeActive ? 1.0 + 0.68 * phys.driftFactor : 1.0;

    // Heading yaw update (nose turns crisply!)
    this.yaw += this.steerAngle * (2.65 * phys.turnRate) * driftBoost * turnGain * dirSign * cdt;

    // Velocity travel yaw vs heading yaw -> TRUE physical slip angle!
    if (Math.abs(this.speed) < 2.5 || this.speed < 0) {
      this.velYaw = this.yaw;
    } else {
      let slip = wrapAngle(this.yaw - this.velYaw);

      // Kick tail out cleanly into 15°-32° drift zone when pulling handbrake + steering!
      if (handbrakeActive && Math.abs(input.steer) > 0.1) {
        const targetSlip = Math.sign(input.steer) * THREE.MathUtils.lerp(0.28, 0.52, phys.driftFactor); // ~16°..30°
        const desiredVelYaw = wrapAngle(this.yaw - targetSlip);
        const kickDiff = wrapAngle(desiredVelYaw - this.velYaw);
        this.velYaw = wrapAngle(this.velYaw + kickDiff * Math.min(1, cdt * 4.2));
        slip = wrapAngle(this.yaw - this.velYaw);
      }

      // Lateral tire grip pulls velocity direction toward nose heading:
      // High grip in normal driving -> snappy, planted cornering at 55-95 km/h;
      // Reduced rear grip on handbrake -> smooth sustained drift slide!
      const normalGrip = 8.8 + phys.stability * 0.045;
      const driftGrip = THREE.MathUtils.lerp(4.4, 2.0, phys.driftFactor);
      const gripRate = handbrakeActive ? driftGrip : normalGrip;

      this.velYaw = wrapAngle(this.velYaw + slip * Math.min(1, cdt * gripRate));

      // Smart Counter-Steer Assist: prevents frustrating 180° spinouts by capping slip smoothly at ~32°!
      const maxSlipRad = THREE.MathUtils.degToRad(handbrakeActive ? 32 : 18);
      const postSlip = wrapAngle(this.yaw - this.velYaw);
      if (Math.abs(postSlip) > maxSlipRad) {
        const clampedSlip = Math.sign(postSlip) * maxSlipRad;
        this.yaw = wrapAngle(this.velYaw + clampedSlip);
      }
    }

    const finalSlipRad = Math.abs(wrapAngle(this.yaw - this.velYaw));
    this.driftAngleDeg = finalSlipRad * (180 / Math.PI);
    if (this.driftAngleDeg > this.maxDriftAngleDeg && speedKmh >= 24) {
      this.maxDriftAngleDeg = this.driftAngleDeg;
    }

    const activeDrift = speedKmh >= 22 && (this.driftAngleDeg >= 10 || (handbrakeActive && Math.abs(input.steer) > 0.1));
    this.isDrifting = activeDrift;

    // Tire slip intensity drives BOTH tire smoke/skids AND real skid audio (strictly 0.0 in normal driving!)
    let driftSlip = 0;
    if (activeDrift) {
      driftSlip = THREE.MathUtils.clamp((this.driftAngleDeg - 6) / 22, 0.35, 1.0);
    } else if (handbrakeActive && speedKmh >= 26) {
      driftSlip = 0.45;
    }
    this.tireSlipIntensity = Math.max(driftSlip, hardBrakeSlip);
    this.brakeIntensity = hardBrakeSlip;

    // Advance along VELOCITY heading (velYaw) so vehicle genuinely slides sideways while drifting!
    const vfx = -Math.sin(this.velYaw);
    const vfz = -Math.cos(this.velYaw);
    this.pos.x += vfx * this.speed * cdt;
    this.pos.z += vfz * this.speed * cdt;

    // Project onto road corridor
    const proj = this.corridor.projectXZ(this.pos.x, this.pos.z, this.roadIndex);
    this.lastProjection = proj;
    this.roadIndex = proj.sample.index;

    let fx = -Math.sin(this.yaw);
    let fz = -Math.cos(this.yaw);

    // =========================================================================
    // 4. REALISTIC GUARDRAIL COLLISION + PUSH-OUT + WALL-SLIDING (ZERO STUCK!)
    // =========================================================================
    const maxLat = proj.sample.width * 0.5 + 1.35;
    if (Math.abs(proj.lateral) > maxLat) {
      this.wallSlideCount++;
      const wallSign = Math.sign(proj.lateral);
      const safeLat = wallSign * (maxLat - 0.12);
      this.pos.x = proj.sample.pos.x + proj.sample.right.x * safeLat;
      this.pos.z = proj.sample.pos.z + proj.sample.right.z * safeLat;

      const roadDirSign = fx * proj.sample.tangent.x + fz * proj.sample.tangent.z >= 0 ? 1 : -1;
      const targetYaw = Math.atan2(
        -proj.sample.tangent.x * roadDirSign,
        -proj.sample.tangent.z * roadDirSign
      );
      const dYaw = wrapAngle(targetYaw - this.yaw);
      this.yaw = wrapAngle(this.yaw + THREE.MathUtils.clamp(dYaw, -0.42, 0.42) * Math.min(1, cdt * 9.0));
      this.velYaw = wrapAngle(this.velYaw + wrapAngle(targetYaw - this.velYaw) * Math.min(1, cdt * 10.0));
      fx = -Math.sin(this.yaw);
      fz = -Math.cos(this.yaw);

      const kmhHit = this.getSpeedKmh();
      const nowMs = performance.now();
      if (kmhHit > 14 && nowMs - this.lastWallImpactAt > 360) {
        this.lastWallImpactAt = nowMs;
        // Contact point on the scraping side of the vehicle
        const rx = Math.cos(this.yaw);
        const rz = -Math.sin(this.yaw);
        this._impactPos.set(
          this.pos.x + rx * wallSign * spec.width * 0.5,
          this.pos.y + 0.5,
          this.pos.z + rz * wallSign * spec.width * 0.5
        );
        const massDamp = THREE.MathUtils.clamp(2200 / phys.massKg, 0.55, 1.35);
        const dmg = THREE.MathUtils.clamp((kmhHit / 18) * massDamp, 1.2, 16);
        this.registerCollisionImpact(kmhHit, this._impactPos, dmg);
        // Realistic glancing rebound without ever stalling or sticking!
        this.speed *= THREE.MathUtils.clamp(0.92 - (kmhHit / 420), 0.72, 0.92);
      } else if (kmhHit > 6) {
        this.speed *= 0.96;
      }
    }

    // Anti-Stuck Watchdog
    if (input.throttle > 0.5) {
      this.stuckTimer += cdt;
      if (this.stuckTimer >= 0.65) {
        const moved = this.pos.distanceTo(this.lastCheckPos);
        if (moved < 0.45) {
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

    // =========================================================================
    // 5. WORKSHOP & FUEL REPAIR ZONES (AUTO-REPAIR WHEN SLOWING/STOPPING INSIDE!)
    // =========================================================================
    const nearestFuel = this.corridor.getNearestFuelStation(this.pos);
    this.nearestRepairName = nearestFuel.nameAr;
    this.nearestRepairDistM = nearestFuel.distM;
    this.isInRepairZone = nearestFuel.distM < 25;

    if (
      this.isInRepairZone &&
      this.refuelCooldown <= 0 &&
      speedKmh < 28 &&
      (this.fuelPct < 98 || this.damagePct > 0.5)
    ) {
      this.repairVehicle(nearestFuel.nameAr);
    }

    // =========================================================================
    // 6. LIVELY DECOUPLED SUSPENSION PITCH & ROLL (TIRES STAY PLANTED ON ASPHALT!)
    // =========================================================================
    // Positive bodyPitch = nose UP (squat on accel); Negative bodyPitch = nose DOWN (dive on instant brake!)
    const suspFlex = THREE.MathUtils.clamp(1.0 / phys.rollStiffness, 0.72, 1.85);
    const targetPitch = accelFeel * 0.036 * Math.min(1.35, suspFlex) - this.brakeDiveImpulse * 0.85;
    // Lateral roll scales with steering + drift slip + inverse rollStiffness (Dabab visibly leans ~5.5°, Corolla stays flat ~2.5°!)
    const slipRoll = wrapAngle(this.yaw - this.velYaw) * 0.14;
    const targetRoll = -(this.steerAngle * turnGain * (0.095 + speedRatio * 0.055) + slipRoll) * suspFlex;
    this.bodyPitch = THREE.MathUtils.lerp(this.bodyPitch, THREE.MathUtils.clamp(targetPitch, -0.072, 0.055), Math.min(1, cdt * 10.0));
    this.bodyRoll = THREE.MathUtils.lerp(this.bodyRoll, THREE.MathUtils.clamp(targetRoll, -0.105, 0.105), Math.min(1, cdt * 8.5));

    // Dynamic chase cam lag shows off drift side angle!
    const slipCam = wrapAngle(this.velYaw - this.yaw) * 0.55;
    this.camYawLag = THREE.MathUtils.lerp(this.camYawLag, -this.steerAngle * turnGain * 0.16 + slipCam, Math.min(1, cdt * 5.2));

    // Accurate wheel spin + front wheel steering + instant brake lights!
    const wRadius = Math.max(0.24, spec.wheelRadius);
    this.wheelSpin += (this.speed / wRadius) * cdt;
    this.vehicle.brakeLightMat.emissiveIntensity = brakePressed || input.handbrake ? 4.4 : 0.45;
    this.vehicle.setWheelTransform(this.wheelSpin, this.steerAngle * 0.76);

    const headingDotTangent = fx * proj.sample.tangent.x + fz * proj.sample.tangent.z;
    const targetRoadPitch = proj.sample.pitch * headingDotTangent;
    this.roadPitchSmooth = THREE.MathUtils.lerp(this.roadPitchSmooth, targetRoadPitch, Math.min(1, cdt * 9.0));
    this.syncTransform(this.roadPitchSmooth);

    // =========================================================================
    // 7. EMIT TIRE SMOKE, SKID MARKS & HOOD DAMAGE SMOKE (> 60% DAMAGE!)
    // =========================================================================
    if (this.effects) {
      const cosY = Math.cos(this.yaw);
      const sinY = Math.sin(this.yaw);
      // Local (+x right, +z rear) -> World: wx = x*cosY + z*sinY, wz = -x*sinY + z*cosY
      if (this.tireSlipIntensity > 0.16 && Math.abs(this.speed) > 3.5) {
        const halfTrack = spec.width * 0.43;
        const rz = spec.rearAxleZ;
        this._rearLeftWorld.set(
          this.pos.x + (-halfTrack * cosY + rz * sinY),
          this.pos.y,
          this.pos.z + (halfTrack * sinY + rz * cosY)
        );
        this._rearRightWorld.set(
          this.pos.x + (halfTrack * cosY + rz * sinY),
          this.pos.y,
          this.pos.z + (-halfTrack * sinY + rz * cosY)
        );
        this.effects.emitTireEffects(
          cdt,
          this._rearLeftWorld,
          this._rearRightWorld,
          this.velYaw,
          this.roadPitchSmooth,
          this.tireSlipIntensity,
          Math.abs(this.speed)
        );
      }

      if (this.damagePct > 60) {
        const hoodZ = spec.frontAxleZ * 0.85;
        this._hoodWorld.set(
          this.pos.x + hoodZ * sinY,
          this.pos.y + Math.max(0.92, spec.height * 0.56),
          this.pos.z + hoodZ * cosY
        );
        this.effects.emitHoodSmoke(cdt, this._hoodWorld, this.damagePct);
      }
    }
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
    // Body pitches & rolls cleanly around wheel-hub height while tires stay flat on asphalt!
    this.vehicle.bodyGroup.rotation.set(this.bodyPitch, 0, this.bodyRoll);
  }

  updateCamera(camera: THREE.PerspectiveCamera, dt: number): void {
    const cdt = Math.min(dt, 0.05);
    const speedKmh = this.getSpeedKmh();
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const spec = this.vehicle.spec;

    // Decay realistic collision camera shake
    let shakeX = 0;
    let shakeY = 0;
    if (this.camShakeAmp > 0.004) {
      this.camShakePhase += cdt * 54;
      shakeX = Math.sin(this.camShakePhase * 1.13) * this.camShakeAmp;
      shakeY = Math.cos(this.camShakePhase * 1.57) * this.camShakeAmp * 0.72;
      this.camShakeAmp = Math.max(0, this.camShakeAmp - cdt * 2.4);
    } else {
      this.camShakeAmp = 0;
    }

    const targetFov = this.cameraMode === 'chase' ? 62 + Math.min(9.5, speedKmh * 0.068) + (this.isDrifting ? 2.5 : 0) : 64;
    if (Math.abs(camera.fov - targetFov) > 0.08) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, cdt * 4.8));
      camera.updateProjectionMatrix();
    }

    if (this.cameraMode === 'hood') {
      const fwdOffset = spec.length * 0.44;
      const eyeHeight = Math.max(1.18, spec.height * 0.78);
      const targetPos = new THREE.Vector3(
        this.pos.x + fx * fwdOffset + shakeX * 0.35,
        this.pos.y + eyeHeight + shakeY * 0.35,
        this.pos.z + fz * fwdOffset
      );
      const targetLook = new THREE.Vector3(this.pos.x + fx * 30, this.pos.y + eyeHeight - 0.30, this.pos.z + fz * 30);
      camera.position.copy(targetPos);
      camera.lookAt(targetLook);
      return;
    }

    let desiredPos: THREE.Vector3;
    let desiredLook: THREE.Vector3;

    if (this.cameraMode === 'free') {
      const dist = Math.max(6.8, spec.length * 1.55);
      const totalYaw = this.yaw + this.orbitYaw;
      desiredPos = new THREE.Vector3(
        this.pos.x + Math.sin(totalYaw) * Math.cos(this.orbitPitch) * dist,
        this.pos.y + spec.height * 0.7 + Math.sin(this.orbitPitch) * dist,
        this.pos.z + Math.cos(totalYaw) * Math.cos(this.orbitPitch) * dist
      );
      desiredLook = new THREE.Vector3(this.pos.x, this.pos.y + spec.height * 0.58, this.pos.z);
    } else {
      const camYaw = this.yaw + this.camYawLag;
      const cfx = -Math.sin(camYaw);
      const cfz = -Math.cos(camYaw);
      const basePull = Math.max(5.6, spec.length * 1.28);
      const baseHeight = Math.max(2.2, spec.height * 1.22 + 0.25);
      const pull = basePull + Math.min(1.9, speedKmh * 0.015);
      const height = baseHeight + Math.min(0.4, speedKmh * 0.003);
      desiredPos = new THREE.Vector3(this.pos.x - cfx * pull, this.pos.y + height, this.pos.z - cfz * pull);
      desiredLook = new THREE.Vector3(this.pos.x + fx * 13, this.pos.y + Math.max(1.15, spec.height * 0.68), this.pos.z + fz * 13);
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
    camera.position.set(this.camPos.x + shakeX, this.camPos.y + shakeY, this.camPos.z);
    camera.lookAt(this.camLook);
  }
}
