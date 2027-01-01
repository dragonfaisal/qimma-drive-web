import * as THREE from 'three';
import { Corridor } from '../world/corridor';
import {
  BuiltVehicle,
  createVehicleInstance,
  createWarningTriangle,
  VEHICLE_CATALOG,
  VEHICLE_MAP,
  VehicleKind,
} from './vehicleModels';
import { VehicleHornType } from './vehicleCatalog';
import { PlayerController } from './playerController';

interface TrafficAgent {
  vehicle: BuiltVehicle;
  splineIdx: number;
  direction: 1 | -1;
  speed: number;
  targetSpeed: number;
  speedVariance: number;
  lateral: number;
  yieldTimer: number;
  overtakeTimer: number;
  overtakeOffset: number;
  // v8-web Reactive Collision Physics (traffic shoves, brakes, stops briefly & honks!)
  hitStopTimer: number;
  knockSplineVel: number;
  knockLatVel: number;
  knockYawOffset: number;
  honkCooldown: number;
  wheelSpin: number;
  isWedding?: boolean;
}

interface StaticEvent {
  pos: THREE.Vector3;
  yaw: number;
  roadIndex: number;
  bannerAr: string;
}

// Weighted Yemeni Ibb street traffic table (authentic distribution across all 34 models!)
const WEIGHTED_POOL: VehicleKind[] = [];
for (const entry of VEHICLE_CATALOG) {
  for (let i = 0; i < entry.trafficWeight; i++) {
    WEIGHTED_POOL.push(entry.id);
  }
}

const _shadowDummy = new THREE.Object3D();

export class TrafficAndEvents {
  readonly root = new THREE.Group();
  private agents: TrafficAgent[] = [];
  private weddingCars: TrafficAgent[] = [];
  private staticEvents: StaticEvent[] = [];
  private hazardTimer = 0;
  private shadowInstanced: THREE.InstancedMesh | null = null;
  private recycledPool = new Map<VehicleKind, BuiltVehicle[]>();

  // Telemetry & dynamic randomization tracking
  trafficCollisionCount = 0;
  trafficReactionCount = 0;
  trafficAngryHornCount = 0;
  spawnSignature = '';
  weddingStartIdx = 0;
  breakdownIndices: number[] = [];

  onTrafficAngryHorn?: (hornType: VehicleHornType) => void;

  constructor(private corridor: Corridor, contactShadowTex?: THREE.Texture) {
    this.root.name = 'YemeniTrafficAndEvents';
    this.buildDynamicRandomTrafficPool();
    this.buildDynamicRandomEvents();
    if (contactShadowTex) {
      this.initBatchedContactShadows(contactShadowTex);
    }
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
    return THREE.MathUtils.clamp(((maxKmh * 0.34) / 3.6) * variance, 6.2, 16.5);
  }

  /** Truly randomized Yemeni street traffic every run (varied models, spacing, speeds & lanes!) */
  private buildDynamicRandomTrafficPool(): void {
    const n = this.corridor.points.length;
    const spawnBase = this.corridor.checkpoints[0]?.roadIndex ?? 24;
    const poolCount = 14;
    const sigParts: string[] = [];

    for (let i = 0; i < poolCount; i++) {
      const kind = this.pickRandomYemeniKind();
      const dir: 1 | -1 = Math.random() > 0.48 ? 1 : -1;
      const rank = Math.floor(i / 2);
      const sign = i < 10 ? 1 : -1;
      const jitter = (Math.random() - 0.5) * 4.8;
      const offset = sign * (rank + 1) * (6.2 + Math.random() * 2.8) + jitter + (dir === -1 ? 2.5 : 0);
      const splineIdx = Math.max(8, Math.min(n - 12, spawnBase + offset));

      const vehicle = this.acquireTrafficVehicle(kind);
      this.root.add(vehicle.root);

      // Slow heavy trucks vs brisk sedans
      const isHeavy = vehicle.spec.physics.massKg >= 4000;
      const variance = isHeavy ? 0.68 + Math.random() * 0.25 : 0.85 + Math.random() * 0.42;
      const spd = this.cruiseSpeedForKind(kind, variance);

      const ag: TrafficAgent = {
        vehicle,
        splineIdx,
        direction: dir,
        speed: spd,
        targetSpeed: spd,
        speedVariance: variance,
        lateral: dir === 1 ? 2.15 + (Math.random() - 0.5) * 0.35 : -2.15 + (Math.random() - 0.5) * 0.35,
        yieldTimer: 0,
        overtakeTimer: 0,
        overtakeOffset: 0,
        hitStopTimer: 0,
        knockSplineVel: 0,
        knockLatVel: 0,
        knockYawOffset: 0,
        honkCooldown: 0,
        wheelSpin: 0,
      };
      this.agents.push(ag);
      this.placeAgent(ag);
      if (i < 6) sigParts.push(`${kind}@${Math.round(splineIdx)}:${Math.round(spd * 10)}`);
    }
    this.spawnSignature = sigParts.join('|');
  }

  /** Dynamic randomized road events (Wedding Convoy + Breakdown Cars at varied locations every run!) */
  private buildDynamicRandomEvents(): void {
    const n = this.corridor.points.length;
    const startBase = this.corridor.checkpoints[0]?.roadIndex ?? 24;

    // Event 1: Yemeni Wedding Convoy at randomized corridor position!
    const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xe6294b, emissive: 0x701022, emissiveIntensity: 0.6 });
    const weddingStart = Math.min(n - 40, startBase + 26 + Math.floor(Math.random() * 58));
    this.weddingStartIdx = weddingStart;
    const weddingChoices: VehicleKind[][] = [
      ['shas_new', 'lc_300_new', 'corolla_new'],
      ['shas_2000', 'hilux_new', 'camry_old'],
      ['lc70_short', 'shas_new', 'elantra_new'],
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
        splineIdx: weddingStart - k * 2.6,
        direction: 1,
        speed: 8.2 + Math.random() * 1.4,
        targetSpeed: 8.6,
        speedVariance: 1.0,
        lateral: 2.15,
        yieldTimer: 0,
        overtakeTimer: 0,
        overtakeOffset: 0,
        hitStopTimer: 0,
        knockSplineVel: 0,
        knockLatVel: 0,
        knockYawOffset: 0,
        honkCooldown: 0,
        wheelSpin: 0,
        isWedding: true,
      };
      this.weddingCars.push(ag);
      this.placeAgent(ag);
    }

    // Event 2: Broken-down cars with warning triangles at randomized positions!
    const b1 = Math.min(n - 25, startBase + 42 + Math.floor(Math.random() * 55));
    const b2 = Math.min(n - 25, Math.floor(n * (0.34 + Math.random() * 0.24)));
    this.breakdownIndices = [b1, b2];
    const breakdownPool: VehicleKind[] = ['sunny_old', 'corolla_95_taxi', 'dabab_suzuki', 'hilux_old', 'hiace_old'];

    this.breakdownIndices.forEach((bi) => {
      const sample = this.corridor.sampleAtIndex(bi);
      const side = Math.random() > 0.35 ? 1 : -1;
      const carPos = sample.pos.clone().addScaledVector(sample.right, side * (sample.width * 0.5 - 1.35));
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

  /** Diagnostic helper for deterministic Playwright deliberate traffic collision verification */
  placeTrafficAhead(player: PlayerController, metersAhead = 14): void {
    const ag = this.agents[0];
    if (!ag) return;
    const stepsAhead = metersAhead / 6.5;
    ag.splineIdx = Math.min(this.corridor.points.length - 8, player.roadIndex + stepsAhead);
    ag.direction = 1;
    ag.speed = 3.5;
    ag.targetSpeed = 6.0;
    ag.lateral = player.lastProjection.lateral;
    ag.yieldTimer = 0;
    ag.hitStopTimer = 0;
    ag.knockSplineVel = 0;
    ag.knockLatVel = 0;
    ag.knockYawOffset = 0;
    ag.vehicle.root.visible = true;
    this.placeAgent(ag);
  }

  /** Arranges a lively realistic multi-vehicle Yemeni street scene right ahead of the player */
  stageLiveTrafficShowcase(player: PlayerController): void {
    const lineup: { kind: VehicleKind; offsetM: number; lat: number; dir: 1 | -1 }[] = [
      { kind: 'hiace_2012', offsetM: 15, lat: -2.2, dir: -1 },
      { kind: 'dabab_damas', offsetM: 22, lat: 2.25, dir: 1 },
      { kind: 'corolla_95_taxi', offsetM: 31, lat: -2.15, dir: -1 },
      { kind: 'water_tanker_small', offsetM: 42, lat: 2.25, dir: 1 },
      { kind: 'hilux_new', offsetM: 52, lat: -2.2, dir: -1 },
      { kind: 'ambulance_ye', offsetM: 64, lat: 2.2, dir: 1 },
      { kind: 'coaster_bus', offsetM: 76, lat: -2.2, dir: -1 },
    ];
    lineup.forEach((slot, i) => {
      const ag = this.agents[i];
      if (!ag) return;
      if (ag.vehicle.kind !== slot.kind) {
        this.releaseTrafficVehicle(ag.vehicle);
        ag.vehicle = this.acquireTrafficVehicle(slot.kind);
        this.root.add(ag.vehicle.root);
      }
      ag.splineIdx = Math.min(this.corridor.points.length - 8, player.roadIndex + slot.offsetM / 6.5);
      ag.direction = slot.dir;
      ag.lateral = slot.lat;
      ag.speed = this.cruiseSpeedForKind(slot.kind) * 0.7;
      ag.targetSpeed = this.cruiseSpeedForKind(slot.kind);
      ag.yieldTimer = 0;
      ag.hitStopTimer = 0;
      ag.vehicle.root.visible = true;
      this.placeAgent(ag);
    });
    this.syncBatchedShadows();
  }

  getActivePoolSummary(): {
    activeCount: number;
    visibleCount: number;
    uniqueKinds: string[];
    trafficReactionCount: number;
    trafficAngryHornCount: number;
    spawnSignature: string;
    weddingStartIdx: number;
    breakdownIndices: number[];
  } {
    const vis = this.agents.filter((a) => a.vehicle.root.visible);
    const kinds = [...new Set(this.agents.map((a) => a.vehicle.kind))];
    return {
      activeCount: this.agents.length,
      visibleCount: vis.length,
      uniqueKinds: kinds,
      trafficReactionCount: this.trafficReactionCount,
      trafficAngryHornCount: this.trafficAngryHornCount,
      spawnSignature: this.spawnSignature,
      weddingStartIdx: this.weddingStartIdx,
      breakdownIndices: [...this.breakdownIndices],
    };
  }

  onPlayerHorn(playerPos: THREE.Vector3): void {
    for (const ag of this.agents) {
      if (ag.vehicle.root.position.distanceTo(playerPos) < 42) {
        ag.yieldTimer = 4.5;
      }
    }
  }

  /** Emergency Siren (Police / Ambulance): clears traffic ahead & pulls cars smoothly to the road edge! */
  onEmergencySiren(playerPos: THREE.Vector3): void {
    for (const ag of this.agents) {
      if (ag.vehicle.root.position.distanceTo(playerPos) < 62) {
        ag.yieldTimer = Math.max(ag.yieldTimer, 3.2);
      }
    }
  }

  /**
   * Reactive 2-Circle Oriented Capsule Push-Out + Glance Slide!
   * BOTH player AND traffic car react physically (traffic shoves, twists, brakes hard, stops briefly & honks angrily!).
   */
  private resolveCapsulePushOut(
    player: PlayerController,
    obsPos: THREE.Vector3,
    obsYaw: number,
    obsHalfLen = 2.4,
    dynamicAgent?: TrafficAgent
  ): boolean {
    const dxB = player.pos.x - obsPos.x;
    const dzB = player.pos.z - obsPos.z;
    const broadR = obsHalfLen + 4.4;
    if (dxB * dxB + dzB * dzB > broadR * broadR) return false;

    const pFx = -Math.sin(player.yaw);
    const pFz = -Math.cos(player.yaw);
    const oFx = -Math.sin(obsYaw);
    const oFz = -Math.cos(obsYaw);

    const pAxle = Math.max(1.0, player.vehicle.spec.length * 0.27);
    const oAxle = Math.max(1.0, obsHalfLen * 0.55);
    const minDist = 2.18;
    const minDist2 = minDist * minDist;

    let maxPen = 0;
    let sepX = 0;
    let sepZ = 0;

    for (const pSign of [-1, 1]) {
      const px = player.pos.x + pFx * pAxle * pSign;
      const pz = player.pos.z + pFz * pAxle * pSign;
      for (const oSign of [-1, 1]) {
        const ox = obsPos.x + oFx * oAxle * oSign;
        const oz = obsPos.z + oFz * oAxle * oSign;
        const dx = px - ox;
        const dz = pz - oz;
        const d2 = dx * dx + dz * dz;
        if (d2 < minDist2) {
          const d = Math.sqrt(d2);
          const pen = minDist - d;
          if (pen > maxPen) {
            maxPen = pen;
            if (d > 0.001) {
              sepX = dx / d;
              sepZ = dz / d;
            } else {
              const r = player.lastProjection.sample.right;
              const side = player.lastProjection.lateral >= 0 ? -1 : 1;
              sepX = r.x * side;
              sepZ = r.z * side;
            }
          }
        }
      }
    }

    if (maxPen <= 0) return false;

    this.trafficCollisionCount++;

    const playerMass = player.vehicle.spec.physics.massKg;
    const otherMass = dynamicAgent ? dynamicAgent.vehicle.spec.physics.massKg : 2600;
    const massRatio = THREE.MathUtils.clamp(otherMass / (playerMass + otherMass), 0.16, 0.86);

    // Push player cleanly out (never stuck!)
    const pushAmt = maxPen + 0.20;
    player.pos.x += sepX * pushAmt * (0.55 + massRatio * 0.45);
    player.pos.z += sepZ * pushAmt * (0.55 + massRatio * 0.45);

    const roadRight = player.lastProjection.sample.right;
    const roadTan = player.lastProjection.sample.tangent;
    const lateralDir = sepX * roadRight.x + sepZ * roadRight.z >= 0 ? 1 : -1;
    if (Math.abs(sepX * roadRight.x + sepZ * roadRight.z) < 0.35) {
      const openSide = player.lastProjection.lateral > 0 ? -1 : 1;
      player.pos.x += roadRight.x * openSide * 0.48;
      player.pos.z += roadRight.z * openSide * 0.48;
      player.yaw += openSide * -0.09;
      player.velYaw += openSide * -0.07;
    } else {
      player.yaw += lateralDir * -0.06;
      player.velYaw += lateralDir * -0.045;
    }

    const otherSpeed = dynamicAgent ? dynamicAgent.speed * (dynamicAgent.direction === 1 ? 1 : -1) : 0;
    const relSpeedKmh = Math.max(player.getSpeedKmh() * 0.65, Math.abs(player.speed - otherSpeed) * 3.6);

    if (relSpeedKmh >= 10) {
      const contactPos = new THREE.Vector3(
        (player.pos.x + obsPos.x) * 0.5,
        player.pos.y + 0.65,
        (player.pos.z + obsPos.z) * 0.5
      );
      const damageDelta = THREE.MathUtils.clamp((relSpeedKmh / 3.4) * (0.65 + massRatio * 0.7), 3.2, 26.0);
      player.registerCollisionImpact(relSpeedKmh, contactPos, damageDelta);

      const retain = THREE.MathUtils.clamp(0.90 - massRatio * 0.28, 0.58, 0.88);
      player.speed *= retain;
    }
    player.syncPostCollision();

    // =========================================================================
    // REACTIVE TRAFFIC VEHICLE PHYSICS (shoves forward/sideways, slams brakes,
    // pauses momentarily & honks an angry horn!)
    // =========================================================================
    if (dynamicAgent) {
      this.trafficReactionCount++;
      const impulseToOther = (1.0 - massRatio) * Math.max(2.8, Math.min(14.0, relSpeedKmh * 0.16));
      const fwdDot = (-sepX) * roadTan.x + (-sepZ) * roadTan.z;
      dynamicAgent.knockSplineVel = THREE.MathUtils.clamp(fwdDot * impulseToOther * 0.55, -2.5, 3.2);
      dynamicAgent.knockLatVel = -lateralDir * Math.min(5.2, 1.8 + impulseToOther * 0.42);
      dynamicAgent.knockYawOffset = THREE.MathUtils.clamp(-lateralDir * 0.24 * (1 - massRatio + 0.3), -0.32, 0.32);
      dynamicAgent.hitStopTimer = 2.3;
      dynamicAgent.yieldTimer = 3.8;
      dynamicAgent.speed = Math.min(dynamicAgent.speed * 0.25, 2.2);
      dynamicAgent.vehicle.brakeLightMat.emissiveIntensity = 4.6;

      if (dynamicAgent.honkCooldown <= 0) {
        dynamicAgent.honkCooldown = 3.2;
        this.trafficAngryHornCount++;
        this.onTrafficAngryHorn?.(dynamicAgent.vehicle.spec.hornType);
      }
      this.placeAgent(dynamicAgent);
    }

    return true;
  }

  private syncBatchedShadows(): void {
    if (!this.shadowInstanced) return;
    let idx = 0;
    const allAgents = [...this.agents, ...this.weddingCars];
    for (const ag of allAgents) {
      if (idx >= this.shadowInstanced.count) break;
      if (ag.vehicle.root.visible) {
        const sp = ag.vehicle.spec;
        _shadowDummy.position.set(ag.vehicle.root.position.x, ag.vehicle.root.position.y + 0.03, ag.vehicle.root.position.z);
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

  update(dt: number, player: PlayerController): void {
    const cdt = Math.min(dt, 0.05);
    const maxIdx = this.corridor.points.length - 4;
    this.hazardTimer += cdt;
    const hazardBlink = Math.sin(this.hazardTimer * 9) > 0;

    // Emergency siren clears traffic automatically!
    if (player.specialActive && player.vehicle.spec.specialAbility === 'siren') {
      this.onEmergencySiren(player.pos);
    }

    // 1. Update Dynamic Random Traffic Pool
    for (const ag of this.agents) {
      if (ag.honkCooldown > 0) ag.honkCooldown -= cdt;

      const distPlayer = ag.vehicle.root.position.distanceTo(player.pos);
      if (distPlayer > 250) {
        for (let attempt = 0; attempt < 10; attempt++) {
          const offset = (Math.random() > 0.35 ? 1 : -1) * (14 + Math.floor(Math.random() * 24));
          const cand = Math.max(6, Math.min(maxIdx - 6, Math.floor(player.roadIndex) + offset));
          const clear = this.agents.every(
            (o) => o === ag || o.direction !== ag.direction || Math.abs(o.splineIdx - cand) >= 5.2
          );
          if (clear) {
            const nextKind = this.pickRandomYemeniKind();
            if (nextKind !== ag.vehicle.kind) {
              this.releaseTrafficVehicle(ag.vehicle);
              ag.vehicle = this.acquireTrafficVehicle(nextKind);
              this.root.add(ag.vehicle.root);
            }
            const isHeavy = ag.vehicle.spec.physics.massKg >= 4000;
            ag.speedVariance = isHeavy ? 0.68 + Math.random() * 0.25 : 0.85 + Math.random() * 0.42;
            ag.splineIdx = cand;
            ag.targetSpeed = this.cruiseSpeedForKind(ag.vehicle.kind, ag.speedVariance);
            ag.speed = ag.targetSpeed;
            ag.yieldTimer = 0;
            ag.hitStopTimer = 0;
            ag.knockSplineVel = 0;
            ag.knockLatVel = 0;
            ag.knockYawOffset = 0;
            this.placeAgent(ag);
            break;
          }
        }
        continue;
      }

      const sampleHere = this.corridor.sampleAtIndex(ag.splineIdx);
      const roadW = sampleHere.width;
      const maxSafe = Math.max(1.8, roadW * 0.5 - 1.25);
      const baseLat = Math.min(2.15, maxSafe - 0.25) * ag.direction;

      // Apply decaying post-collision shove/knockback physics!
      if (Math.abs(ag.knockSplineVel) > 0.02 || Math.abs(ag.knockLatVel) > 0.02 || Math.abs(ag.knockYawOffset) > 0.005) {
        ag.splineIdx = THREE.MathUtils.clamp(ag.splineIdx + ag.knockSplineVel * cdt, 4, maxIdx);
        ag.lateral = THREE.MathUtils.clamp(ag.lateral + ag.knockLatVel * cdt, -maxSafe, maxSafe);
        ag.knockSplineVel *= Math.max(0, 1 - cdt * 4.5);
        ag.knockLatVel *= Math.max(0, 1 - cdt * 4.8);
        ag.knockYawOffset = THREE.MathUtils.lerp(ag.knockYawOffset, 0, Math.min(1, cdt * 2.6));
      }

      let desired = ag.targetSpeed;
      // Heavy trucks visibly slow down on Ba'dan uphill climbs!
      if (ag.vehicle.spec.physics.massKg >= 4000 && sampleHere.pitch * ag.direction > 0.03) {
        desired *= 0.62;
      }

      let brakingHard = false;

      // Post-collision reactive brake & pause!
      if (ag.hitStopTimer > 0) {
        ag.hitStopTimer -= cdt;
        desired = 0;
        brakingHard = true;
      } else {
        // Safe spacing + occasional dynamic lane-change/overtake of slow vehicles ahead!
        for (const other of this.agents) {
          if (other === ag || other.direction !== ag.direction) continue;
          const ahead = (other.splineIdx - ag.splineIdx) * ag.direction;
          if (ahead > 0 && ahead < 5.2) {
            if (ahead < 2.6) {
              desired = 0;
              brakingHard = true;
            } else {
              desired = Math.min(desired, other.speed * 0.85);
              // Brisk lighter cars occasionally initiate a quick overtake shift when clear!
              if (ag.overtakeTimer <= 0 && ag.vehicle.spec.physics.massKg < 2500 && other.speed < ag.targetSpeed * 0.78 && Math.random() < 0.04) {
                ag.overtakeTimer = 3.2;
                ag.overtakeOffset = -1.6 * ag.direction;
              }
            }
          }
        }

        // Player cut-off detection: traffic brakes & honks angrily if player cuts right in front!
        if (distPlayer < 16) {
          const toPlayer = new THREE.Vector3().subVectors(player.pos, ag.vehicle.root.position).normalize();
          const fwd = sampleHere.tangent.clone().multiplyScalar(ag.direction);
          if (fwd.dot(toPlayer) > 0.68) {
            desired = 0;
            brakingHard = true;
            if (distPlayer < 12 && ag.honkCooldown <= 0 && Math.random() < 0.12) {
              ag.honkCooldown = 4.5;
              this.trafficAngryHornCount++;
              this.onTrafficAngryHorn?.(ag.vehicle.spec.hornType);
            }
          }
        }
      }

      if (ag.overtakeTimer > 0) {
        ag.overtakeTimer -= cdt;
        if (ag.overtakeTimer <= 0) ag.overtakeOffset = 0;
      }

      if (ag.yieldTimer > 0) {
        ag.yieldTimer -= cdt;
        ag.lateral = THREE.MathUtils.lerp(
          ag.lateral,
          THREE.MathUtils.clamp(baseLat + 0.95 * ag.direction, -maxSafe, maxSafe),
          cdt * 3.0
        );
        desired *= 0.68;
      } else {
        const targetLat = THREE.MathUtils.clamp(baseLat + ag.overtakeOffset, -maxSafe, maxSafe);
        ag.lateral = THREE.MathUtils.lerp(ag.lateral, targetLat, cdt * 2.2);
      }

      ag.speed = THREE.MathUtils.lerp(ag.speed, desired, Math.min(1, cdt * (brakingHard ? 9.0 : 4.5)));
      ag.splineIdx += ((ag.speed * cdt) / 6.5) * ag.direction;
      if (ag.splineIdx >= maxIdx) {
        ag.splineIdx = maxIdx - 1.2;
        ag.direction = -1;
      } else if (ag.splineIdx <= 4) {
        ag.splineIdx = 5.2;
        ag.direction = 1;
      }

      ag.vehicle.brakeLightMat.emissiveIntensity = brakingHard ? 4.4 : 0.45;

      const wRad = Math.max(0.24, ag.vehicle.spec.wheelRadius);
      ag.wheelSpin += (ag.speed / wRad) * cdt;
      ag.vehicle.root.visible = distPlayer < 145;
      this.placeAgent(ag);

      this.resolveCapsulePushOut(player, ag.vehicle.root.position, ag.vehicle.root.rotation.y, ag.vehicle.spec.length * 0.5, ag);
    }

    // 2. Update Wedding Convoy & Static Breakdowns
    for (const wc of this.weddingCars) {
      if (wc.hitStopTimer > 0) {
        wc.hitStopTimer -= cdt;
        wc.speed = THREE.MathUtils.lerp(wc.speed, 0, Math.min(1, cdt * 8));
      } else {
        wc.speed = THREE.MathUtils.lerp(wc.speed, wc.targetSpeed, Math.min(1, cdt * 3));
      }
      wc.splineIdx += (wc.speed * cdt) / 6.5;
      if (wc.splineIdx >= maxIdx) wc.splineIdx = 8;
      const wRad = Math.max(0.28, wc.vehicle.spec.wheelRadius);
      wc.wheelSpin += (wc.speed / wRad) * cdt;
      wc.vehicle.brakeLightMat.emissiveIntensity = hazardBlink || wc.hitStopTimer > 0 ? 3.8 : 0.4;
      const d = wc.vehicle.root.position.distanceTo(player.pos);
      wc.vehicle.root.visible = d < 145;
      this.placeAgent(wc);
      this.resolveCapsulePushOut(player, wc.vehicle.root.position, wc.vehicle.root.rotation.y, wc.vehicle.spec.length * 0.5, wc);
    }

    for (const se of this.staticEvents) {
      this.resolveCapsulePushOut(player, se.pos, se.yaw, 2.3);
    }

    this.syncBatchedShadows();
  }

  private placeAgent(ag: TrafficAgent): void {
    const s = this.corridor.sampleAtIndex(ag.splineIdx);
    const pos = s.pos.clone().addScaledVector(s.right, ag.lateral);
    const baseYaw = Math.atan2(-s.tangent.x * ag.direction, -s.tangent.z * ag.direction);
    ag.vehicle.root.position.set(pos.x, pos.y + 0.02, pos.z);
    ag.vehicle.root.rotation.order = 'YXZ';
    ag.vehicle.root.rotation.set(s.pitch * ag.direction, baseYaw + ag.knockYawOffset, 0);
    ag.vehicle.setWheelTransform(ag.wheelSpin, 0);
  }
}
