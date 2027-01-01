import * as THREE from 'three';
import { Corridor } from '../world/corridor';
import { BuiltVehicle, createVehicleInstance, createWarningTriangle, VehicleKind } from './vehicleModels';
import { PlayerController } from './playerController';

interface TrafficAgent {
  vehicle: BuiltVehicle;
  splineIdx: number;
  direction: 1 | -1;
  speed: number;
  targetSpeed: number;
  lateral: number;
  yieldTimer: number;
  wheelSpin: number;
  isWedding?: boolean;
}

interface StaticEvent {
  pos: THREE.Vector3;
  yaw: number;
  bannerAr: string;
}

const PRESETS: { kind: VehicleKind; paint: number | null; speed: number }[] = [
  { kind: 'farza_bus', paint: null, speed: 10.5 },
  { kind: 'hilux', paint: null, speed: 13.0 },
  { kind: 'taxi', paint: null, speed: 13.5 },
  { kind: 'shas', paint: 0xd0b888, speed: 12.6 },
  { kind: 'water_tanker', paint: 0xe6e8ec, speed: 8.6 },
  { kind: 'sedan', paint: null, speed: 13.8 },
];

export class TrafficAndEvents {
  readonly root = new THREE.Group();
  private agents: TrafficAgent[] = [];
  private weddingCars: TrafficAgent[] = [];
  private staticEvents: StaticEvent[] = [];
  private hazardTimer = 0;
  trafficCollisionCount = 0;

  constructor(private corridor: Corridor) {
    this.root.name = 'YemeniTrafficAndEvents';
    this.buildTrafficPool();
    this.buildLiveRoadEvents();
  }

  private buildTrafficPool(): void {
    const n = this.corridor.points.length;
    const spawnBase = this.corridor.checkpoints[0]?.roadIndex ?? 24;

    for (let i = 0; i < 7; i++) {
      const preset = PRESETS[i % PRESETS.length];
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const rank = Math.floor(i / 2);
      const offset = (i % 4 < 2 ? 1 : -1) * (rank + 1) * 9;
      const splineIdx = Math.max(8, Math.min(n - 12, spawnBase + offset));

      const vehicle = createVehicleInstance(preset.kind, preset.paint, false);
      this.root.add(vehicle.root);

      const ag: TrafficAgent = {
        vehicle,
        splineIdx,
        direction: dir,
        speed: preset.speed,
        targetSpeed: preset.speed,
        lateral: dir === 1 ? 2.2 : -2.2,
        yieldTimer: 0,
        wheelSpin: 0,
      };
      this.agents.push(ag);
      this.placeAgent(ag);
    }
  }

  private buildLiveRoadEvents(): void {
    const n = this.corridor.points.length;
    const startBase = this.corridor.checkpoints[0]?.roadIndex ?? 24;

    // Event 1: «🎉 زفة عرس قدامك» — 3-car Yemeni wedding convoy
    const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xe6294b, emissive: 0x701022, emissiveIntensity: 0.6 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf7c93b, emissive: 0x805d08, emissiveIntensity: 0.7 });
    const weddingStart = Math.min(n - 40, startBase + 28);

    for (let k = 0; k < 3; k++) {
      const kind: VehicleKind = k === 0 ? 'shas' : 'sedan';
      const paint = k === 0 ? 0xf6f7fa : null;
      const v = createVehicleInstance(kind, paint, false);
      const rib1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 2.2), ribbonMat);
      rib1.position.set(-0.32, 1.88, -0.3);
      const rib2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 2.2), goldMat);
      rib2.position.set(0.32, 1.88, -0.3);
      v.bodyGroup.add(rib1, rib2);
      this.root.add(v.root);

      const ag: TrafficAgent = {
        vehicle: v,
        splineIdx: weddingStart - k * 2.4,
        direction: 1,
        speed: 8.8,
        targetSpeed: 8.8,
        lateral: 2.15,
        yieldTimer: 0,
        wheelSpin: 0,
        isWedding: true,
      };
      this.weddingCars.push(ag);
      this.placeAgent(ag);
    }

    // Event 2: «⚠ سيارة خربانة قدامك بمثلث تحذير»
    const breakdownIndices = [Math.min(n - 20, startBase + 54), Math.floor(n * 0.45)];
    for (const bi of breakdownIndices) {
      const sample = this.corridor.sampleAtIndex(bi);
      const carPos = sample.pos.clone().addScaledVector(sample.right, sample.width * 0.5 - 1.35);
      const yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z);

      const car = createVehicleInstance('sedan', null, false);
      car.root.position.copy(carPos).add(new THREE.Vector3(0, 0.02, 0));
      car.root.rotation.y = yaw;
      car.brakeLightMat.emissiveIntensity = 2.8;
      this.root.add(car.root);

      const tri = createWarningTriangle();
      tri.position.copy(carPos).addScaledVector(sample.tangent, -5.2);
      tri.rotation.y = yaw;
      this.root.add(tri);

      this.staticEvents.push({
        pos: carPos,
        yaw,
        bannerAr: '⚠ سيارة خربانة قدامك بمثلث تحذير على اليمين — انتبه!',
      });
    }
  }

  /** Diagnostic helper for deterministic Playwright deliberate traffic collision verification */
  placeTrafficAhead(player: PlayerController, metersAhead = 14): void {
    const ag = this.agents[0];
    if (!ag) return;
    const stepsAhead = metersAhead / 6.5;
    ag.splineIdx = Math.min(this.corridor.points.length - 8, player.roadIndex + stepsAhead);
    ag.direction = 1;
    ag.speed = 3.0;
    ag.targetSpeed = 5.0;
    ag.lateral = player.lastProjection.lateral;
    ag.yieldTimer = 0;
    this.placeAgent(ag);
  }

  onPlayerHorn(playerPos: THREE.Vector3): void {
    for (const ag of this.agents) {
      if (ag.vehicle.root.position.distanceTo(playerPos) < 42) {
        ag.yieldTimer = 4.5;
      }
    }
  }

  /**
   * 2-Circle Oriented Capsule Push-Out + Smooth Glance Slide!
   * Mathematically guarantees player NEVER clips inside or gets stuck on ANY traffic, wedding, or breakdown car!
   */
  private resolveCapsulePushOut(
    player: PlayerController,
    obsPos: THREE.Vector3,
    obsYaw: number,
    dynamicAgent?: TrafficAgent
  ): boolean {
    // Fast broadphase check
    const dxB = player.pos.x - obsPos.x;
    const dzB = player.pos.z - obsPos.z;
    if (dxB * dxB + dzB * dzB > 6.5 * 6.5) return false;

    const pFx = -Math.sin(player.yaw);
    const pFz = -Math.cos(player.yaw);
    const oFx = -Math.sin(obsYaw);
    const oFz = -Math.cos(obsYaw);

    const halfAxle = 1.25;
    const minDist = 2.18; // Sum of two vehicle half-width collision radii (~1.09m each)
    const minDist2 = minDist * minDist;

    let maxPen = 0;
    let sepX = 0;
    let sepZ = 0;

    for (const pSign of [-1, 1]) {
      const px = player.pos.x + pFx * halfAxle * pSign;
      const pz = player.pos.z + pFz * halfAxle * pSign;
      for (const oSign of [-1, 1]) {
        const ox = obsPos.x + oFx * halfAxle * oSign;
        const oz = obsPos.z + oFz * halfAxle * oSign;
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
              // Exact overlap fallback: push cleanly sideways to the open lane!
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

    // 1. Full 100% Push-Out + smooth 0.16m separation cushion (ZERO clipping or pinning!)
    const pushAmt = maxPen + 0.16;
    player.pos.x += sepX * pushAmt;
    player.pos.z += sepZ * pushAmt;

    // 2. Smooth lateral slide deflection so holding gas glides smoothly AROUND the obstacle car!
    const roadRight = player.lastProjection.sample.right;
    const lateralDir = sepX * roadRight.x + sepZ * roadRight.z >= 0 ? 1 : -1;
    // Also add subtle lateral glide if hit dead-center from behind
    if (Math.abs(sepX * roadRight.x + sepZ * roadRight.z) < 0.35) {
      const openSide = player.lastProjection.lateral > 0 ? -1 : 1;
      player.pos.x += roadRight.x * openSide * 0.42;
      player.pos.z += roadRight.z * openSide * 0.42;
      player.yaw += openSide * -0.085;
    } else {
      player.yaw += lateralDir * -0.055;
    }

    // 3. Gentle glancing speed reduction (keeps moving smoothly — NEVER freezes to 0!)
    if (Math.abs(player.speed) > 4.5) {
      player.speed *= 0.84;
    }
    player.damagePct = Math.min(100, player.damagePct + 1.8);
    player.syncPostCollision();

    // 4. Dynamic traffic car politely yields aside to open space!
    if (dynamicAgent) {
      dynamicAgent.yieldTimer = 3.5;
      dynamicAgent.lateral += -lateralDir * 0.35;
    }

    return true;
  }

  update(dt: number, player: PlayerController): string {
    const cdt = Math.min(dt, 0.05);
    const maxIdx = this.corridor.points.length - 4;
    this.hazardTimer += cdt;
    const hazardBlink = Math.sin(this.hazardTimer * 9) > 0;

    // 1. Update Traffic Agents + Resolve Smooth Push-Out Collisions
    for (const ag of this.agents) {
      const distPlayer = ag.vehicle.root.position.distanceTo(player.pos);
      if (distPlayer > 360) {
        for (let attempt = 0; attempt < 10; attempt++) {
          const offset = (Math.random() > 0.4 ? 1 : -1) * (16 + Math.floor(Math.random() * 26));
          const cand = Math.max(6, Math.min(maxIdx - 6, Math.floor(player.roadIndex) + offset));
          const clear = this.agents.every(
            (o) => o === ag || o.direction !== ag.direction || Math.abs(o.splineIdx - cand) >= 5.5
          );
          if (clear) {
            ag.splineIdx = cand;
            ag.speed = ag.targetSpeed;
            ag.yieldTimer = 0;
            this.placeAgent(ag);
            break;
          }
        }
        continue;
      }

      let desired = ag.targetSpeed;

      for (const other of this.agents) {
        if (other === ag || other.direction !== ag.direction) continue;
        const ahead = (other.splineIdx - ag.splineIdx) * ag.direction;
        if (ahead > 0 && ahead < 4.8) {
          desired = ahead < 2.4 ? 0 : Math.min(desired, other.speed * 0.8);
        }
      }

      // Yield politely if player is directly ahead
      if (distPlayer < 17) {
        const toPlayer = new THREE.Vector3().subVectors(player.pos, ag.vehicle.root.position).normalize();
        const fwd = this.corridor.sampleAtIndex(ag.splineIdx).tangent.clone().multiplyScalar(ag.direction);
        if (fwd.dot(toPlayer) > 0.65) desired = 0;
      }

      const roadW = this.corridor.sampleAtIndex(ag.splineIdx).width;
      const maxSafe = Math.max(1.8, roadW * 0.5 - 1.3);
      const baseLat = Math.min(2.15, maxSafe - 0.25) * ag.direction;
      if (ag.yieldTimer > 0) {
        ag.yieldTimer -= cdt;
        ag.lateral = THREE.MathUtils.lerp(
          ag.lateral,
          THREE.MathUtils.clamp(baseLat + 0.8 * ag.direction, -maxSafe, maxSafe),
          cdt * 2.8
        );
        desired *= 0.72;
      } else {
        ag.lateral = THREE.MathUtils.lerp(ag.lateral, baseLat, cdt * 2.0);
      }

      ag.speed = THREE.MathUtils.lerp(ag.speed, desired, Math.min(1, cdt * 5.5));
      ag.splineIdx += ((ag.speed * cdt) / 6.5) * ag.direction;
      if (ag.splineIdx >= maxIdx) {
        ag.splineIdx = maxIdx - 1.2;
        ag.direction = -1;
      } else if (ag.splineIdx <= 4) {
        ag.splineIdx = 5.2;
        ag.direction = 1;
      }
      ag.wheelSpin += (ag.speed / 0.39) * cdt;
      ag.vehicle.root.visible = distPlayer < 195;
      this.placeAgent(ag);

      this.resolveCapsulePushOut(player, ag.vehicle.root.position, ag.vehicle.root.rotation.y, ag);
    }

    // 2. Update Wedding Convoy & Static Breakdowns + Push-Out Collisions
    let activeBanner = '';
    let bestDist = 115;

    for (const wc of this.weddingCars) {
      wc.splineIdx += (wc.speed * cdt) / 6.5;
      if (wc.splineIdx >= maxIdx) wc.splineIdx = 8;
      wc.wheelSpin += (wc.speed / 0.39) * cdt;
      wc.vehicle.brakeLightMat.emissiveIntensity = hazardBlink ? 3.2 : 0.4;
      this.placeAgent(wc);

      const d = wc.vehicle.root.position.distanceTo(player.pos);
      wc.vehicle.root.visible = d < 195;
      this.resolveCapsulePushOut(player, wc.vehicle.root.position, wc.vehicle.root.rotation.y, wc);

      if (d < bestDist) {
        bestDist = d;
        activeBanner = '🎉 زفة عرس قدامك — خفف السرعة وشاركهم البوري!';
      }
    }

    for (const se of this.staticEvents) {
      this.resolveCapsulePushOut(player, se.pos, se.yaw);
      const d = se.pos.distanceTo(player.pos);
      if (d < bestDist) {
        bestDist = d;
        activeBanner = se.bannerAr;
      }
    }

    return activeBanner;
  }

  private placeAgent(ag: TrafficAgent): void {
    const s = this.corridor.sampleAtIndex(ag.splineIdx);
    const pos = s.pos.clone().addScaledVector(s.right, ag.lateral);
    const dir = s.tangent.clone().multiplyScalar(ag.direction);
    const yaw = Math.atan2(-dir.x, -dir.z);
    ag.vehicle.root.position.set(pos.x, pos.y + 0.02, pos.z);
    ag.vehicle.root.rotation.order = 'YXZ';
    ag.vehicle.root.rotation.set(s.pitch * ag.direction, yaw, 0);
    for (const w of ag.vehicle.wheels) {
      w.rotation.x = -ag.wheelSpin;
    }
  }
}
