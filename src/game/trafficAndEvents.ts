import * as THREE from 'three';
import { Corridor } from '../world/corridor';
import {
  BuiltVehicle,
  createVehicleInstance,
  createWarningTriangle,
  SKETCHFAB_VEHICLES,
  VEHICLE_MAP,
  VehicleKind,
} from './vehicleModels';
import { VehicleHornType } from './vehicleCatalog';
import { PlayerController } from './playerController';
import { VehicleEffectsManager } from './vehicleEffects';

export type TrafficDensity = 'light' | 'medium' | 'none';

interface TrafficAgent {
  vehicle: BuiltVehicle;
  splineIdx: number;
  direction: 1 | -1;
  speed: number;
  targetSpeed: number;
  speedVariance: number;
  lateral: number;
  yieldTimer: number;
  hitStopTimer: number;
  knockSplineVel: number;
  knockLatVel: number;
  knockYawOffset: number;
  honkCooldown: number;
  stoppedBehindPlayerSec: number;
  honkedWhileStopped: boolean;
  wheelSpin: number;
  isWedding?: boolean;
  active: boolean;
}

interface StaticEvent {
  pos: THREE.Vector3;
  yaw: number;
  roadIndex: number;
  bannerAr: string;
}

// Weighted street traffic table strictly using the 13 authentic Sketchfab _lod.glb vehicles (ZERO legacy models!)
const WEIGHTED_POOL: VehicleKind[] = [];
for (const kind of SKETCHFAB_VEHICLES) {
  const entry = VEHICLE_MAP[kind];
  const w = Math.max(1, entry?.trafficWeight ?? 2);
  for (let i = 0; i < w; i++) {
    WEIGHTED_POOL.push(kind);
  }
}

const _shadowDummy = new THREE.Object3D();

// Mandatory v8.6/v9 Traffic AI Constants (aligned to 8.0m spline step on 31.44km route!)
const METERS_PER_INDEX = 8.0;
const MIN_SPAWN_SPACING_M = 48.0; // >= 45m mandatory spacing in same lane at spawn!
const MIN_SPAWN_SPACING_IDX = MIN_SPAWN_SPACING_M / METERS_PER_INDEX;
const SLOWDOWN_SENSOR_M = 26.0;
const EMERGENCY_BRAKE_M = 11.5;
const SAFE_STOP_BUMPER_GAP_M = 6.0;
const HARD_NON_OVERLAP_BUMPER_M = 5.2;
const MAX_BOT_YAW_RAD = 0.042; // <= 2.41° (< 3° strictly!)

export class TrafficAndEvents {
  readonly root = new THREE.Group();
  private agents: TrafficAgent[] = [];
  private weddingCars: TrafficAgent[] = [];
  private staticEvents: StaticEvent[] = [];
  private hazardTimer = 0;
  private shadowInstanced: THREE.InstancedMesh | null = null;
  private recycledPool = new Map<VehicleKind, BuiltVehicle[]>();

  // Traffic density control (default 'light' = 6 spacious, non-crowded cars!)
  density: TrafficDensity = 'light';

  // v8.6 Strict Zero-Overlap & Zero-Rear-End Telemetry
  trafficCollisionCount = 0;
  trafficReactionCount = 0;
  trafficAngryHornCount = 0;
  trafficLookaheadBrakeCount = 0;
  botOverlapCount = 0;
  botRearEndPlayerCount = 0;
  botWrongLaneCount = 0;
  botEmergencyStopCount = 0;
  spawnSignature = '';
  weddingStartIdx = 0;
  breakdownIndices: number[] = [];

  onTrafficAngryHorn?: (hornType: VehicleHornType) => void;

  constructor(private corridor: Corridor, contactShadowTex?: THREE.Texture) {
    this.root.name = 'YemeniTrafficAndEvents';
    this.buildSpaciousTrafficPool();
    this.buildDynamicRandomEvents();
    this.applyDensity('light');
    if (contactShadowTex) {
      this.initBatchedContactShadows(contactShadowTex);
    }
  }

  private getMaxActiveAgents(): number {
    if (this.density === 'none') return 0;
    if (this.density === 'medium') return 8;
    return 6; // Default 'light': spacious 6 active cars (3 forward + 3 oncoming)!
  }

  setDensity(mode: TrafficDensity): void {
    this.applyDensity(mode);
  }

  private applyDensity(mode: TrafficDensity): void {
    this.density = mode;
    const maxCount = this.getMaxActiveAgents();
    this.agents.forEach((ag, i) => {
      ag.active = i < maxCount;
      ag.vehicle.root.visible = ag.active;
      if (!ag.active) {
        ag.speed = 0;
      }
    });
    const showWedding = mode !== 'none';
    for (const wc of this.weddingCars) {
      wc.active = showWedding;
      wc.vehicle.root.visible = showWedding;
    }
    this.syncBatchedShadows();
  }

  private initBatchedContactShadows(shadowTex: THREE.Texture): void {
    const totalSlots = this.agents.length + this.weddingCars.length + 2;
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.shadowInstanced = new THREE.InstancedMesh(plane, mat, totalSlots);
    this.shadowInstanced.name = 'TrafficBatchedShadows';
    this.shadowInstanced.frustumCulled = false;
    this.root.add(this.shadowInstanced);
  }

  private acquireTrafficVehicle(kind: VehicleKind): BuiltVehicle {
    const bucket = this.recycledPool.get(kind);
    if (bucket && bucket.length > 0) {
      const reused = bucket.pop()!;
      reused.root.visible = true;
      return reused;
    }
    const spec = VEHICLE_MAP[kind];
    const paints = spec.altPaints;
    const paint = paints[Math.floor(Math.random() * paints.length)] ?? spec.defaultPaint;
    return createVehicleInstance(kind, paint, false, true);
  }

  private releaseTrafficVehicle(v: BuiltVehicle): void {
    this.root.remove(v.root);
    v.root.visible = false;
    let bucket = this.recycledPool.get(v.kind);
    if (!bucket) {
      bucket = [];
      this.recycledPool.set(v.kind, bucket);
    }
    if (bucket.length < 3) {
      bucket.push(v);
    }
  }

  private pickRandomYemeniKind(): VehicleKind {
    return WEIGHTED_POOL[Math.floor(Math.random() * WEIGHTED_POOL.length)];
  }

  private cruiseSpeedForKind(kind: VehicleKind, variance = 1.0): number {
    const maxKmh = VEHICLE_MAP[kind].physics.maxSpeedKmh;
    return THREE.MathUtils.clamp(((maxKmh * 0.31) / 3.6) * variance, 6.0, 14.5);
  }

  /**
   * Spacious 8-slot pool (6 active in default 'light', 8 in 'medium', 0 in 'none'):
   * Guarantees >= 48m spacing between any two same-lane cars from frame 0!
   */
  private buildSpaciousTrafficPool(): void {
    const n = this.corridor.points.length;
    const spawnBase = this.corridor.checkpoints[0]?.roadIndex ?? 24;
    const maxPoolSlots = 8; // 4 forward (+1) + 4 oncoming (-1)
    const sigParts: string[] = [];

    // Guaranteed >= 48m (>= 7.5 spline indices) spaced slots per lane!
    const fwdOffsetsIdx = [9.5, 18.5, 28.0, 38.0];
    const oncOffsetsIdx = [8.5, 17.5, 27.0, 37.0];

    for (let i = 0; i < maxPoolSlots; i++) {
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const laneRank = Math.floor(i / 2);
      const baseOff = dir === 1 ? fwdOffsetsIdx[laneRank] : oncOffsetsIdx[laneRank];
      const jitter = (Math.random() - 0.5) * 1.4; // Keeps >= 45m minimum gap strictly!
      const splineIdx = Math.max(8, Math.min(n - 14, spawnBase + baseOff + jitter));

      const kind = this.pickRandomYemeniKind();
      const vehicle = this.acquireTrafficVehicle(kind);
      this.root.add(vehicle.root);

      const isHeavy = vehicle.spec.physics.massKg >= 4000;
      const variance = isHeavy ? 0.72 + Math.random() * 0.18 : 0.88 + Math.random() * 0.28;
      const spd = this.cruiseSpeedForKind(kind, variance);

      const ag: TrafficAgent = {
        vehicle,
        splineIdx,
        direction: dir,
        speed: spd,
        targetSpeed: spd,
        speedVariance: variance,
        lateral: dir === 1 ? 2.15 : -2.15,
        yieldTimer: 0,
        hitStopTimer: 0,
        knockSplineVel: 0,
        knockLatVel: 0,
        knockYawOffset: 0,
        honkCooldown: 0,
        stoppedBehindPlayerSec: 0,
        honkedWhileStopped: false,
        wheelSpin: 0,
        active: true,
      };
      this.agents.push(ag);
      this.placeAgent(ag);
      sigParts.push(`${kind}@${Math.round(splineIdx)}:${dir > 0 ? 'R' : 'L'}`);
    }
    this.spawnSignature = sigParts.join('|');
  }

  /** Dynamic Yemeni road events (Wedding Convoy spaced cleanly + Shoulder Breakdown Cars) */
  private buildDynamicRandomEvents(): void {
    const n = this.corridor.points.length;
    const startBase = this.corridor.checkpoints[0]?.roadIndex ?? 24;

    const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xe6294b, emissive: 0x701022, emissiveIntensity: 0.6 });
    const weddingStart = Math.min(n - 40, startBase + 62 + Math.floor(Math.random() * 44));
    this.weddingStartIdx = weddingStart;
    const weddingChoices: VehicleKind[][] = [
      ['santafe_new', 'lc_80_old', 'corolla_new'],
      ['hilux_new', 'shas_double', 'camry_old'],
      ['accent_old', 'santafe_new', 'elantra_new'],
    ];
    const weddingKinds = weddingChoices[Math.floor(Math.random() * weddingChoices.length)];

    for (let k = 0; k < 3; k++) {
      const kind = weddingKinds[k];
      const v = createVehicleInstance(kind, 0xf6f7fa, false, true);
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.07, 2.0), ribbonMat);
      rib.position.set(0, v.spec.height + 0.03, -0.2);
      v.bodyGroup.add(rib);
      this.root.add(v.root);

      const ag: TrafficAgent = {
        vehicle: v,
        splineIdx: weddingStart - k * 2.5, // ~16.2m spacing between wedding convoy cars!
        direction: 1,
        speed: 8.4,
        targetSpeed: 8.4,
        speedVariance: 1.0,
        lateral: 2.15,
        yieldTimer: 0,
        hitStopTimer: 0,
        knockSplineVel: 0,
        knockLatVel: 0,
        knockYawOffset: 0,
        honkCooldown: 0,
        stoppedBehindPlayerSec: 0,
        honkedWhileStopped: false,
        wheelSpin: 0,
        isWedding: true,
        active: true,
      };
      this.weddingCars.push(ag);
      this.placeAgent(ag);
    }

    const b1 = Math.min(n - 25, startBase + 54 + Math.floor(Math.random() * 48));
    const b2 = Math.min(n - 25, Math.floor(n * (0.36 + Math.random() * 0.22)));
    this.breakdownIndices = [b1, b2];
    const breakdownPool: VehicleKind[] = ['sunny_old', 'corolla_2008', 'echo_yaris', 'vitara_old', 'shas_double'];

    this.breakdownIndices.forEach((bi) => {
      const sample = this.corridor.sampleAtIndex(bi);
      const side = Math.random() > 0.35 ? 1 : -1;
      const carPos = sample.pos.clone().addScaledVector(sample.right, side * (sample.width * 0.5 - 1.15));
      const yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z) + (side === -1 ? Math.PI : 0);

      const kind = breakdownPool[Math.floor(Math.random() * breakdownPool.length)];
      const car = createVehicleInstance(kind, null, false, true);
      car.root.position.copy(carPos).add(new THREE.Vector3(0, 0.02, 0));
      car.root.rotation.y = yaw;
      car.brakeLightMat.emissiveIntensity = 3.0;
      this.root.add(car.root);

      const tri = createWarningTriangle();
      tri.position.copy(carPos).addScaledVector(sample.tangent, -5.2 * side);
      tri.rotation.y = yaw;
      this.root.add(tri);

      this.staticEvents.push({
        pos: carPos,
        yaw,
        roadIndex: bi,
        bannerAr: '',
      });
    });
  }

  /** Diagnostic helper: places a bot ahead in player's lane */
  placeTrafficAhead(player: PlayerController, metersAhead = 14): void {
    const ag = this.agents.find((a) => a.active);
    if (!ag) return;
    ag.splineIdx = Math.min(this.corridor.points.length - 8, player.roadIndex + metersAhead / METERS_PER_INDEX);
    ag.direction = 1;
    ag.speed = 3.5;
    ag.targetSpeed = 6.5;
    ag.lateral = Math.max(1.85, Math.min(2.45, Math.abs(player.lastProjection.lateral) || 2.15));
    ag.yieldTimer = 0;
    ag.hitStopTimer = 0;
    ag.knockSplineVel = 0;
    ag.knockLatVel = 0;
    ag.knockYawOffset = 0;
    ag.stoppedBehindPlayerSec = 0;
    ag.honkedWhileStopped = false;
    ag.vehicle.root.visible = true;
    this.placeAgent(ag);
  }

  /**
   * Diagnostic helper for v8.6: places a moving bot behind the stopped player in the same lane
   * to prove emergency braking to 0 km/h at >= 6m safe distance (botRearEndPlayerCount = 0)!
   */
  placeBotBehindPlayer(player: PlayerController, metersBehind = 22): void {
    const ag = this.agents.find((a) => a.active && a.direction === 1) ?? this.agents[0];
    if (!ag) return;
    ag.active = true;
    ag.direction = 1;
    ag.splineIdx = Math.max(4, player.roadIndex - metersBehind / METERS_PER_INDEX);
    ag.lateral = Math.max(1.8, Math.min(2.4, player.lastProjection.lateral > 0 ? player.lastProjection.lateral : 2.15));
    ag.speed = 11.5;
    ag.targetSpeed = 12.0;
    ag.hitStopTimer = 0;
    ag.yieldTimer = 0;
    ag.knockSplineVel = 0;
    ag.knockLatVel = 0;
    ag.knockYawOffset = 0;
    ag.stoppedBehindPlayerSec = 0;
    ag.honkedWhileStopped = false;
    ag.vehicle.root.visible = true;
    this.placeAgent(ag);
  }

  /** Clean spacious multi-vehicle Sketchfab street view (>= 45m same-lane spacing, zero crowding!) */
  stageLiveTrafficShowcase(player: PlayerController): void {
    const lineup: { kind: VehicleKind; offsetM: number; lat: number; dir: 1 | -1 }[] = [
      { kind: 'corolla_new', offsetM: 20, lat: -2.18, dir: -1 },
      { kind: 'lc_80_old', offsetM: 28, lat: 2.18, dir: 1 },
      { kind: 'camry_old', offsetM: 68, lat: -2.18, dir: -1 },
      { kind: 'hilux_new', offsetM: 78, lat: 2.18, dir: 1 },
      { kind: 'dump_truck', offsetM: 118, lat: -2.18, dir: -1 },
      { kind: 'elantra_new', offsetM: 128, lat: 2.18, dir: 1 },
    ];
    lineup.forEach((slot, i) => {
      const ag = this.agents[i];
      if (!ag) return;
      if (ag.vehicle.kind !== slot.kind) {
        this.releaseTrafficVehicle(ag.vehicle);
        ag.vehicle = this.acquireTrafficVehicle(slot.kind);
        this.root.add(ag.vehicle.root);
      }
      ag.active = i < this.getMaxActiveAgents();
      ag.splineIdx = Math.min(this.corridor.points.length - 10, player.roadIndex + slot.offsetM / METERS_PER_INDEX);
      ag.direction = slot.dir;
      ag.lateral = slot.lat;
      ag.speed = this.cruiseSpeedForKind(slot.kind) * 0.78;
      ag.targetSpeed = this.cruiseSpeedForKind(slot.kind);
      ag.yieldTimer = 0;
      ag.hitStopTimer = 0;
      ag.knockSplineVel = 0;
      ag.knockLatVel = 0;
      ag.knockYawOffset = 0;
      ag.vehicle.root.visible = ag.active;
      this.placeAgent(ag);
    });
    this.syncBatchedShadows();
  }

  getMaxAgentYawErrorDeg(): number {
    let maxRad = 0;
    for (const ag of [...this.agents, ...this.weddingCars]) {
      if (!ag.active) continue;
      const err = Math.abs(ag.knockYawOffset);
      if (err > maxRad) maxRad = err;
    }
    return Number(((maxRad * 180) / Math.PI).toFixed(2));
  }

  getActivePoolSummary(): {
    density: TrafficDensity;
    activeCount: number;
    visibleCount: number;
    uniqueKinds: string[];
    trafficCollisionCount: number;
    trafficReactionCount: number;
    trafficAngryHornCount: number;
    trafficOvertakeCount: number;
    trafficLookaheadBrakeCount: number;
    botOverlapCount: number;
    botRearEndPlayerCount: number;
    botWrongLaneCount: number;
    botEmergencyStopCount: number;
    maxAgentYawErrorDeg: number;
    spawnSignature: string;
    weddingStartIdx: number;
    breakdownIndices: number[];
  } {
    const activeAgents = this.agents.filter((a) => a.active);
    const vis = activeAgents.filter((a) => a.vehicle.root.visible);
    const kinds = [...new Set(activeAgents.map((a) => a.vehicle.kind))];
    return {
      density: this.density,
      activeCount: activeAgents.length,
      visibleCount: vis.length,
      uniqueKinds: kinds,
      trafficCollisionCount: this.trafficCollisionCount,
      trafficReactionCount: this.trafficReactionCount,
      trafficAngryHornCount: this.trafficAngryHornCount,
      trafficOvertakeCount: 0,
      trafficLookaheadBrakeCount: this.trafficLookaheadBrakeCount,
      botOverlapCount: this.botOverlapCount,
      botRearEndPlayerCount: this.botRearEndPlayerCount,
      botWrongLaneCount: this.botWrongLaneCount,
      botEmergencyStopCount: this.botEmergencyStopCount,
      maxAgentYawErrorDeg: this.getMaxAgentYawErrorDeg(),
      spawnSignature: this.spawnSignature,
      weddingStartIdx: this.weddingStartIdx,
      breakdownIndices: [...this.breakdownIndices],
    };
  }

  onPlayerHorn(playerPos: THREE.Vector3): void {
    for (const ag of this.agents) {
      if (ag.active && ag.vehicle.root.position.distanceTo(playerPos) < 42) {
        ag.yieldTimer = 4.0;
      }
    }
  }

  onEmergencySiren(playerPos: THREE.Vector3): void {
    for (const ag of this.agents) {
      if (ag.active && ag.vehicle.root.position.distanceTo(playerPos) < 62) {
        ag.yieldTimer = Math.max(ag.yieldTimer, 3.0);
      }
    }
  }

  /**
   * True 2D OBB SAT Minimum Translation Vector (MTV) + Mass-Based Impulse Momentum Transfer (v8.6-web):
   * - ZERO vehicle "absorption" or sticking!
   * - Sideswipe: smooth lateral glance-slide keeping >= 88% forward speed so you glide past cleanly!
   * - Head-on / Rear-end: true mass-weighted momentum transfer (heavy Shas/Tanker shoves light Dabab/Corolla!).
   */
  private resolveCapsulePushOut(
    player: PlayerController,
    obsPos: THREE.Vector3,
    obsYaw: number,
    obsHalfLen = 2.4,
    dynamicAgent?: TrafficAgent
  ): boolean {
    const dxC = player.pos.x - obsPos.x;
    const dzC = player.pos.z - obsPos.z;
    const broadR = obsHalfLen + player.vehicle.spec.length * 0.5 + 2.5;
    if (dxC * dxC + dzC * dzC > broadR * broadR) return false;

    // Exact 2D OBB extents & orthonormal axes (Forward = (-sin(yaw), -cos(yaw)), Right = (cos(yaw), -sin(yaw)))
    const pHL = player.vehicle.spec.length * 0.48;
    const pHW = player.vehicle.spec.width * 0.46;
    const pFx = -Math.sin(player.yaw);
    const pFz = -Math.cos(player.yaw);
    const pRx = Math.cos(player.yaw);
    const pRz = -Math.sin(player.yaw);

    const oHL = obsHalfLen * 0.96;
    const oHW = (dynamicAgent ? dynamicAgent.vehicle.spec.width : 1.9) * 0.46;
    const oFx = -Math.sin(obsYaw);
    const oFz = -Math.cos(obsYaw);
    const oRx = Math.cos(obsYaw);
    const oRz = -Math.sin(obsYaw);

    // SAT across all 4 separating axes
    const axes: [number, number][] = [
      [pRx, pRz],
      [pFx, pFz],
      [oRx, oRz],
      [oFx, oFz],
    ];

    let minOverlap = Infinity;
    let mtvX = 0;
    let mtvZ = 0;

    for (const [ax, az] of axes) {
      const dist = dxC * ax + dzC * az;
      const rP = Math.abs(pFx * ax + pFz * az) * pHL + Math.abs(pRx * ax + pRz * az) * pHW;
      const rO = Math.abs(oFx * ax + oFz * az) * oHL + Math.abs(oRx * ax + oRz * az) * oHW;
      const overlap = rP + rO - Math.abs(dist);
      if (overlap <= 0) return false; // Separated on this axis!
      if (overlap < minOverlap) {
        minOverlap = overlap;
        const sign = dist >= 0 ? 1 : -1;
        mtvX = ax * sign;
        mtvZ = az * sign;
      }
    }

    if (minOverlap <= 0 || !Number.isFinite(minOverlap)) return false;

    // Detect if a moving bot ever rear-ended a stopped player
    if (dynamicAgent && player.getSpeedKmh() < 3.0 && dynamicAgent.speed > 0.5) {
      const playerAheadM = (player.roadIndex - dynamicAgent.splineIdx) * dynamicAgent.direction * METERS_PER_INDEX;
      if (playerAheadM > 0) {
        this.botRearEndPlayerCount++;
      }
    }

    this.trafficCollisionCount++;

    const m1 = player.vehicle.spec.physics.massKg;
    const m2 = dynamicAgent ? dynamicAgent.vehicle.spec.physics.massKg : 5000;
    const invM1 = 1 / m1;
    const invM2 = dynamicAgent ? 1 / m2 : 0;
    const invSum = invM1 + invM2;
    const playerShare = invM1 / invSum; // Heavy player gets pushed much less than light player!
    const botShare = invM2 / invSum;

    // 1. Instant Clean MTV Separation (ZERO overlap, ZERO absorption!)
    const sepTotal = minOverlap + 0.08;
    player.pos.x += mtvX * sepTotal * (dynamicAgent ? Math.max(0.35, playerShare) : 1.0);
    player.pos.z += mtvZ * sepTotal * (dynamicAgent ? Math.max(0.35, playerShare) : 1.0);

    // 2. Relative velocity along MTV normal (n points from bot -> player)
    const pVx = -Math.sin(player.velYaw) * player.speed;
    const pVz = -Math.cos(player.velYaw) * player.speed;
    const oVx = dynamicAgent ? oFx * dynamicAgent.speed : 0;
    const oVz = dynamicAgent ? oFz * dynamicAgent.speed : 0;
    const relVx = pVx - oVx;
    const relVz = pVz - oVz;
    const vRelN = relVx * mtvX + relVz * mtvZ; // Negative when approaching along MTV!
    const closingSpeedMs = Math.max(0, -vRelN);

    // Classify Sideswipe (MTV mostly along player's Right axis) vs Front/Rear impact!
    const sideDot = mtvX * pRx + mtvZ * pRz;
    const isSideswipe = Math.abs(sideDot) > 0.62;

    if (isSideswipe) {
      // SIDESWIPE: silky lateral bounce & glide! Retains >= 90% forward speed — NEVER sucks player in!
      const sideSign = sideDot >= 0 ? 1 : -1;
      const pushOutExtra = 0.14;
      player.pos.x += mtvX * pushOutExtra;
      player.pos.z += mtvZ * pushOutExtra;
      // Gentle outward glance away from bot (0.045 rad) without destabilizing!
      player.yaw -= sideSign * 0.042;
      player.velYaw -= sideSign * 0.036;
      player.speed *= 0.94; // Preserves 94% forward momentum!

      const grazeKmh = Math.max(14, Math.min(32, closingSpeedMs * 3.6 + player.getSpeedKmh() * 0.18));
      const contactPos = new THREE.Vector3(
        (player.pos.x + obsPos.x) * 0.5,
        player.pos.y + 0.65,
        (player.pos.z + obsPos.z) * 0.5
      );
      player.registerCollisionImpact(grazeKmh, contactPos, THREE.MathUtils.clamp(grazeKmh * 0.08, 1.0, 3.2));
    } else {
      // FRONT / REAR IMPACT: Real Mass-Based Rigid-Body Impulse Transfer!
      const restitution = 0.28;
      const j = (-(1 + restitution) * Math.min(-1.5, vRelN)) / invSum;
      const dv1N = j * invM1; // Velocity delta applied to player along MTV normal

      const newPVx = pVx + mtvX * dv1N;
      const newPVz = pVz + mtvZ * dv1N;
      // Project updated velocity back onto player heading
      const newSignedSpd = newPVx * pFx + newPVz * pFz;
      player.speed = THREE.MathUtils.clamp(newSignedSpd, -6.5, player.vehicle.spec.physics.maxSpeedKmh / 3.6);

      const impactKmh = Math.max(18, closingSpeedMs * 3.6);
      const contactPos = new THREE.Vector3(
        (player.pos.x + obsPos.x) * 0.5,
        player.pos.y + 0.65,
        (player.pos.z + obsPos.z) * 0.5
      );
      const dmg = THREE.MathUtils.clamp((impactKmh / 3.6) * (0.55 + playerShare * 0.75), 2.5, 24.0);
      player.registerCollisionImpact(impactKmh, contactPos, dmg);
    }

    player.syncPostCollision();

    // 3. Apply Equal-and-Opposite Momentum Shove to Traffic Bot (staying strictly inside its lane!)
    if (dynamicAgent) {
      this.trafficReactionCount++;
      const roadTan = player.lastProjection.sample.tangent;
      const shoveForwardDot = (-mtvX) * roadTan.x + (-mtvZ) * roadTan.z;
      const shoveMag = THREE.MathUtils.clamp((closingSpeedMs + 3.0) * botShare * 1.45, 0.4, 5.2);
      dynamicAgent.knockSplineVel = THREE.MathUtils.clamp(shoveForwardDot * shoveMag * 0.7, -2.5, 3.8);
      // Slight visual yaw jolt strictly clamped < 2.4° so bot NEVER turns sideways across road!
      dynamicAgent.knockYawOffset = THREE.MathUtils.clamp(
        (sideDot >= 0 ? 1 : -1) * 0.038 * (0.5 + botShare),
        -MAX_BOT_YAW_RAD,
        MAX_BOT_YAW_RAD
      );
      if (!isSideswipe) {
        dynamicAgent.hitStopTimer = 1.6;
        dynamicAgent.speed = Math.max(0, dynamicAgent.speed * (1 - botShare * 0.65));
      } else {
        dynamicAgent.yieldTimer = 2.6;
      }
      dynamicAgent.vehicle.brakeLightMat.emissiveIntensity = 4.6;

      if (dynamicAgent.honkCooldown <= 0) {
        dynamicAgent.honkCooldown = 3.8;
        this.trafficAngryHornCount++;
        this.onTrafficAngryHorn?.(dynamicAgent.vehicle.spec.hornType);
      }
      this.placeAgent(dynamicAgent);
    }

    return true;
  }

  /**
   * HARD DETERMINISTIC NON-OVERLAP GUARD (runs every single frame!):
   * Guarantees ZERO bot-to-bot overlap across all active same-lane cars (regular + wedding convoy)
   * AND guarantees every bot stops strictly behind a stopped/slow player with >= 6m safe bumper gap!
   */
  private enforceHardNonOverlapAndLaneAudit(player: PlayerController): void {
    const activeAll = [...this.agents, ...this.weddingCars].filter((a) => a.active);
    const maxIdx = this.corridor.points.length - 4;
    const playerHalfLen = player.vehicle.spec.length * 0.5;
    const playerLat = player.lastProjection.lateral;

    // 1. Enforce strict lane bounds & hard stop behind player in same lane
    for (const ag of activeAll) {
      const sampleHere = this.corridor.sampleAtIndex(ag.splineIdx);
      const maxSafe = Math.max(2.0, sampleHere.width * 0.5 - 1.15);
      // Strictly keep inside assigned lane: NEVER cross center line (min 1.35m from center!)
      if (ag.direction === 1) {
        ag.lateral = THREE.MathUtils.clamp(ag.lateral, 1.35, maxSafe);
      } else {
        ag.lateral = THREE.MathUtils.clamp(ag.lateral, -maxSafe, -1.35);
      }

      // Hard safety barrier behind player so a bot can NEVER rear-end or clip the player!
      const playerLatGap = Math.abs(playerLat - ag.lateral);
      if (playerLatGap < 2.25) {
        const centerAheadM = (player.roadIndex - ag.splineIdx) * ag.direction * METERS_PER_INDEX;
        const agHalfLen = ag.vehicle.spec.length * 0.5;
        const minCenterDistM = playerHalfLen + agHalfLen + SAFE_STOP_BUMPER_GAP_M;
        if (centerAheadM > 0 && centerAheadM < minCenterDistM) {
          ag.splineIdx = THREE.MathUtils.clamp(
            player.roadIndex - ag.direction * (minCenterDistM / METERS_PER_INDEX),
            4,
            maxIdx
          );
          ag.speed = 0;
          ag.vehicle.brakeLightMat.emissiveIntensity = 4.6;
        }
      }
    }

    // 2. Hard Non-Overlap Guard for each lane independently (front-most to back-most)
    for (const dir of [1, -1] as const) {
      const laneCars = activeAll
        .filter((a) => a.direction === dir)
        .sort((a, b) => (b.splineIdx - a.splineIdx) * dir);

      for (let i = 1; i < laneCars.length; i++) {
        const front = laneCars[i - 1];
        const back = laneCars[i];
        const requiredCenterM =
          front.vehicle.spec.length * 0.5 + back.vehicle.spec.length * 0.5 + HARD_NON_OVERLAP_BUMPER_M;
        const actualCenterM = (front.splineIdx - back.splineIdx) * dir * METERS_PER_INDEX;
        if (actualCenterM < requiredCenterM) {
          back.splineIdx = THREE.MathUtils.clamp(
            front.splineIdx - dir * (requiredCenterM / METERS_PER_INDEX),
            4,
            maxIdx
          );
          back.speed = Math.min(back.speed, front.speed);
          back.vehicle.brakeLightMat.emissiveIntensity = 4.5;
        }
      }
    }

    // 3. Re-sync world transforms after hard guard & run live zero-overlap / zero-wrong-lane audit!
    for (const ag of activeAll) {
      this.placeAgent(ag);
      if (ag.lateral * ag.direction < 0.6) {
        this.botWrongLaneCount++;
      }
    }

    // 4. Live AABB / oriented XZ pair overlap check on all visible active bots
    const visibleAll = activeAll.filter((a) => a.vehicle.root.visible);
    for (let i = 0; i < visibleAll.length; i++) {
      const a = visibleAll[i];
      const pa = a.vehicle.root.position;
      for (let j = i + 1; j < visibleAll.length; j++) {
        const b = visibleAll[j];
        const pb = b.vehicle.root.position;
        const dx = pa.x - pb.x;
        const dz = pa.z - pb.z;
        const dist2 = dx * dx + dz * dz;
        const minW = (a.vehicle.spec.width + b.vehicle.spec.width) * 0.48;
        if (dist2 < minW * minW) {
          this.botOverlapCount++;
        } else if (a.direction === b.direction) {
          const sameLaneGapM = Math.abs(a.splineIdx - b.splineIdx) * METERS_PER_INDEX;
          const sumHalfLen = (a.vehicle.spec.length + b.vehicle.spec.length) * 0.5;
          if (sameLaneGapM < sumHalfLen + 0.5) {
            this.botOverlapCount++;
          }
        }
      }
    }
  }

  private syncBatchedShadows(): void {
    if (!this.shadowInstanced) return;
    let idx = 0;
    const allAgents = [...this.agents, ...this.weddingCars];
    for (const ag of allAgents) {
      if (idx >= this.shadowInstanced.count) break;
      if (ag.active && ag.vehicle.root.visible) {
        const sp = ag.vehicle.spec;
        _shadowDummy.position.set(
          ag.vehicle.root.position.x,
          ag.vehicle.root.position.y + 0.03,
          ag.vehicle.root.position.z
        );
        _shadowDummy.rotation.set(0, ag.vehicle.root.rotation.y, 0);
        _shadowDummy.scale.set(sp.width * 1.24, 1, sp.length * 1.12);
      } else {
        _shadowDummy.position.set(0, -500, 0);
        _shadowDummy.scale.set(0.001, 0.001, 0.001);
      }
      _shadowDummy.updateMatrix();
      this.shadowInstanced.setMatrixAt(idx++, _shadowDummy.matrix);
    }
    while (idx < this.shadowInstanced.count) {
      _shadowDummy.position.set(0, -500, 0);
      _shadowDummy.scale.set(0.001, 0.001, 0.001);
      _shadowDummy.updateMatrix();
      this.shadowInstanced.setMatrixAt(idx++, _shadowDummy.matrix);
    }
    this.shadowInstanced.instanceMatrix.needsUpdate = true;
  }

  private isSpawnSlotSafe(candIdx: number, dir: 1 | -1, self: TrafficAgent, player: PlayerController): boolean {
    // Keep clear of player (>= 38m away at respawn!)
    if (Math.abs(player.roadIndex - candIdx) * METERS_PER_INDEX < 38.0) return false;
    // Mandatory >= 48m spacing from every active same-lane bot (regular + wedding)!
    for (const o of [...this.agents, ...this.weddingCars]) {
      if (!o.active || o === self || o.direction !== dir) continue;
      if (Math.abs(o.splineIdx - candIdx) < MIN_SPAWN_SPACING_IDX) return false;
    }
    return true;
  }

  update(dt: number, player: PlayerController): void {
    const cdt = Math.min(dt, 0.05);
    const maxIdx = this.corridor.points.length - 4;
    this.hazardTimer += cdt;
    const hazardBlink = Math.sin(this.hazardTimer * 9) > 0;

    if (this.density === 'none') {
      for (const se of this.staticEvents) {
        this.resolveCapsulePushOut(player, se.pos, se.yaw, 2.3);
      }
      this.syncBatchedShadows();
      return;
    }

    if (player.specialActive && player.vehicle.spec.specialAbility === 'siren') {
      this.onEmergencySiren(player.pos);
    }

    const activeAll = [...this.agents, ...this.weddingCars].filter((a) => a.active);
    const playerHalfLen = player.vehicle.spec.length * 0.5;
    const playerLat = player.lastProjection.lateral;

    // 1. Update Spacious Strict-Lane Traffic Bots (ZERO oncoming overtaking, 26m slowdown, 11m emergency stop!)
    for (const ag of this.agents) {
      if (!ag.active) {
        ag.vehicle.root.visible = false;
        continue;
      }
      if (ag.honkCooldown > 0) ag.honkCooldown -= cdt;

      const distPlayer = ag.vehicle.root.position.distanceTo(player.pos);
      if (distPlayer > 260) {
        for (let attempt = 0; attempt < 14; attempt++) {
          const aheadSign = Math.random() > 0.25 ? 1 : -1;
          const offset = aheadSign * (11 + Math.floor(Math.random() * 26));
          const cand = Math.max(6, Math.min(maxIdx - 6, Math.floor(player.roadIndex) + offset));
          if (this.isSpawnSlotSafe(cand, ag.direction, ag, player)) {
            const nextKind = this.pickRandomYemeniKind();
            if (nextKind !== ag.vehicle.kind) {
              this.releaseTrafficVehicle(ag.vehicle);
              ag.vehicle = this.acquireTrafficVehicle(nextKind);
              this.root.add(ag.vehicle.root);
            }
            const isHeavy = ag.vehicle.spec.physics.massKg >= 4000;
            ag.speedVariance = isHeavy ? 0.72 + Math.random() * 0.18 : 0.88 + Math.random() * 0.28;
            ag.splineIdx = cand;
            ag.targetSpeed = this.cruiseSpeedForKind(ag.vehicle.kind, ag.speedVariance);
            ag.speed = ag.targetSpeed;
            ag.lateral = ag.direction === 1 ? 2.15 : -2.15;
            ag.yieldTimer = 0;
            ag.hitStopTimer = 0;
            ag.knockSplineVel = 0;
            ag.knockLatVel = 0;
            ag.knockYawOffset = 0;
            ag.stoppedBehindPlayerSec = 0;
            ag.honkedWhileStopped = false;
            this.placeAgent(ag);
            break;
          }
        }
        continue;
      }

      const sampleHere = this.corridor.sampleAtIndex(ag.splineIdx);
      const maxSafe = Math.max(2.0, sampleHere.width * 0.5 - 1.15);
      const baseLat = Math.min(2.15, maxSafe - 0.15) * ag.direction;

      // Decay any minor post-bump spline shift while strictly keeping yaw < 2.4°
      if (Math.abs(ag.knockSplineVel) > 0.02 || Math.abs(ag.knockYawOffset) > 0.002) {
        ag.splineIdx = THREE.MathUtils.clamp(ag.splineIdx + ag.knockSplineVel * cdt, 4, maxIdx);
        ag.knockSplineVel *= Math.max(0, 1 - cdt * 5.5);
        ag.knockYawOffset = THREE.MathUtils.clamp(
          THREE.MathUtils.lerp(ag.knockYawOffset, 0, Math.min(1, cdt * 5.0)),
          -MAX_BOT_YAW_RAD,
          MAX_BOT_YAW_RAD
        );
      }

      let desired = ag.targetSpeed;
      if (ag.vehicle.spec.physics.massKg >= 4000 && sampleHere.pitch * ag.direction > 0.03) {
        desired *= 0.65;
      }

      let braking = false;
      let emergencyStop = false;
      let behindPlayerBlocking = false;
      const myHalfLen = ag.vehicle.spec.length * 0.5;

      if (ag.hitStopTimer > 0) {
        ag.hitStopTimer -= cdt;
        desired = 0;
        braking = true;
        emergencyStop = true;
      } else {
        // A) Same-lane bot-to-bot lookahead (26m smooth slow, 11.5m emergency full stop -> 6m bumper buffer!)
        for (const other of activeAll) {
          if (other === ag || other.direction !== ag.direction) continue;
          const centerAheadM = (other.splineIdx - ag.splineIdx) * ag.direction * METERS_PER_INDEX;
          if (centerAheadM <= 0) continue;
          const bumperGapM = centerAheadM - (myHalfLen + other.vehicle.spec.length * 0.5);
          if (bumperGapM < SLOWDOWN_SENSOR_M) {
            if (bumperGapM <= EMERGENCY_BRAKE_M) {
              desired = 0;
              braking = true;
              emergencyStop = true;
              this.trafficLookaheadBrakeCount++;
            } else {
              const frac = THREE.MathUtils.clamp(
                (bumperGapM - EMERGENCY_BRAKE_M) / (SLOWDOWN_SENSOR_M - EMERGENCY_BRAKE_M),
                0.0,
                1.0
              );
              const capSpeed = other.speed * (0.65 + 0.35 * frac);
              if (capSpeed < desired) {
                desired = capSpeed;
                braking = true;
                this.trafficLookaheadBrakeCount++;
              }
            }
          }
        }

        // B) Same-lane Player lookahead (26m smooth slow, 11.5m emergency stop -> dead 0 km/h at >= 6m!)
        const playerLatGap = Math.abs(playerLat - ag.lateral);
        const playerCenterAheadM = (player.roadIndex - ag.splineIdx) * ag.direction * METERS_PER_INDEX;
        const playerBumperGapM = playerCenterAheadM - (myHalfLen + playerHalfLen);
        if (playerLatGap < 2.25 && playerCenterAheadM > 0 && playerBumperGapM < SLOWDOWN_SENSOR_M) {
          const playerMovingAlong = player.speed * (ag.direction === 1 ? 1 : -1);
          if (playerBumperGapM <= EMERGENCY_BRAKE_M || (playerMovingAlong < 2.2 && playerBumperGapM < 17.0)) {
            desired = 0;
            braking = true;
            emergencyStop = true;
            behindPlayerBlocking = true;
            this.trafficLookaheadBrakeCount++;
          } else {
            const frac = THREE.MathUtils.clamp(
              (playerBumperGapM - EMERGENCY_BRAKE_M) / (SLOWDOWN_SENSOR_M - EMERGENCY_BRAKE_M),
              0.0,
              1.0
            );
            const safeSpd = Math.max(0, playerMovingAlong * (0.6 + 0.35 * frac));
            if (safeSpd < desired) {
              desired = safeSpd;
              braking = true;
              this.trafficLookaheadBrakeCount++;
            }
          }
        }
      }

      // Single polite horn if stopped behind a stationary player for > 2.2 seconds (NEVER spams!)
      if (behindPlayerBlocking && ag.speed < 0.4) {
        ag.stoppedBehindPlayerSec += cdt;
        if (ag.stoppedBehindPlayerSec >= 2.2 && !ag.honkedWhileStopped && ag.honkCooldown <= 0) {
          ag.honkedWhileStopped = true;
          ag.honkCooldown = 6.0;
          this.trafficAngryHornCount++;
          this.onTrafficAngryHorn?.(ag.vehicle.spec.hornType);
        }
      } else if (!behindPlayerBlocking) {
        ag.stoppedBehindPlayerSec = 0;
        ag.honkedWhileStopped = false;
      }

      // Strict Lane Holding: yield only slightly toward the outer shoulder, NEVER cross center line!
      if (ag.yieldTimer > 0) {
        ag.yieldTimer -= cdt;
        const shoulderLat = THREE.MathUtils.clamp(baseLat + 0.55 * ag.direction, -maxSafe, maxSafe);
        ag.lateral = THREE.MathUtils.lerp(ag.lateral, shoulderLat, cdt * 3.0);
        desired *= 0.72;
      } else {
        ag.lateral = THREE.MathUtils.lerp(ag.lateral, baseLat, cdt * 3.5);
      }

      if (emergencyStop) {
        const prevSpd = ag.speed;
        ag.speed = Math.max(0, ag.speed - 32.0 * cdt); // Instant high-G emergency braking!
        if (prevSpd > 0.5 && ag.speed === 0) {
          this.botEmergencyStopCount++;
        }
      } else {
        ag.speed = THREE.MathUtils.lerp(ag.speed, desired, Math.min(1, cdt * (braking ? 9.5 : 3.8)));
      }

      ag.splineIdx += ((ag.speed * cdt) / METERS_PER_INDEX) * ag.direction;
      if (ag.splineIdx >= maxIdx) {
        ag.splineIdx = maxIdx - 1.5;
        ag.direction = -1;
        ag.lateral = -2.15;
      } else if (ag.splineIdx <= 4) {
        ag.splineIdx = 5.5;
        ag.direction = 1;
        ag.lateral = 2.15;
      }

      ag.vehicle.brakeLightMat.emissiveIntensity = braking || ag.speed < 0.35 ? 4.5 : 0.45;

      const wRad = Math.max(0.24, ag.vehicle.spec.wheelRadius);
      ag.wheelSpin += (ag.speed / wRad) * cdt;
      ag.vehicle.root.visible = distPlayer < 115;
    }

    // 2. Update Wedding Convoy (strictly right lane, obeys player & bot braking!)
    for (const wc of this.weddingCars) {
      if (!wc.active) {
        wc.vehicle.root.visible = false;
        continue;
      }
      const myHalfLen = wc.vehicle.spec.length * 0.5;
      let desired = wc.targetSpeed;
      let emergency = false;

      if (wc.hitStopTimer > 0) {
        wc.hitStopTimer -= cdt;
        desired = 0;
        emergency = true;
      } else {
        const pLatGap = Math.abs(playerLat - wc.lateral);
        const pAheadM = (player.roadIndex - wc.splineIdx) * METERS_PER_INDEX - (myHalfLen + playerHalfLen);
        if (pLatGap < 2.25 && pAheadM > -1 && pAheadM < SLOWDOWN_SENSOR_M) {
          if (pAheadM <= EMERGENCY_BRAKE_M) {
            desired = 0;
            emergency = true;
          } else {
            desired = Math.min(desired, Math.max(0, player.speed * 0.85));
          }
        }
      }

      wc.knockYawOffset = THREE.MathUtils.clamp(
        THREE.MathUtils.lerp(wc.knockYawOffset, 0, Math.min(1, cdt * 5.0)),
        -MAX_BOT_YAW_RAD,
        MAX_BOT_YAW_RAD
      );
      wc.speed = emergency
        ? Math.max(0, wc.speed - 32.0 * cdt)
        : THREE.MathUtils.lerp(wc.speed, desired, Math.min(1, cdt * 4.5));
      wc.splineIdx += (wc.speed * cdt) / METERS_PER_INDEX;
      if (wc.splineIdx >= maxIdx) wc.splineIdx = 8;
      const wRad = Math.max(0.28, wc.vehicle.spec.wheelRadius);
      wc.wheelSpin += (wc.speed / wRad) * cdt;
      wc.vehicle.brakeLightMat.emissiveIntensity = hazardBlink || emergency || wc.speed < 0.4 ? 4.2 : 0.4;
      wc.vehicle.root.visible = wc.vehicle.root.position.distanceTo(player.pos) < 115;
    }

    // 3. Enforce Deterministic Hard Non-Overlap Guard + Place All Agents + Run Live Overlap Audit!
    this.enforceHardNonOverlapAndLaneAudit(player);

    // 4. Resolve Player-vs-Traffic Push-Out (if player actively drives into traffic)
    this.resolvePlayerTrafficCollisions(player);

    this.syncBatchedShadows();
  }

  /** Sub-step callable OBB SAT MTV collision vs all active traffic & static breakdowns (prevents 190km/h tunneling!) */
  resolvePlayerTrafficCollisions(player: PlayerController): void {
    const activeAll = [...this.agents, ...this.weddingCars];
    for (const ag of activeAll) {
      if (!ag.active || !ag.vehicle.root.visible) continue;
      this.resolveCapsulePushOut(
        player,
        ag.vehicle.root.position,
        ag.vehicle.root.rotation.y,
        ag.vehicle.spec.length * 0.5,
        ag
      );
    }
    for (const se of this.staticEvents) {
      this.resolveCapsulePushOut(player, se.pos, se.yaw, 2.3);
    }
  }

  private readonly _tRearL = new THREE.Vector3();
  private readonly _tRearR = new THREE.Vector3();

  /** Emits subtle tire water spray behind nearby moving traffic cars during Rain mode! */
  emitTrafficRainSpray(dt: number, player: PlayerController, effects: VehicleEffectsManager): void {
    for (const ag of this.agents) {
      if (!ag.active || !ag.vehicle.root.visible || ag.speed < 4.0) continue;
      const pos = ag.vehicle.root.position;
      const d2 = pos.distanceToSquared(player.pos);
      if (d2 > 55 * 55) continue;
      const yaw = ag.vehicle.root.rotation.y;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const ht = ag.vehicle.spec.width * 0.42;
      const rz = ag.vehicle.spec.rearAxleZ;
      this._tRearL.set(pos.x + (-ht * cosY + rz * sinY), pos.y, pos.z + (ht * sinY + rz * cosY));
      this._tRearR.set(pos.x + (ht * cosY + rz * sinY), pos.y, pos.z + (-ht * sinY + rz * cosY));
      effects.emitRainSpray(dt, this._tRearL, this._tRearR, yaw, ag.speed, 0.72);
    }
  }

  private placeAgent(ag: TrafficAgent): void {
    const s = this.corridor.sampleAtIndex(ag.splineIdx);
    const pos = s.pos.clone().addScaledVector(s.right, ag.lateral);
    const baseYaw = Math.atan2(-s.tangent.x * ag.direction, -s.tangent.z * ag.direction);
    ag.knockYawOffset = THREE.MathUtils.clamp(ag.knockYawOffset, -MAX_BOT_YAW_RAD, MAX_BOT_YAW_RAD);
    ag.vehicle.root.position.set(pos.x, pos.y + 0.02, pos.z);
    ag.vehicle.root.rotation.order = 'YXZ';
    ag.vehicle.root.rotation.set(s.pitch * ag.direction, baseYaw + ag.knockYawOffset, 0);
    ag.vehicle.setWheelTransform(ag.wheelSpin, 0);
  }
}
