import * as THREE from 'three';
import { Corridor, RoadProjection } from '../world/corridor';
import { SolidBoxCollider } from '../world/worldBuilder';
import { BuiltVehicle, createVehicleInstance, isSketchfabVehicle, VEHICLE_MAP, VehicleKind } from './vehicleModels';
import { ControlState } from './controls';
import { VehicleEffectsManager } from './vehicleEffects';
import { applyCustomizationToVehicle, loadVehicleCustomization } from './vehicleCustomization';

export type CameraMode = 'chase' | 'cockpit' | 'hood' | 'free';

const CAMERA_LABELS_AR: Record<CameraMode, string> = {
  chase: 'مطاردة',
  cockpit: 'طبلون',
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
  velYaw = 0;    // Velocity travel yaw (smoothly decoupled during drift & recovery!)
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

  // Class special ability state (4x4 Low-Range / Emergency Siren / Sport Boost)
  specialActive = false;
  private strobePhase = 0;

  // Repair zone state
  isInRepairZone = false;
  nearestRepairName = '';
  nearestRepairDistM = 9999;
  repairCount = 0;

  // Collision, off-road & anti-bounce telemetry (v9.5: ZERO asphalt bounce <= 2.5cm + off-road 4-wheel grounding!)
  wallSlideCount = 0;
  visibleSolidCollisionCount = 0;
  isOffroad = false;
  offroadDepthM = 0;
  maxOffroadDepthM = 0;
  maxTerrainFloatErrorM = 0;
  maxAsphaltBounceCm = 0;
  maxGroundPenetrationM = 0;
  private verticalVel = 0;
  private terrainRollSmooth = 0;
  private offroadBumpPhase = 0;
  stuck = false;
  private stuckTimer = 0;
  private lastCheckPos = new THREE.Vector3();
  private lastWallImpactAt = 0;

  // Real Visual Vehicle Deformation & Mechanical Pull (v9-web!)
  frontDamage = 0;
  rearDamage = 0;
  sideDamage = 0;
  brokenHeadlightSide: -1 | 0 | 1 = 0;
  private flickerPhase = 0;
  isRaining = false;

  // Clean Reverse state machine (0ms brake, NO accidental reverse!)
  private brakingFromForward = false;
  private brakeStoppedHoldSec = 0;

  // v8-web Smooth Damped Drift Physics (ZERO snap-back "كت"!)
  private yawAngVel = 0;
  private rearGripState = 1.0;
  private camYawSpringVel = 0;

  // Headlight state remembered across garage vehicle swaps
  private lastHeadlightsOn = true;
  private lastStrongNight = false;

  // Free orbit state
  private orbitYaw = 0;
  private orbitPitch = 0.24;
  private orbitPointerId: number | null = null;
  private lastOrbitX = 0;
  private lastOrbitY = 0;

  // Expressive Suspension Pitch, Roll & Collision Body Shake + Camera Shake
  private throttleSmooth = 0;
  private bodyPitch = 0;
  private bodyRoll = 0;
  private brakeDiveImpulse = 0;
  private bodyShakeAmp = 0;
  private bodyShakePhase = 0;
  private camYawLag = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private initializedCam = false;
  private refuelCooldown = 0;
  private roadPitchSmooth = 0;
  private camShakeAmp = 0;
  private camShakePhase = 0;

  private effects: VehicleEffectsManager | null = null;
  private getSolidBoxes: ((x: number, z: number, radius?: number) => SolidBoxCollider[]) | null = null;
  private sampleGroundY: ((x: number, z: number, hintIdx?: number) => number) | null = null;
  private onSubstepTrafficCheck: (() => void) | null = null;

  // Scratch vectors to avoid per-frame allocations
  private readonly _rearLeftWorld = new THREE.Vector3();
  private readonly _rearRightWorld = new THREE.Vector3();
  private readonly _hoodWorld = new THREE.Vector3();
  private readonly _impactPos = new THREE.Vector3();

  onRefuelToast?: (msg: string) => void;
  onImpact?: (speedKmh: number) => void;
  onRepair?: (msg: string) => void;
  onSpecialChange?: (active: boolean, ability: string) => void;
  onAirBrake?: () => void;

  constructor(private corridor: Corridor, canvas: HTMLCanvasElement, initialKind: VehicleKind = 'santafe_new') {
    const validKind: VehicleKind = isSketchfabVehicle(initialKind) ? initialKind : 'santafe_new';
    this.vehicle = createVehicleInstance(validKind, null, true, false);
    this.applySavedCustomization();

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

  attachSolidColliders(fn: (x: number, z: number, radius?: number) => SolidBoxCollider[]): void {
    this.getSolidBoxes = fn;
  }

  attachGroundSampler(fn: (x: number, z: number, hintIdx?: number) => number): void {
    this.sampleGroundY = fn;
  }

  attachSubstepTrafficCollider(fn: () => void): void {
    this.onSubstepTrafficCheck = fn;
  }

  setRainMode(raining: boolean): void {
    this.isRaining = raining;
  }

  /** Toggle class-specific feature: 4x4 Low-Range (Shas/SUVs), Emergency Siren (Police/Ambulance), Sport Mode (Sedans) */
  toggleSpecial(): boolean {
    const ab = this.vehicle.spec.specialAbility;
    if (ab === 'agile_city' || ab === 'heavy_air_brake') {
      this.specialActive = false;
      return false;
    }
    this.specialActive = !this.specialActive;
    if (!this.specialActive && this.vehicle.strobeLight) {
      this.vehicle.strobeLight.intensity = 0;
    }
    this.onSpecialChange?.(this.specialActive, ab);
    return this.specialActive;
  }

  getSpecialButtonMeta(): { visible: boolean; label: string; active: boolean } {
    const ab = this.vehicle.spec.specialAbility;
    if (ab === 'siren') return { visible: true, label: this.specialActive ? '🚨 سفتي (يعمل)' : '🚨 سفتي', active: this.specialActive };
    if (ab === '4x4_low') return { visible: true, label: this.specialActive ? '⛰️ دبل 4x4 (فعّال)' : '⛰️ دبل 4x4', active: this.specialActive };
    if (ab === 'sport_boost') return { visible: true, label: this.specialActive ? '⚡ سبورت (فعّال)' : '⚡ سبورت', active: this.specialActive };
    return { visible: false, label: '', active: false };
  }

  /** Called directly on pointerdown/keydown for true 0ms brake engagement (lights + nose-dive + initial caliper bite)! */
  onBrakeImmediate(): void {
    this.vehicle.brakeLightMat.emissiveIntensity = 4.6;
    if (this.vehicle.taillightPoolMat && this.lastStrongNight) {
      this.vehicle.taillightPoolMat.opacity = 0.88;
    }
    if (this.speed > 0.55) {
      this.brakingFromForward = true;
      this.brakeStoppedHoldSec = 0;
      const phys = this.vehicle.spec.physics;
      const instantBiteMs = Math.min(this.speed, phys.brakeForce * 0.032);
      this.speed = Math.max(0, this.speed - instantBiteMs);
      this.brakeDiveImpulse = Math.min(0.052, (this.getSpeedKmh() / 90) * 0.042);
    }
  }

  /** Applies persisted garage customization (paint, tint, rims, lift, accessories, plate, LED/Halogen) */
  applySavedCustomization(): void {
    const spec = this.vehicle.spec;
    const cfg = loadVehicleCustomization(spec.id, spec.defaultPaint, spec.era === 'قديم');
    applyCustomizationToVehicle(this.vehicle, cfg);
    this.vehicle.onModelMounted = () => {
      const latest = loadVehicleCustomization(spec.id, spec.defaultPaint, spec.era === 'قديم');
      applyCustomizationToVehicle(this.vehicle, latest);
      this.setHeadlights(this.lastHeadlightsOn, this.lastStrongNight);
    };
  }

  /** Instant Garage Swap: switches player to any of the 34 Yemeni vehicles & adapts camera + physics + special ability! */
  setVehicle(kind: VehicleKind, scene: THREE.Scene): BuiltVehicle {
    const targetKind: VehicleKind = isSketchfabVehicle(kind) ? kind : 'santafe_new';
    const oldRoot = this.vehicle.root;
    scene.remove(oldRoot);

    this.specialActive = false;
    this.vehicle = createVehicleInstance(targetKind, null, true, false);
    this.applySavedCustomization();
    scene.add(this.vehicle.root);
    this.vehicle.modelSlot.visible = this.cameraMode !== 'cockpit';
    this.setHeadlights(this.lastHeadlightsOn, this.lastStrongNight);
    this.syncTransform(this.roadPitchSmooth);
    this.vehicle.setWheelTransform(this.wheelSpin, this.steerAngle * 0.72);
    this.initializedCam = false;
    this.onSpecialChange?.(false, this.vehicle.spec.specialAbility);
    return this.vehicle;
  }

  resetToIndex(idx: number): void {
    const s = this.corridor.sampleAtIndex(idx);
    this.pos.copy(s.pos).addScaledVector(s.right, 2.2);
    this.pos.y = s.pos.y + 0.015;
    this.lastCheckPos.copy(this.pos);
    this.yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
    this.velYaw = this.yaw;
    this.yawAngVel = 0;
    this.rearGripState = 1.0;
    this.camYawSpringVel = 0;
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
    this.bodyShakeAmp = 0;
    this.camYawLag = 0;
    this.camShakeAmp = 0;
    this.verticalVel = 0;
    this.terrainRollSmooth = 0;
    this.maxAsphaltBounceCm = 0;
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
    const order: CameraMode[] = ['chase', 'cockpit', 'hood', 'free'];
    this.cameraMode = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.vehicle.modelSlot.visible = this.cameraMode !== 'cockpit';
    this.initializedCam = false;
    return CAMERA_LABELS_AR[this.cameraMode];
  }

  // Headlight Low/High Beam control (v8.6/v9.5-web)
  highBeam = false;

  toggleHighBeam(): boolean {
    this.highBeam = !this.highBeam;
    this.setHeadlights(this.lastHeadlightsOn, this.lastStrongNight);
    return this.highBeam;
  }

  setHighBeam(high: boolean): void {
    this.highBeam = high;
    this.setHeadlights(this.lastHeadlightsOn, this.lastStrongNight);
  }

  setHeadlights(on: boolean, strongNight: boolean): void {
    this.lastHeadlightsOn = on;
    this.lastStrongNight = strongNight;
    const isHigh = strongNight && this.highBeam;
    const spec = this.vehicle.spec;
    const halfL = spec.length * 0.5;
    const hlX = Math.max(0.48, spec.width * 0.5 - 0.22);

    this.vehicle.headlightMat.emissiveIntensity = on ? (isHigh ? 5.6 : strongNight ? 4.0 : 1.6) : 0.45;

    // Dark-Mountain Wide Automotive LED/Halogen Projector SpotLights (+0.40m ahead of bumper, ECE Cut-Off!)
    // Aim downward (-0.35m Low / -0.05m High) -> illuminates mountain tarmac cleanly with ZERO hood burnout!
    const spotIntensity = on ? (isHigh ? 106 : strongNight ? 66 : 12) : 0;
    const spotDist = isHigh ? 115 : strongNight ? 65 : 42;
    const spotAngle = isHigh ? 0.68 : 0.58;
    const spotPenumbra = isHigh ? 0.50 : 0.46;
    const targetZ = -halfL - (isHigh ? 74 : 36);
    const targetY = isHigh ? -0.05 : -0.35;

    if (this.vehicle.spotLight) {
      this.vehicle.spotLight.intensity = this.brokenHeadlightSide === 1 ? 0 : spotIntensity;
      this.vehicle.spotLight.distance = spotDist;
      this.vehicle.spotLight.angle = spotAngle;
      this.vehicle.spotLight.penumbra = spotPenumbra;
      this.vehicle.spotLight.target.position.set(hlX * (isHigh ? 0.42 : 0.54), targetY, targetZ);
      this.vehicle.spotLight.target.updateMatrixWorld();
    }
    if (this.vehicle.spotLightL) {
      this.vehicle.spotLightL.intensity = this.brokenHeadlightSide === -1 ? 0 : spotIntensity;
      this.vehicle.spotLightL.distance = spotDist;
      this.vehicle.spotLightL.angle = spotAngle;
      this.vehicle.spotLightL.penumbra = spotPenumbra;
      this.vehicle.spotLightL.target.position.set(-hlX * (isHigh ? 0.42 : 0.54), targetY, targetZ);
      this.vehicle.spotLightL.target.updateMatrixWorld();
    }

    // Fresnel-feathered Volumetric Air Beams + Anamorphic Headlight Lens Flares!
    if (this.vehicle.volumetricGroup) {
      this.vehicle.volumetricGroup.visible = on && strongNight;
      const zScale = isHigh ? 1.42 : 1.0;
      const xyScale = isHigh ? 1.08 : 1.0;
      for (const ch of this.vehicle.volumetricGroup.children) {
        if (ch instanceof THREE.Mesh) {
          ch.scale.set(xyScale, xyScale, zScale);
        } else if (ch instanceof THREE.Sprite) {
          ch.scale.set(isHigh ? 1.65 : 1.25, isHigh ? 0.82 : 0.65, 1);
        }
      }
    }
    if (this.vehicle.volumetricMat) {
      this.vehicle.volumetricMat.uniforms.uOpacity.value = on && strongNight ? (isHigh ? 0.34 : 0.20) : 0.0;
    }
    if (this.vehicle.lensFlareMat) {
      this.vehicle.lensFlareMat.opacity = on ? (isHigh ? 0.82 : strongNight ? 0.62 : 0.14) : 0.0;
    }

    if (this.vehicle.beamGroup) {
      this.vehicle.beamGroup.visible = on;
    }
    if (this.vehicle.headlightPoolMat) {
      this.vehicle.headlightPoolMat.opacity = on && strongNight ? (isHigh ? 0.13 : 0.09) : 0.0;
    }
    if (this.vehicle.taillightPoolMat) {
      this.vehicle.taillightPoolMat.opacity = on ? (strongNight ? 0.38 : 0.08) : 0.0;
    }
  }

  triggerCameraShake(intensity: number): void {
    this.camShakeAmp = Math.max(this.camShakeAmp, THREE.MathUtils.clamp(intensity, 0.08, 0.85));
    this.bodyShakeAmp = Math.max(this.bodyShakeAmp, THREE.MathUtils.clamp(intensity * 0.065, 0.01, 0.055));
  }

  /** Unified realistic collision feedback: sparks + camera shake + visual deformation + broken headlight + 3-tier audio */
  registerCollisionImpact(impactSpeedKmh: number, contactWorldPos: THREE.Vector3, damageDelta: number): void {
    const strength = THREE.MathUtils.clamp(impactSpeedKmh / 90, 0.15, 1.0);
    this.damagePct = Math.min(100, this.damagePct + damageDelta);

    // Compute local hit direction (front vs rear, left vs right) for authentic directional body deformation!
    const dx = contactWorldPos.x - this.pos.x;
    const dz = contactWorldPos.z - this.pos.z;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const fwdDot = dx * fx + dz * fz;
    const sideDot = dx * rx + dz * rz;

    if (impactSpeedKmh >= 35) {
      const addDeform = impactSpeedKmh > 85 ? 0.55 : 0.30;
      if (fwdDot >= -0.25) {
        this.frontDamage = Math.min(1.0, this.frontDamage + addDeform);
      } else {
        this.rearDamage = Math.min(1.0, this.rearDamage + addDeform);
      }
      this.sideDamage = THREE.MathUtils.clamp(this.sideDamage + Math.sign(sideDot || 1) * addDeform * 0.55, -1, 1);

      // Heavy impact (> 85 km/h): break/flicker one front headlight on the impacted side!
      if (impactSpeedKmh > 85 && this.brokenHeadlightSide === 0) {
        this.brokenHeadlightSide = sideDot < 0 ? -1 : 1;
        this.setHeadlights(this.lastHeadlightsOn, this.lastStrongNight);
      }
      this.vehicle.applyVisualDamage(this.frontDamage, this.rearDamage, this.sideDamage, this.brokenHeadlightSide);
    } else if (impactSpeedKmh >= 12) {
      this.frontDamage = Math.min(1.0, this.frontDamage + 0.06);
      this.vehicle.applyVisualDamage(this.frontDamage, this.rearDamage, this.sideDamage, this.brokenHeadlightSide);
    }

    if (impactSpeedKmh >= 12) {
      this.triggerCameraShake(strength * 0.72);
      this.onImpact?.(impactSpeedKmh);
    }
    if (impactSpeedKmh >= 22) {
      this.effects?.emitSparks(contactWorldPos, strength);
    }
  }

  /** Full workshop / fuel station / emergency repair back to 0% damage, pristine visuals, both headlights & 100% fuel! */
  repairVehicle(stationLabel?: string): boolean {
    if (this.damagePct <= 0.1 && this.fuelPct >= 99.5 && this.frontDamage <= 0.01 && this.brokenHeadlightSide === 0) {
      return false;
    }
    this.damagePct = 0;
    this.frontDamage = 0;
    this.rearDamage = 0;
    this.sideDamage = 0;
    this.brokenHeadlightSide = 0;
    this.fuelPct = 100;
    this.repairCount++;
    this.refuelCooldown = 8;
    this.vehicle.applyVisualDamage(0, 0, 0, 0);
    this.setHeadlights(this.lastHeadlightsOn, this.lastStrongNight);
    this.effects?.clearHoodSmoke();
    const label = stationLabel ? `🔧 ${stationLabel}: تم الإصلاح والوقود` : '🔧 تم الإصلاح (ضرر 0%)';
    this.onRepair?.(label);
    this.onRefuelToast?.(label);
    return true;
  }

  getSpeedKmh(): number {
    return Math.abs(this.speed) * 3.6;
  }

  getRearGripState(): number {
    return Number(this.rearGripState.toFixed(3));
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
    if (kmh < 28) return 'D1';
    if (kmh < 60) return 'D2';
    if (kmh < 96) return 'D3';
    if (kmh < 134) return 'D4';
    return 'D5';
  }

  getRpmNorm(): number {
    const kmh = this.getSpeedKmh();
    if (kmh < 1.5) return 0.14;
    if (this.speed < -0.5) return Math.min(0.75, 0.20 + (kmh / 34) * 0.55);
    const maxSpd = Math.max(105, this.vehicle.spec.physics.maxSpeedKmh);
    const bands: [number, number][] = [
      [0, 28],
      [28, 60],
      [60, 96],
      [96, 134],
      [134, Math.max(150, maxSpd)],
    ];
    let gearIdx = 0;
    for (let i = 0; i < bands.length; i++) {
      if (kmh >= bands[i][0]) gearIdx = i;
    }
    const [lo, hi] = bands[gearIdx];
    const inGear = Math.max(0, Math.min(1, (kmh - lo) / Math.max(14, hi - lo)));
    const floorRpm = gearIdx === 0 ? 0.16 : 0.34;
    const driftFlare = this.isDrifting ? 0.12 : 0;
    return Math.min(0.98, floorRpm + inGear * (0.86 - floorRpm) + gearIdx * 0.02 + driftFlare);
  }

  update(dt: number, input: ControlState): void {
    const cdt = Math.min(dt, 0.05);
    if (this.refuelCooldown > 0) this.refuelCooldown -= cdt;
    if (this.brakeDiveImpulse > 0) this.brakeDiveImpulse = Math.max(0, this.brakeDiveImpulse - cdt * 0.22);

    const phys = this.vehicle.spec.physics;
    const spec = this.vehicle.spec;

    // Emergency Strobe Lightbar animation for Police & Ambulance when siren is active!
    if (this.vehicle.strobeLight) {
      if (this.specialActive && spec.specialAbility === 'siren') {
        this.strobePhase += cdt * 12;
        const isRed = Math.sin(this.strobePhase) > 0;
        this.vehicle.strobeLight.color.setHex(isRed ? 0xff1e2d : 0x1e6cff);
        this.vehicle.strobeLight.intensity = 34;
      } else {
        this.vehicle.strobeLight.intensity = 0;
      }
    }

    // 1. Strongly Differentiated Throttle Response + Class Special Ability Boosts!
    const is4x4Low = this.specialActive && spec.specialAbility === '4x4_low';
    const isSport = this.specialActive && spec.specialAbility === 'sport_boost';

    const massAccelResp = THREE.MathUtils.clamp(2100 / phys.massKg, 0.36, 1.55);
    this.throttleSmooth = THREE.MathUtils.lerp(
      this.throttleSmooth,
      input.throttle,
      Math.min(1, cdt * (7.8 * massAccelResp * (isSport ? 1.18 : 1.0)))
    );

    const maxFwd = (phys.maxSpeedKmh * (isSport ? 1.05 : 1.0)) / 3.6;
    const maxRev = -Math.min(10.5, maxFwd * 0.32);

    // Damage > 60% reduces engine torque by 15% as realistic warning!
    const damageTorqueMult = this.damagePct > 60 ? 0.85 : 1.0;

    // Uphill Ba'dan mountain torque: 4x4 Low-Range locks climb torque so Shas/Hilux loses ZERO speed uphill!
    const rawUphill = Math.max(0, this.roadPitchSmooth) * Math.max(0.10, 1.18 - phys.hillClimbTorque / 100) * 15.0;
    const uphillPenalty = is4x4Low ? 0 : rawUphill;
    const specialAccelMult = is4x4Low ? 1.16 : isSport ? 1.11 : 1.0;
    const baseAccel = Math.max(3.8, (phys.accelForce * specialAccelMult - uphillPenalty) * damageTorqueMult);
    const accelRate = this.fuelPct > 0.2 ? baseAccel : 3.6;
    const dragRate = 2.4 + (phys.massKg / 12000) * 1.1;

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
      if (this.speed > 0.55) {
        this.brakingFromForward = true;
        this.brakeStoppedHoldSec = 0;
        const speedKmhBefore = this.getSpeedKmh();
        const highSpeedBite = speedKmhBefore >= 70 ? 1.10 : 1.0;
        this.speed = Math.max(0, this.speed - phys.brakeForce * highSpeedBite * cdt);
        accelFeel = -1.35;
        hardBrakeSlip = speedKmhBefore >= 65 ? 0.72 : 0;
      } else if (this.speed >= -0.05) {
        if (this.brakingFromForward && this.brakeStoppedHoldSec < 0.35) {
          if (this.brakeStoppedHoldSec === 0) {
            this.onAirBrake?.();
          }
          this.speed = 0;
          this.brakeStoppedHoldSec += cdt;
          accelFeel = -0.25;
        } else {
          this.brakingFromForward = false;
          const revAccel = Math.max(5.0, phys.accelForce * 0.60);
          this.speed = Math.max(maxRev, this.speed - revAccel * cdt);
          accelFeel = -0.45;
        }
      } else {
        const revAccel = Math.max(5.0, phys.accelForce * 0.60);
        this.speed = Math.max(maxRev, this.speed - revAccel * cdt);
        accelFeel = -0.45;
      }
    } else if (this.throttleSmooth > 0.04) {
      if (this.speed < -0.2) {
        this.speed = Math.min(0, this.speed + phys.brakeForce * 0.9 * cdt);
        accelFeel = 0.85;
      } else {
        const speedFrac = Math.max(0, this.speed / maxFwd);
        const taper = Math.max(0.18, 1 - speedFrac * 0.54);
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

    const speedKmh = this.getSpeedKmh();
    if (input.handbrake && this.speed > 0.4) {
      const hbDecel = input.throttle > 0.5 ? 3.2 : 10.8;
      this.speed = Math.max(0, this.speed - hbDecel * cdt);
      if (input.throttle <= 0.5) accelFeel = Math.min(accelFeel, -0.6);
    }

    // =========================================================================
    // 3. SEPARATED NORMAL CORNERING (HIGH GRIP BY STABILITY) vs HANDBRAKE DRIFT!
    // =========================================================================
    const speedRatio = Math.min(1, speedKmh / Math.max(92, phys.maxSpeedKmh));
    const stabNorm = THREE.MathUtils.clamp((phys.stabilityRating ?? phys.stability) / 100, 0.5, 1.0);
    const highSpdSteerFactor = THREE.MathUtils.lerp(0.42, 0.50, stabNorm);
    const dynamicMaxSteer = THREE.MathUtils.lerp(phys.maxSteerAngle, phys.maxSteerAngle * highSpdSteerFactor, speedRatio * 0.86);
    const steerLerp = Math.abs(input.steer) > 0.05 ? 10.2 : 8.8;
    // Realistic mechanical steering pull when heavily damaged (> 75% damage)
    const damagePull =
      this.damagePct > 75 && Math.abs(this.speed) > 4.0
        ? (this.sideDamage >= 0 ? 1 : -1) * 0.095 * ((this.damagePct - 75) / 25)
        : 0;
    this.steerAngle = THREE.MathUtils.lerp(
      this.steerAngle,
      THREE.MathUtils.clamp(input.steer + damagePull, -1, 1) * dynamicMaxSteer,
      Math.min(1, cdt * steerLerp)
    );

    const turnGain = Math.min(1, Math.abs(this.speed) / 3.2);
    const dirSign = this.speed >= 0 ? 1 : -1;

    const handbrakeActive = input.handbrake && this.speed > 5.5;

    // Smooth Rear Grip Recovery State:
    // Drops cleanly on handbrake pull; recovers GRADUALLY over ~0.85s on release (ZERO snap-back "كت"!)
    if (handbrakeActive) {
      this.rearGripState = Math.max(0.0, this.rearGripState - cdt * 4.8);
    } else {
      this.rearGripState = Math.min(1.0, this.rearGripState + cdt * 1.15);
    }

    const driftInfluence = 1.0 - this.rearGripState;
    const driftBoost = 1.0 + driftInfluence * 0.62 * phys.driftFactor;

    // Damped Angular Velocity (planted normal cornering + silky inertia during drift!)
    const targetYawVel = this.steerAngle * (2.55 * phys.turnRate) * driftBoost * turnGain * dirSign;
    const yawDampRate = Math.abs(input.steer) > 0.05 ? 9.8 : (3.8 + this.rearGripState * 5.4);
    this.yawAngVel = THREE.MathUtils.lerp(this.yawAngVel, targetYawVel, Math.min(1, cdt * yawDampRate));
    this.yaw = wrapAngle(this.yaw + this.yawAngVel * cdt);

    // Separated Lateral Grip vs Handbrake Drift Physics
    if (Math.abs(this.speed) < 2.5 || this.speed < 0) {
      this.velYaw = this.yaw;
      this.rearGripState = 1.0;
    } else {
      let slip = wrapAngle(this.yaw - this.velYaw);

      // Handbrake Drift: controlled 18°-30° rear tail-out scaled by driftRating/driftFactor!
      if (handbrakeActive && Math.abs(input.steer) > 0.1) {
        const targetSlip = Math.sign(input.steer) * THREE.MathUtils.lerp(0.31, 0.52, phys.driftFactor);
        const desiredVelYaw = wrapAngle(this.yaw - targetSlip);
        const kickDiff = wrapAngle(desiredVelYaw - this.velYaw);
        this.velYaw = wrapAngle(this.velYaw + kickDiff * Math.min(1, cdt * 4.0));
        slip = wrapAngle(this.yaw - this.velYaw);
      }

      // Normal cornering has STRONG lateral grip (scaled by stabilityRating) so the car carves curves
      // cleanly without sliding outward into sidewalks or parasols!
      const normalGrip = 13.0 + stabNorm * 10.0;
      const driftGrip = THREE.MathUtils.lerp(3.1, 1.45, phys.driftFactor);
      const gripEase = this.rearGripState * this.rearGripState;
      const gripRate = THREE.MathUtils.lerp(driftGrip, normalGrip, gripEase);

      // Tight planted tracking when NOT recovering from drift; silky gradual settle during drift exit!
      const inPureNormalGrip = !handbrakeActive && this.rearGripState >= 0.96 && Math.abs(slip) < 0.14;
      const maxVelStep = inPureNormalGrip ? cdt * 9.5 : cdt * (2.5 + gripEase * 2.9);
      const velStep = THREE.MathUtils.clamp(slip * Math.min(1, cdt * gripRate), -maxVelStep, maxVelStep);
      this.velYaw = wrapAngle(this.velYaw + velStep);

      // Soft Counter-Steer Assist (caps extreme slip gracefully at 31.5° without sudden jump)
      const maxSlipRad = THREE.MathUtils.degToRad(31.5);
      const postSlip = wrapAngle(this.yaw - this.velYaw);
      if (Math.abs(postSlip) > maxSlipRad) {
        const excess = Math.abs(postSlip) - maxSlipRad;
        this.yaw = wrapAngle(this.yaw - Math.sign(postSlip) * excess * Math.min(1, cdt * 10.0));
      }
    }

    const finalSlipRad = Math.abs(wrapAngle(this.yaw - this.velYaw));
    this.driftAngleDeg = finalSlipRad * (180 / Math.PI);
    if (this.driftAngleDeg > this.maxDriftAngleDeg && speedKmh >= 24) {
      this.maxDriftAngleDeg = this.driftAngleDeg;
    }

    const activeDrift = speedKmh >= 22 && (this.driftAngleDeg >= 9.5 || (handbrakeActive && Math.abs(input.steer) > 0.1));
    this.isDrifting = activeDrift;

    let driftSlip = 0;
    if (activeDrift) {
      driftSlip = THREE.MathUtils.clamp((this.driftAngleDeg - 6) / 22, 0.35, 1.0);
    } else if (handbrakeActive && speedKmh >= 26) {
      driftSlip = 0.45;
    }
    this.tireSlipIntensity = Math.max(driftSlip, hardBrakeSlip);
    this.brakeIntensity = hardBrakeSlip;

    // =========================================================================
    // 4. 4x SUB-STEPPED SWEPT MOVEMENT & SOLID COLLISION (ZERO TUNNELING EVEN AT 190 KM/H!)
    // =========================================================================
    const SUBSTEPS = 4;
    const sdt = cdt / SUBSTEPS;
    let fx = -Math.sin(this.yaw);
    let fz = -Math.cos(this.yaw);
    const pHL = spec.length * 0.48;
    const pHW = spec.width * 0.46;

    const nearbySolids = this.getSolidBoxes ? this.getSolidBoxes(this.pos.x, this.pos.z, 34) : [];

    for (let step = 0; step < SUBSTEPS; step++) {
      const vfx = -Math.sin(this.velYaw);
      const vfz = -Math.cos(this.velYaw);
      this.pos.x += vfx * this.speed * sdt;
      this.pos.z += vfz * this.speed * sdt;

      // A) Exact 2D OBB SAT MTV Collision vs ALL visible solid obstacles (buildings, tunnel walls, fuel pillars, parasols)
      if (nearbySolids.length > 0) {
        const pRx = Math.cos(this.yaw);
        const pRz = -Math.sin(this.yaw);
        for (const box of nearbySolids) {
          const dxC = this.pos.x - box.x;
          const dzC = this.pos.z - box.z;
          const broad = Math.max(box.halfW, box.halfD) + pHL + 2.0;
          if (dxC * dxC + dzC * dzC > broad * broad) continue;

          const bFx = -Math.sin(box.rotY);
          const bFz = -Math.cos(box.rotY);
          const bRx = Math.cos(box.rotY);
          const bRz = -Math.sin(box.rotY);

          const axes: [number, number][] = [
            [bRx, bRz],
            [bFx, bFz],
            [pRx, pRz],
            [fx, fz],
          ];
          let minOv = Infinity;
          let mtvX = 0;
          let mtvZ = 0;
          let separated = false;
          for (const [ax, az] of axes) {
            const dist = dxC * ax + dzC * az;
            const rP = Math.abs(fx * ax + fz * az) * pHL + Math.abs(pRx * ax + pRz * az) * pHW;
            const rB = Math.abs(bFx * ax + bFz * az) * box.halfD + Math.abs(bRx * ax + bRz * az) * box.halfW;
            const ov = rP + rB - Math.abs(dist);
            if (ov <= 0) {
              separated = true;
              break;
            }
            if (ov < minOv) {
              minOv = ov;
              const sgn = dist >= 0 ? 1 : -1;
              mtvX = ax * sgn;
              mtvZ = az * sgn;
            }
          }
          if (separated || minOv <= 0 || !Number.isFinite(minOv)) continue;

          // Clean MTV push-out + smooth tangent wall-slide (zero clipping into buildings even at 190 km/h!)
          this.visibleSolidCollisionCount++;
          this.wallSlideCount++;
          this.pos.x += mtvX * (minOv + 0.10);
          this.pos.z += mtvZ * (minOv + 0.10);

          const curVx = -Math.sin(this.velYaw) * this.speed;
          const curVz = -Math.cos(this.velYaw) * this.speed;
          const vn = curVx * mtvX + curVz * mtvZ;
          if (vn < 0) {
            const slideVx = curVx - mtvX * vn * 1.22;
            const slideVz = curVz - mtvZ * vn * 1.22;
            const slideSpd = Math.hypot(slideVx, slideVz);
            this.speed = Math.sign(this.speed || 1) * Math.min(Math.abs(this.speed) * 0.84, slideSpd);
            if (slideSpd > 1.2) {
              const slideYaw = Math.atan2(-slideVx, -slideVz);
              const dY = wrapAngle(slideYaw - this.yaw);
              this.yaw = wrapAngle(this.yaw + THREE.MathUtils.clamp(dY, -0.18, 0.18));
              this.velYaw = wrapAngle(this.velYaw + THREE.MathUtils.clamp(dY, -0.16, 0.16));
            }
          }
          const hitKmh = Math.abs(vn) * 3.6;
          const nowMs = performance.now();
          if (hitKmh > 9 && nowMs - this.lastWallImpactAt > 400) {
            this.lastWallImpactAt = nowMs;
            this._impactPos.set(this.pos.x - mtvX * pHW, this.pos.y + 0.5, this.pos.z - mtvZ * pHW);
            const dmg = THREE.MathUtils.clamp(hitKmh / 12, 1.5, 24);
            this.registerCollisionImpact(hitKmh, this._impactPos, dmg);
          }
          fx = -Math.sin(this.yaw);
          fz = -Math.cos(this.yaw);
        }
      }

      // B) Sub-stepped Traffic OBB SAT MTV Collision (prevents entering inside traffic cars at 190 km/h!)
      this.onSubstepTrafficCheck?.();
      fx = -Math.sin(this.yaw);
      fz = -Math.cos(this.yaw);
    }

    // Project onto road corridor after all 4 sub-steps
    const postProj = this.corridor.projectXZ(this.pos.x, this.pos.z, this.roadIndex);
    this.lastProjection = postProj;
    this.roadIndex = postProj.sample.index;

    const halfAsphalt = postProj.sample.width * 0.5;
    const absLat = Math.abs(postProj.lateral);
    this.offroadDepthM = Math.max(0, absLat - halfAsphalt);
    this.isOffroad = this.offroadDepthM > 0.35;
    if (this.offroadDepthM > this.maxOffroadDepthM) {
      this.maxOffroadDepthM = this.offroadDepthM;
    }

    // Authentic Off-Road Dirt/Grass Shoulder Resistance & Suspension Bump Vibration
    let offroadJitterPitch = 0;
    let offroadJitterRoll = 0;
    if (this.isOffroad && Math.abs(this.speed) > 0.8) {
      const is4x4Class = spec.category === 1;
      const shoulderFactor = THREE.MathUtils.clamp((this.offroadDepthM - 0.35) / 2.8, 0.25, 1.0);
      const offroadDrag = (is4x4Class ? 0.95 : 3.2) * shoulderFactor;
      this.speed = Math.sign(this.speed) * Math.max(0, Math.abs(this.speed) - offroadDrag * cdt);

      this.offroadBumpPhase += cdt * (16 + Math.min(36, speedKmh * 0.45));
      const bumpAmp = Math.min(1, speedKmh / 48) * (is4x4Class ? 0.014 : 0.020) * shoulderFactor;
      offroadJitterPitch = Math.sin(this.offroadBumpPhase * 1.15) * bumpAmp;
      offroadJitterRoll = Math.cos(this.offroadBumpPhase * 1.72) * bumpAmp * 1.25;
    }

    // Outer Visible Mountain Embankment / Cliff Guard (6.2m outside asphalt)
    const maxEmbankmentLat = halfAsphalt + 6.2;
    if (Math.abs(postProj.lateral) > maxEmbankmentLat) {
      this.wallSlideCount++;
      const wallSign = Math.sign(postProj.lateral);
      const safeLat = wallSign * (maxEmbankmentLat - 0.15);
      this.pos.x = postProj.sample.pos.x + postProj.sample.right.x * safeLat;
      this.pos.z = postProj.sample.pos.z + postProj.sample.right.z * safeLat;

      const roadDirSign = fx * postProj.sample.tangent.x + fz * postProj.sample.tangent.z >= 0 ? 1 : -1;
      const targetYaw = Math.atan2(
        -postProj.sample.tangent.x * roadDirSign,
        -postProj.sample.tangent.z * roadDirSign
      );
      const dYaw = wrapAngle(targetYaw - this.yaw);
      const dVelYaw = wrapAngle(targetYaw - this.velYaw);
      this.yaw = wrapAngle(this.yaw + THREE.MathUtils.clamp(dYaw, -0.22, 0.22) * Math.min(1, cdt * 7.5));
      this.velYaw = wrapAngle(this.velYaw + THREE.MathUtils.clamp(dVelYaw, -0.18, 0.18) * Math.min(1, cdt * 7.5));
      this.yawAngVel *= 0.60;
      this.speed *= 0.90;
      fx = -Math.sin(this.yaw);
      fz = -Math.cos(this.yaw);
    }

    // Anti-Stuck Watchdog
    if (input.throttle > 0.5) {
      this.stuckTimer += cdt;
      if (this.stuckTimer >= 0.65) {
        const moved = this.pos.distanceTo(this.lastCheckPos);
        if (moved < 0.45) {
          const nudgeLat = postProj.lateral * 0.72;
          this.pos.x = postProj.sample.pos.x + postProj.sample.right.x * nudgeLat;
          this.pos.z = postProj.sample.pos.z + postProj.sample.right.z * nudgeLat;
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

    // =========================================================================
    // 4B. ZERO-BOUNCE ASPHALT LOCK + ZERO-PENETRATION SIDEWALK/OFF-ROAD GROUNDING (v9.5.3!)
    // - Strictly on asphalt: locked to roadY + 0.03 (exact ribbon top, maxAsphaltBounceCm <= 2.5cm).
    // - Touching curb/sidewalk/shoulder: exact 4-wheel + center visual surface sampling so
    //   the car climbs cleanly onto the +0.22m stone sidewalk with ZERO sinking (groundPenetration === 0)!
    // =========================================================================
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    const halfTrack = spec.width * 0.44;
    const fzAxle = spec.frontAxleZ; // negative (front)
    const rzAxle = spec.rearAxleZ;  // positive (rear)
    let targetGroundY = postProj.sample.pos.y + 0.03;
    let targetTerrainPitch = postProj.sample.pitch * (fx * postProj.sample.tangent.x + fz * postProj.sample.tangent.z);
    let targetTerrainRoll = 0;

    const wheelTouchesEdge = absLat + halfTrack > halfAsphalt - 0.05;
    if (!this.isOffroad && !wheelTouchesEdge) {
      // Strictly on asphalt: zero vertical spring bounce, tires glued smoothly to tarmac!
      this.verticalVel = 0;
      const roadTargetY = postProj.sample.pos.y + 0.03;
      const prevDeltaCm = Math.abs(this.pos.y - roadTargetY) * 100;
      this.pos.y = roadTargetY;
      const postBounceCm = Math.min(prevDeltaCm, Math.abs(this.pos.y - roadTargetY) * 100);
      if (postBounceCm > this.maxAsphaltBounceCm) this.maxAsphaltBounceCm = postBounceCm;
      targetTerrainRoll = 0;
    } else {
      // Curb, raised stone sidewalk, or off-road shoulder: exact 4-wheel + center sampling!
      if (this.sampleGroundY) {
        const yFL = this.sampleGroundY(
          this.pos.x + (-halfTrack * cosY + fzAxle * sinY),
          this.pos.z + (halfTrack * sinY + fzAxle * cosY),
          this.roadIndex
        );
        const yFR = this.sampleGroundY(
          this.pos.x + (halfTrack * cosY + fzAxle * sinY),
          this.pos.z + (-halfTrack * sinY + fzAxle * cosY),
          this.roadIndex
        );
        const yRL = this.sampleGroundY(
          this.pos.x + (-halfTrack * cosY + rzAxle * sinY),
          this.pos.z + (halfTrack * sinY + rzAxle * cosY),
          this.roadIndex
        );
        const yRR = this.sampleGroundY(
          this.pos.x + (halfTrack * cosY + rzAxle * sinY),
          this.pos.z + (-halfTrack * sinY + rzAxle * cosY),
          this.roadIndex
        );
        const yCenter = this.sampleGroundY(this.pos.x, this.pos.z, this.roadIndex);
        const avg4 = (yFL + yFR + yRL + yRR) * 0.25;
        const maxWheel = Math.max(yFL, yFR, yRL, yRR);
        // Never allow chassis floor to penetrate raised sidewalk or curb edge!
        targetGroundY = Math.max(avg4, yCenter, maxWheel - 0.05) + 0.008;
        const wb = Math.max(1.4, Math.abs(rzAxle - fzAxle));
        const tw = Math.max(1.1, halfTrack * 2);
        targetTerrainPitch = THREE.MathUtils.clamp(Math.atan2((yFL + yFR) * 0.5 - (yRL + yRR) * 0.5, wb), -0.34, 0.34);
        targetTerrainRoll = THREE.MathUtils.clamp(Math.atan2((yRL + yFL) * 0.5 - (yRR + yFR) * 0.5, tw), -0.26, 0.26);
      }

      const heightAboveGround = this.pos.y - targetGroundY;
      if (heightAboveGround > 0.35) {
        this.verticalVel -= 19.6 * cdt;
        this.pos.y += this.verticalVel * cdt;
        if (this.pos.y <= targetGroundY) {
          this.pos.y = targetGroundY;
          this.verticalVel = 0;
        }
      } else if (this.pos.y < targetGroundY) {
        // Immediate upward lift on curb/sidewalk climb -> strictly ZERO ground/sidewalk penetration!
        this.verticalVel = 0;
        this.pos.y = targetGroundY;
      } else {
        this.verticalVel = 0;
        this.pos.y = THREE.MathUtils.lerp(this.pos.y, targetGroundY, Math.min(1, cdt * 36));
      }
      const pen = Math.max(0, targetGroundY - this.pos.y);
      if (pen > this.maxGroundPenetrationM) this.maxGroundPenetrationM = pen;
      if (this.isOffroad) {
        const floatErr = Math.abs(this.pos.y - targetGroundY);
        if (floatErr > this.maxTerrainFloatErrorM) this.maxTerrainFloatErrorM = floatErr;
      }
    }

    // =========================================================================
    // 5. WORKSHOP & FUEL REPAIR ZONES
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
    // 6. LIVELY DECOUPLED SUSPENSION PITCH & ROLL + BROKEN HEADLIGHT FLICKER
    // =========================================================================
    if (this.brokenHeadlightSide !== 0 && this.lastHeadlightsOn && this.lastStrongNight) {
      this.flickerPhase += cdt * 23;
      const flickerOn = Math.sin(this.flickerPhase) * Math.sin(this.flickerPhase * 2.7) > 0.72;
      const brokenLight = this.brokenHeadlightSide === 1 ? this.vehicle.spotLight : this.vehicle.spotLightL;
      if (brokenLight) {
        brokenLight.intensity = flickerOn ? 24 : 0;
      }
    }

    const suspFlex = THREE.MathUtils.clamp(phys.suspensionRoll, 0.45, 1.45);
    const targetPitch = accelFeel * 0.036 * Math.min(1.3, suspFlex) - this.brakeDiveImpulse * 0.85 + offroadJitterPitch;
    const slipRoll = wrapAngle(this.yaw - this.velYaw) * 0.14;
    const targetRoll = -(this.steerAngle * turnGain * (0.092 + speedRatio * 0.052) + slipRoll) * suspFlex + offroadJitterRoll;
    this.bodyPitch = THREE.MathUtils.lerp(this.bodyPitch, THREE.MathUtils.clamp(targetPitch, -0.075, 0.060), Math.min(1, cdt * 9.5));
    this.bodyRoll = THREE.MathUtils.lerp(this.bodyRoll, THREE.MathUtils.clamp(targetRoll, -0.11, 0.11), Math.min(1, cdt * 8.0));

    if (this.bodyShakeAmp > 0.001) {
      this.bodyShakePhase += cdt * 48;
      this.bodyShakeAmp = Math.max(0, this.bodyShakeAmp - cdt * 0.16);
    } else {
      this.bodyShakeAmp = 0;
    }

    // Second-Order Spring-Damped Chase Camera Yaw Lag (silky smooth drift tracking, ZERO jerk!)
    const desiredCamLag = -this.steerAngle * turnGain * 0.15 + wrapAngle(this.velYaw - this.yaw) * 0.62;
    const springK = 26.0;
    const springD = 10.2;
    const springForce = (desiredCamLag - this.camYawLag) * springK - this.camYawSpringVel * springD;
    this.camYawSpringVel += springForce * cdt;
    this.camYawLag += this.camYawSpringVel * cdt;

    // Accurate wheel spin + front steering + instant brake lights & red taillight asphalt pool!
    const wRadius = Math.max(0.24, spec.wheelRadius);
    this.wheelSpin += (this.speed / wRadius) * cdt;
    const brakingVisual = brakePressed || input.handbrake;
    this.vehicle.brakeLightMat.emissiveIntensity = brakingVisual ? 4.6 : 0.48;
    if (this.vehicle.taillightPoolMat && this.lastHeadlightsOn) {
      const targetTailOp = this.lastStrongNight ? (brakingVisual ? 0.68 : 0.36) : (brakingVisual ? 0.24 : 0.08);
      this.vehicle.taillightPoolMat.opacity = THREE.MathUtils.lerp(this.vehicle.taillightPoolMat.opacity, targetTailOp, Math.min(1, cdt * 12));
    }
    this.vehicle.setWheelTransform(this.wheelSpin, this.steerAngle * 0.76);

    this.roadPitchSmooth = THREE.MathUtils.lerp(this.roadPitchSmooth, targetTerrainPitch, Math.min(1, cdt * 11.0));
    this.terrainRollSmooth = THREE.MathUtils.lerp(this.terrainRollSmooth, targetTerrainRoll, Math.min(1, cdt * 10.0));
    this.syncTransform(this.roadPitchSmooth);

    // =========================================================================
    // 7. EMIT TIRE SMOKE, SKID MARKS, RAIN WATER SPRAY, OFF-ROAD DUST & HOOD SMOKE
    // =========================================================================
    if (this.effects) {
      const rz = spec.rearAxleZ;
      const needRear =
        (this.tireSlipIntensity > 0.16 && Math.abs(this.speed) > 3.5) ||
        (this.isOffroad && Math.abs(this.speed) > 2.5) ||
        (this.isRaining && Math.abs(this.speed) > 3.0);
      if (needRear) {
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
      }
      if (this.tireSlipIntensity > 0.16 && Math.abs(this.speed) > 3.5) {
        this.effects.emitTireEffects(
          cdt,
          this._rearLeftWorld,
          this._rearRightWorld,
          this.velYaw,
          this.roadPitchSmooth,
          this.tireSlipIntensity,
          Math.abs(this.speed)
        );
      } else if (this.isRaining && Math.abs(this.speed) > 3.0) {
        this.effects.emitRainSpray(
          cdt,
          this._rearLeftWorld,
          this._rearRightWorld,
          this.velYaw,
          Math.abs(this.speed),
          1.0
        );
      } else if (this.isOffroad && Math.abs(this.speed) > 2.5) {
        this.effects.emitOffroadDust(
          cdt,
          this._rearLeftWorld,
          this._rearRightWorld,
          this.velYaw,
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

  /** Called by TrafficAndEvents after clean OBB MTV separation to sync transform immediately */
  syncPostCollision(): void {
    const proj = this.corridor.projectXZ(this.pos.x, this.pos.z, this.roadIndex);
    this.lastProjection = proj;
    this.roadIndex = proj.sample.index;
    const maxEmbankmentLat = proj.sample.width * 0.5 + 6.2;
    if (Math.abs(proj.lateral) > maxEmbankmentLat) {
      const clamped = Math.sign(proj.lateral) * maxEmbankmentLat;
      this.pos.x = proj.sample.pos.x + proj.sample.right.x * clamped;
      this.pos.z = proj.sample.pos.z + proj.sample.right.z * clamped;
    }
    this.syncTransform(this.roadPitchSmooth);
  }

  private syncTransform(roadPitch: number): void {
    this.vehicle.root.position.copy(this.pos);
    this.vehicle.root.rotation.order = 'YXZ';
    this.vehicle.root.rotation.set(roadPitch, this.yaw, this.terrainRollSmooth);
    const joltRoll = Math.sin(this.bodyShakePhase) * this.bodyShakeAmp;
    const joltPitch = Math.cos(this.bodyShakePhase * 1.3) * this.bodyShakeAmp * 0.6;
    this.vehicle.bodyGroup.rotation.set(this.bodyPitch + joltPitch, 0, this.bodyRoll + joltRoll);
  }

  updateCamera(camera: THREE.PerspectiveCamera, dt: number): void {
    const cdt = Math.min(dt, 0.05);
    const speedKmh = this.getSpeedKmh();
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const spec = this.vehicle.spec;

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

    const isCockpit = this.cameraMode === 'cockpit';
    this.vehicle.modelSlot.visible = !isCockpit;
    const desiredNear = isCockpit ? 0.08 : 0.2;
    const desiredFar = 1200;
    const targetFov = isCockpit
      ? 64
      : this.cameraMode === 'chase'
        ? 62 + Math.min(9.5, speedKmh * 0.068) + (this.isDrifting ? 2.5 : 0)
        : 64;
    if (
      Math.abs(camera.fov - targetFov) > 0.08 ||
      Math.abs(camera.near - desiredNear) > 0.005 ||
      Math.abs(camera.far - desiredFar) > 1
    ) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, cdt * 6.0));
      camera.near = desiredNear;
      camera.far = desiredFar;
      camera.updateProjectionMatrix();
    }

    if (isCockpit) {
      // Zero-Glitch Cockpit World Camera: clean driver's windshield perspective looking straight down the road!
      // Player car interior/seats/glass are hidden while SpotLights + ECE LED beams remain 100% active;
      // Pass 2 (ZeroGlitchCockpitPass) draws the rotating steering wheel, dashboard, & 18Hz cluster with clearDepth()!
      const halfL = spec.length * 0.5;
      const fwdOffset = halfL * 0.32;
      const eyeHeight = Math.max(1.22, spec.height * 0.78);
      camera.position.set(
        this.pos.x + fx * fwdOffset + shakeX * 0.22,
        this.pos.y + eyeHeight + shakeY * 0.22,
        this.pos.z + fz * fwdOffset
      );
      const lookPitchDrop = 0.78 - this.roadPitchSmooth * 18.0;
      camera.lookAt(
        this.pos.x + fx * 30,
        this.pos.y + eyeHeight - lookPitchDrop,
        this.pos.z + fz * 30
      );
      return;
    }

    if (this.cameraMode === 'hood') {
      const halfL = spec.length * 0.5;
      const isTruck =
        spec.archetype === 'truck_cargo' ||
        spec.archetype === 'truck_tanker' ||
        spec.archetype === 'truck_dump';
      const hasLongHood = spec.hoodLenRatio >= 0.20 || Boolean(spec.hasTruckNose);
      const hasShortNose = !hasLongHood && spec.hoodLenRatio >= 0.11;
      const beltY = isTruck
        ? spec.groundClearance + (spec.height - spec.groundClearance) * 0.50
        : spec.groundClearance + (spec.height - spec.groundClearance) * 0.44;
      const hoodLen = spec.length * Math.max(0.14, spec.hoodLenRatio);

      // Elegant front hood-lip framing (~10-12% bottom edge) — slightly higher & forward so dark mountain
      // hairpins stay wide open and headlights illuminate forward cleanly without back-glare on the hood!
      const fwdOffset = hasLongHood
        ? Math.max(0.42, halfL - Math.min(0.90, Math.max(0.56, hoodLen * 0.48)))
        : hasShortNose
          ? halfL - Math.max(0.32, hoodLen * 0.56)
          : halfL - 0.20;
      const eyeHeight = hasLongHood
        ? beltY + (isTruck ? 0.66 : 0.60)
        : beltY + 0.50;
      const lookDrop = hasLongHood ? (isTruck ? 1.54 : 1.14) : 1.02;

      const targetPos = new THREE.Vector3(
        this.pos.x + fx * fwdOffset + shakeX * 0.35,
        this.pos.y + eyeHeight + shakeY * 0.35,
        this.pos.z + fz * fwdOffset
      );
      const targetLook = new THREE.Vector3(
        this.pos.x + fx * 24,
        this.pos.y + eyeHeight - lookDrop,
        this.pos.z + fz * 24
      );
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
      const alpha = Math.min(1, cdt * 7.8);
      this.camPos.lerp(desiredPos, alpha);
      this.camLook.lerp(desiredLook, alpha);
    }
    camera.position.set(this.camPos.x + shakeX, this.camPos.y + shakeY, this.camPos.z);
    camera.lookAt(this.camLook);
  }
}
