import * as THREE from 'three';
import { Corridor } from '../world/corridor';
import { BuiltVehicle, createVehicleMesh, createWarningTriangle, VehicleKind } from './vehicleModels';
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
  bannerAr: string;
}

const PRESETS: { kind: VehicleKind; paint: number; speed: number }[] = [
  { kind: 'farza_bus', paint: 0xf4f4f0, speed: 10.5 },
  { kind: 'hilux', paint: 0xdce0e5, speed: 13.0 },
  { kind: 'taxi', paint: 0xf2bf24, speed: 13.5 },
  { kind: 'shas', paint: 0xd0b888, speed: 12.6 },
  { kind: 'water_tanker', paint: 0xe6e8ec, speed: 8.6 },
  { kind: 'sedan', paint: 0x324b6b, speed: 13.8 },
];

export class TrafficAndEvents {
  readonly root = new THREE.Group();
  private agents: TrafficAgent[] = [];
  private weddingCars: TrafficAgent[] = [];
  private staticEvents: StaticEvent[] = [];
  private hazardTimer = 0;

  constructor(private corridor: Corridor) {
    this.root.name = 'YemeniTrafficAndEvents';
    this.buildTrafficPool();
    this.buildLiveRoadEvents();
  }

  private buildTrafficPool(): void {
    const n = this.corridor.points.length;
    const spawnBase = this.corridor.checkpoints[0]?.roadIndex ?? 12;

    // 10 clean lane-following Yemeni vehicles strictly spaced >= 4 steps (~56m) apart!
    for (let i = 0; i < 10; i++) {
      const preset = PRESETS[i % PRESETS.length];
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const rank = Math.floor(i / 2);
      const offset = (i % 4 < 2 ? 1 : -1) * (rank + 1) * 4;
      const splineIdx = Math.max(4, Math.min(n - 6, spawnBase + offset));

      const vehicle = createVehicleMesh(preset.kind, preset.paint, false);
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
    const startBase = this.corridor.checkpoints[0]?.roadIndex ?? 12;

    // Event 1: «🎉 زفة عرس قدامك» — 3-car Yemeni wedding convoy with festive roof ribbons & blinking hazards!
    const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xe6294b, emissive: 0x701022, emissiveIntensity: 0.6 });
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xf7c93b, emissive: 0x805d08, emissiveIntensity: 0.7 });
    const weddingStart = Math.min(n - 20, startBase + 14);

    for (let k = 0; k < 3; k++) {
      const kind: VehicleKind = k === 0 ? 'shas' : 'sedan';
      const paint = k === 0 ? 0xf6f7fa : k === 1 ? 0xd9c28f : 0x26486e;
      const v = createVehicleMesh(kind, paint, false);
      // Festive Yemeni wedding hood/roof ribbons
      const rib1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 2.2), ribbonMat);
      rib1.position.set(-0.32, 1.82, -0.3);
      const rib2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 2.2), goldMat);
      rib2.position.set(0.32, 1.82, -0.3);
      v.bodyGroup.add(rib1, rib2);
      this.root.add(v.root);

      const ag: TrafficAgent = {
        vehicle: v,
        splineIdx: weddingStart - k * 1.15,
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

    // Event 2: «⚠ سيارة خربانة قدامك بمثلث تحذير» (two clear locations: Ibb urban + Ba'dan ascent!)
    const breakdownIndices = [Math.min(n - 10, startBase + 26), Math.floor(n * 0.45)];
    for (const bi of breakdownIndices) {
      const sample = this.corridor.sampleAtIndex(bi);
      const carPos = sample.pos.clone().addScaledVector(sample.right, sample.width * 0.5 - 1.35);
      const yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z);

      const car = createVehicleMesh('sedan', 0x8f2924, false);
      car.root.position.copy(carPos).add(new THREE.Vector3(0, 0.02, 0));
      car.root.rotation.y = yaw;
      car.brakeLightMat.emissiveIntensity = 2.6;
      this.root.add(car.root);

      // Glowing Red Reflective Warning Triangle placed clearly behind the broken-down car!
      const tri = createWarningTriangle();
      tri.position.copy(carPos).addScaledVector(sample.tangent, -5.2);
      tri.rotation.y = yaw;
      this.root.add(tri);

      this.staticEvents.push({
        pos: carPos,
        bannerAr: '⚠ سيارة خربانة قدامك بمثلث تحذير على اليمين — انتبه!',
      });
    }
  }

  onPlayerHorn(playerPos: THREE.Vector3): void {
    for (const ag of this.agents) {
      if (ag.vehicle.root.position.distanceTo(playerPos) < 42) {
        ag.yieldTimer = 4.5;
      }
    }
  }

  update(dt: number, player: PlayerController): string {
    const cdt = Math.min(dt, 0.05);
    const maxIdx = this.corridor.points.length - 3;
    this.hazardTimer += cdt;
    const hazardBlink = Math.sin(this.hazardTimer * 9) > 0;

    // 1. Update Traffic Agents (STRICT anti-overlap gap >= 2.3 steps ~34m!)
    for (const ag of this.agents) {
      const distPlayer = ag.vehicle.root.position.distanceTo(player.pos);
      if (distPlayer > 360) {
        // Recycle into a guaranteed clear slot near the player
        for (let attempt = 0; attempt < 10; attempt++) {
          const offset = (Math.random() > 0.4 ? 1 : -1) * (8 + Math.floor(Math.random() * 14));
          const cand = Math.max(3, Math.min(maxIdx - 3, Math.floor(player.roadIndex) + offset));
          const clear = this.agents.every(
            (o) => o === ag || o.direction !== ag.direction || Math.abs(o.splineIdx - cand) >= 2.5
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

      // Same-lane safety spacing (ZERO overlap!)
      for (const other of this.agents) {
        if (other === ag || other.direction !== ag.direction) continue;
        const ahead = (other.splineIdx - ag.splineIdx) * ag.direction;
        if (ahead > 0 && ahead < 2.2) {
          desired = ahead < 1.15 ? 0 : Math.min(desired, other.speed * 0.8);
        }
      }

      // Yield politely if player is directly ahead
      if (distPlayer < 17) {
        const toPlayer = new THREE.Vector3().subVectors(player.pos, ag.vehicle.root.position).normalize();
        const fwd = this.corridor.sampleAtIndex(ag.splineIdx).tangent.clone().multiplyScalar(ag.direction);
        if (fwd.dot(toPlayer) > 0.65) desired = 0;
      }

      // Soft bump interaction with player (never locks or flips!)
      if (distPlayer < 3.4) {
        const push = new THREE.Vector3().subVectors(player.pos, ag.vehicle.root.position);
        push.y = 0;
        if (push.lengthSq() > 0.01) {
          push.normalize();
          player.pos.addScaledVector(push, 0.25);
          player.speed *= 0.65;
          player.damagePct = Math.min(100, player.damagePct + 2.5);
        }
      }

      const roadW = this.corridor.sampleAtIndex(ag.splineIdx).width;
      const maxSafe = Math.max(1.8, roadW * 0.5 - 1.3);
      const baseLat = Math.min(2.15, maxSafe - 0.25) * ag.direction;
      if (ag.yieldTimer > 0) {
        ag.yieldTimer -= cdt;
        ag.lateral = THREE.MathUtils.lerp(ag.lateral, THREE.MathUtils.clamp(baseLat + 0.7 * ag.direction, -maxSafe, maxSafe), cdt * 2.5);
        desired *= 0.7;
      } else {
        ag.lateral = THREE.MathUtils.lerp(ag.lateral, baseLat, cdt * 2.0);
      }

      ag.speed = THREE.MathUtils.lerp(ag.speed, desired, Math.min(1, cdt * 5.5));
      ag.splineIdx += ((ag.speed * cdt) / 14.5) * ag.direction;
      if (ag.splineIdx >= maxIdx) {
        ag.splineIdx = maxIdx - 0.6;
        ag.direction = -1;
      } else if (ag.splineIdx <= 2) {
        ag.splineIdx = 2.6;
        ag.direction = 1;
      }
      ag.wheelSpin += (ag.speed / 0.38) * cdt;
      this.placeAgent(ag);
    }

    // 2. Update Wedding Convoy & Compute Active Live Event Banner
    let activeBanner = '';
    let bestDist = 115;

    for (const wc of this.weddingCars) {
      wc.splineIdx += (wc.speed * cdt) / 14.5;
      if (wc.splineIdx >= maxIdx) wc.splineIdx = 4;
      wc.wheelSpin += (wc.speed / 0.38) * cdt;
      wc.vehicle.brakeLightMat.emissiveIntensity = hazardBlink ? 3.2 : 0.4;
      this.placeAgent(wc);

      const d = wc.vehicle.root.position.distanceTo(player.pos);
      if (d < bestDist) {
        bestDist = d;
        activeBanner = '🎉 زفة عرس قدامك — خفف السرعة وشاركهم البوري!';
      }
    }

    for (const se of this.staticEvents) {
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
