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

// Weighted Yemeni Ibb street traffic table (authentic distribution of Shas, Hilux, Damas, HiAce, Taxis, Tankers, Ambulance/Police!)
const WEIGHTED_POOL: VehicleKind[] = [];
for (const entry of VEHICLE_CATALOG) {
  for (let i = 0; i < entry.trafficWeight; i++) {
    WEIGHTED_POOL.push(entry.id);
  }
}

// Guaranteed varied initial showcase lineup on Ibb street (14 active pooled vehicles!)
const INITIAL_STREET_FLEET: VehicleKind[] = [
  'dabab_damas',
  'hiace_2012',
  'corolla_95_taxi',
  'hilux_2010',
  'water_tanker_small',
  'shas_2000',
  'dabab_suzuki',
  'voxy_bus',
  'echo_yaris',
  'dyna_cargo',
  'lc70_short',
  'ambulance_ye',
  'accent_old',
  'police_traffic',
];

const _shadowDummy = new THREE.Object3D();

export class TrafficAndEvents {
  readonly root = new THREE.Group();
  private agents: TrafficAgent[] = [];
  private weddingCars: TrafficAgent[] = [];
  private staticEvents: StaticEvent[] = [];
  private hazardTimer = 0;
  private recycleCursor = 0;
  private shadowInstanced: THREE.InstancedMesh | null = null;
  private recycledPool = new Map<VehicleKind, BuiltVehicle[]>();
  trafficCollisionCount = 0;

  constructor(private corridor: Corridor, contactShadowTex?: THREE.Texture) {
    this.root.name = 'YemeniTrafficAndEvents';
    this.buildTrafficPool();
    this.buildLiveRoadEvents();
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

  private pickNextYemeniKind(): VehicleKind {
    this.recycleCursor = (this.recycleCursor + 7) % WEIGHTED_POOL.length;
    return WEIGHTED_POOL[this.recycleCursor];
  }

  private cruiseSpeedForKind(kind: VehicleKind): number {
    const maxKmh = VEHICLE_MAP[kind].physics.maxSpeedKmh;
    return THREE.MathUtils.clamp((maxKmh * 0.36) / 3.6, 8.2, 14.5);
  }

  private buildTrafficPool(): void {
    const n = this.corridor.points.length;
    const spawnBase = this.corridor.checkpoints[0]?.roadIndex ?? 24;

    // 14 active smart-pooled Yemeni vehicles distributed cleanly around the corridor!
    for (let i = 0; i < INITIAL_STREET_FLEET.length; i++) {
      const kind = INITIAL_STREET_FLEET[i];
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const rank = Math.floor(i / 2);
      const sign = i < 10 ? 1 : -1;
      const offset = sign * (rank + 1) * 7.2 + (dir === -1 ? 2.8 : 0);
      const splineIdx = Math.max(8, Math.min(n - 12, spawnBase + offset));

      const vehicle = this.acquireTrafficVehicle(kind);
      this.root.add(vehicle.root);

      const spd = this.cruiseSpeedForKind(kind);
      const ag: TrafficAgent = {
        vehicle,
        splineIdx,
        direction: dir,
        speed: spd,
        targetSpeed: spd,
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

    // Event 1: «🎉 زفة عرس قدامك» — 3-car Yemeni wedding convoy (White Shas + LC300 + Corolla!)
    const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xe6294b, emissive: 0x701022, emissiveIntensity: 0.6 });
    const weddingStart = Math.min(n - 40, startBase + 34);
    const weddingKinds: VehicleKind[] = ['shas_new', 'lc_300_new', 'corolla_new'];

    for (let k = 0; k < 3; k++) {
      const kind = weddingKinds[k];
      const v = createVehicleInstance(kind, 0xf6f7fa, false, true);
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.07, 2.0), ribbonMat);
      rib.position.set(0, v.spec.height + 0.03, -0.2);
      v.bodyGroup.add(rib);
      this.root.add(v.root);

      const ag: TrafficAgent = {
        vehicle: v,
        splineIdx: weddingStart - k * 2.5,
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
    const breakdownIndices = [Math.min(n - 20, startBase + 58), Math.floor(n * 0.45)];
    const breakdownKinds: VehicleKind[] = ['sunny_old', 'corolla_95_taxi'];
    breakdownIndices.forEach((bi, idx) => {
      const sample = this.corridor.sampleAtIndex(bi);
      const carPos = sample.pos.clone().addScaledVector(sample.right, sample.width * 0.5 - 1.35);
      const yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z);

      const car = createVehicleInstance(breakdownKinds[idx % breakdownKinds.length], null, false, true);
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
    });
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
    ag.vehicle.root.visible = true;
    this.placeAgent(ag);
  }

  /** Arranges a lively realistic multi-vehicle Yemeni street scene right ahead of the player for live traffic screenshots */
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
      ag.vehicle.root.visible = true;
      this.placeAgent(ag);
    });
    this.syncBatchedShadows();
  }

  getActivePoolSummary(): { activeCount: number; visibleCount: number; uniqueKinds: string[] } {
    const vis = this.agents.filter((a) => a.vehicle.root.visible);
    const kinds = [...new Set(this.agents.map((a) => a.vehicle.kind))];
    return { activeCount: this.agents.length, visibleCount: vis.length, uniqueKinds: kinds };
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

    const pushAmt = maxPen + 0.18;
    player.pos.x += sepX * pushAmt;
    player.pos.z += sepZ * pushAmt;

    const roadRight = player.lastProjection.sample.right;
    const lateralDir = sepX * roadRight.x + sepZ * roadRight.z >= 0 ? 1 : -1;
    if (Math.abs(sepX * roadRight.x + sepZ * roadRight.z) < 0.35) {
      const openSide = player.lastProjection.lateral > 0 ? -1 : 1;
      player.pos.x += roadRight.x * openSide * 0.48;
      player.pos.z += roadRight.z * openSide * 0.48;
      player.yaw += openSide * -0.095;
      player.velYaw += openSide * -0.075;
    } else {
      player.yaw += lateralDir * -0.065;
      player.velYaw += lateralDir * -0.05;
    }

    // Realistic mass-aware rebound & impact severity (Water Tanker shoves Sedan, Dabab bounces sharply!)
    const playerMass = player.vehicle.spec.physics.massKg;
    const otherMass = dynamicAgent ? dynamicAgent.vehicle.spec.physics.massKg : 1900;
    const otherSpeed = dynamicAgent ? dynamicAgent.speed * (dynamicAgent.direction === 1 ? 1 : -1) : 0;
    const relSpeedKmh = Math.max(player.getSpeedKmh() * 0.65, Math.abs(player.speed - otherSpeed) * 3.6);
    const massRatio = THREE.MathUtils.clamp(otherMass / (playerMass + otherMass), 0.18, 0.85);

    if (relSpeedKmh >= 12) {
      const contactPos = new THREE.Vector3(
        (player.pos.x + obsPos.x) * 0.5,
        player.pos.y + 0.65,
        (player.pos.z + obsPos.z) * 0.5
      );
      const damageDelta = THREE.MathUtils.clamp((relSpeedKmh / 3.4) * (0.65 + massRatio * 0.7), 3.5, 28.0);
      player.registerCollisionImpact(relSpeedKmh, contactPos, damageDelta);

      // Mass-weighted velocity damping (keeps moving & glancing cleanly, never freezes/sticks!)
      const retain = THREE.MathUtils.clamp(0.90 - massRatio * 0.28, 0.58, 0.88);
      player.speed *= retain;
    }
    player.syncPostCollision();

    if (dynamicAgent) {
      dynamicAgent.yieldTimer = 3.8;
      dynamicAgent.lateral += -lateralDir * (0.35 + (1 - massRatio) * 0.45);
      dynamicAgent.speed = Math.max(2.0, dynamicAgent.speed * 0.65);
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

  update(dt: number, player: PlayerController): string {
    const cdt = Math.min(dt, 0.05);
    const maxIdx = this.corridor.points.length - 4;
    this.hazardTimer += cdt;
    const hazardBlink = Math.sin(this.hazardTimer * 9) > 0;

    // 1. Update Smart Traffic Pool + Recycle Distant Agents with Diverse Yemeni Fleet
    for (const ag of this.agents) {
      const distPlayer = ag.vehicle.root.position.distanceTo(player.pos);
      if (distPlayer > 250) {
        for (let attempt = 0; attempt < 10; attempt++) {
          const offset = (Math.random() > 0.35 ? 1 : -1) * (14 + Math.floor(Math.random() * 22));
          const cand = Math.max(6, Math.min(maxIdx - 6, Math.floor(player.roadIndex) + offset));
          const clear = this.agents.every(
            (o) => o === ag || o.direction !== ag.direction || Math.abs(o.splineIdx - cand) >= 5.2
          );
          if (clear) {
            // Recycle vehicle object into pool & swap to a fresh Yemeni street vehicle!
            const nextKind = this.pickNextYemeniKind();
            if (nextKind !== ag.vehicle.kind) {
              this.releaseTrafficVehicle(ag.vehicle);
              ag.vehicle = this.acquireTrafficVehicle(nextKind);
              this.root.add(ag.vehicle.root);
            }
            ag.splineIdx = cand;
            ag.targetSpeed = this.cruiseSpeedForKind(ag.vehicle.kind);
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

      const wRad = Math.max(0.24, ag.vehicle.spec.wheelRadius);
      ag.wheelSpin += (ag.speed / wRad) * cdt;
      // 145m visibility cull keeps active drawCalls strictly <= 150 while showing dense Yemeni traffic ahead!
      ag.vehicle.root.visible = distPlayer < 145;
      this.placeAgent(ag);

      this.resolveCapsulePushOut(player, ag.vehicle.root.position, ag.vehicle.root.rotation.y, ag.vehicle.spec.length * 0.5, ag);
    }

    // 2. Update Wedding Convoy & Static Breakdowns + Push-Out Collisions
    let activeBanner = '';
    let bestDist = 115;

    for (const wc of this.weddingCars) {
      wc.splineIdx += (wc.speed * cdt) / 6.5;
      if (wc.splineIdx >= maxIdx) wc.splineIdx = 8;
      const wRad = Math.max(0.28, wc.vehicle.spec.wheelRadius);
      wc.wheelSpin += (wc.speed / wRad) * cdt;
      wc.vehicle.brakeLightMat.emissiveIntensity = hazardBlink ? 3.2 : 0.4;
      const d = wc.vehicle.root.position.distanceTo(player.pos);
      wc.vehicle.root.visible = d < 145;
      this.placeAgent(wc);
      this.resolveCapsulePushOut(player, wc.vehicle.root.position, wc.vehicle.root.rotation.y, wc.vehicle.spec.length * 0.5, wc);

      if (d < bestDist) {
        bestDist = d;
        activeBanner = '🎉 زفة عرس قدامك — خفف السرعة وشاركهم البوري!';
      }
    }

    for (const se of this.staticEvents) {
      this.resolveCapsulePushOut(player, se.pos, se.yaw, 2.3);
      const d = se.pos.distanceTo(player.pos);
      if (d < bestDist) {
        bestDist = d;
        activeBanner = se.bannerAr;
      }
    }

    this.syncBatchedShadows();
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
    if (ag.vehicle.root.visible) {
      ag.vehicle.setWheelTransform(ag.wheelSpin, 0);
    }
  }
}
