import * as THREE from 'three';

/**
 * QimmaDrive Web v7 (Sprint E) — GPU-Instanced Vehicle FX System (Strictly 4 Draw Calls Total!)
 * 1. Rear Tire Drift & Hard-Brake Smoke (InstancedMesh, 96 puffs)
 * 2. Persistent Asphalt Skid Marks (InstancedMesh ring buffer, 260 marks)
 * 3. Collision Metal Sparks (InstancedMesh, 64 glowing streaks)
 * 4. Engine Hood Damage Smoke (> 60% damage, InstancedMesh, 56 dark puffs)
 */

interface SmokeParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  rotZ: number;
}

interface SparkParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
}

const _dummy = new THREE.Object3D();
const _quat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _lookMat = new THREE.Matrix4();

function createSoftSmokeTexture(rgb: [number, number, number], coreAlpha = 0.72): THREE.CanvasTexture {
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.06, size * 0.5, size * 0.5, size * 0.48);
  g.addColorStop(0.0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${coreAlpha})`);
  g.addColorStop(0.45, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${coreAlpha * 0.62})`);
  g.addColorStop(0.8, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${coreAlpha * 0.18})`);
  g.addColorStop(1.0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSkidTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 32, 0);
  g.addColorStop(0, 'rgba(12, 12, 14, 0)');
  g.addColorStop(0.18, 'rgba(14, 14, 16, 0.85)');
  g.addColorStop(0.5, 'rgba(10, 10, 12, 0.92)');
  g.addColorStop(0.82, 'rgba(14, 14, 16, 0.85)');
  g.addColorStop(1, 'rgba(12, 12, 14, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 64);
  // Subtle rubber tread grooves
  ctx.fillStyle = 'rgba(28, 28, 32, 0.35)';
  ctx.fillRect(10, 0, 2, 64);
  ctx.fillRect(20, 0, 2, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class VehicleEffectsManager {
  readonly root = new THREE.Group();

  // 1. Tire smoke pool
  private readonly MAX_TIRE_SMOKE = 96;
  private tireSmokeMesh: THREE.InstancedMesh;
  private tireSmokePool: SmokeParticle[] = [];
  private tireSmokeCursor = 0;
  private tireSmokeAccum = 0;

  // 2. Asphalt skid marks ring buffer
  private readonly MAX_SKIDS = 280;
  private skidMesh: THREE.InstancedMesh;
  private skidCursor = 0;
  private skidTotalPlaced = 0;
  private skidAccum = 0;

  // 3. Collision sparks pool
  private readonly MAX_SPARKS = 64;
  private sparkMesh: THREE.InstancedMesh;
  private sparkPool: SparkParticle[] = [];
  private sparkCursor = 0;
  private sparkTotalEmitted = 0;

  // 4. Engine hood damage smoke pool
  private readonly MAX_HOOD_SMOKE = 56;
  private hoodSmokeMesh: THREE.InstancedMesh;
  private hoodSmokePool: SmokeParticle[] = [];
  private hoodSmokeCursor = 0;
  private hoodSmokeAccum = 0;

  private activeTireSmokeCount = 0;
  private activeHoodSmokeCount = 0;
  private activeSparkCount = 0;

  constructor() {
    this.root.name = 'VehicleEffectsFX';

    // 1. Tire Smoke (soft bright-white/warm-grey rubber puffs — 1 Draw Call)
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const tireSmokeMat = new THREE.MeshBasicMaterial({
      map: createSoftSmokeTexture([236, 236, 238], 0.78),
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.tireSmokeMesh = new THREE.InstancedMesh(smokeGeo, tireSmokeMat, this.MAX_TIRE_SMOKE);
    this.tireSmokeMesh.name = 'DriftTireSmokeFX';
    this.tireSmokeMesh.frustumCulled = false;
    this.tireSmokeMesh.renderOrder = 4;
    this.root.add(this.tireSmokeMesh);

    for (let i = 0; i < this.MAX_TIRE_SMOKE; i++) {
      this.tireSmokePool.push({
        active: false,
        pos: new THREE.Vector3(0, -500, 0),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 0.5,
        endScale: 2.2,
        rotZ: 0,
      });
      this.hideInstance(this.tireSmokeMesh, i);
    }
    this.tireSmokeMesh.instanceMatrix.needsUpdate = true;

    // 2. Asphalt Skid Marks (flat dark rubber ribbons — 1 Draw Call)
    const skidGeo = new THREE.PlaneGeometry(0.32, 0.92);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      map: createSkidTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, this.MAX_SKIDS);
    this.skidMesh.name = 'AsphaltSkidMarksFX';
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;
    this.root.add(this.skidMesh);

    for (let i = 0; i < this.MAX_SKIDS; i++) {
      this.hideInstance(this.skidMesh, i);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;

    // 3. Collision Metal Sparks (1 Draw Call)
    const sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.42);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffc648,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.MAX_SPARKS);
    this.sparkMesh.name = 'CollisionSparksFX';
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = 5;
    this.root.add(this.sparkMesh);

    for (let i = 0; i < this.MAX_SPARKS; i++) {
      this.sparkPool.push({
        active: false,
        pos: new THREE.Vector3(0, -500, 0),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.45,
        scale: 1,
      });
      this.hideInstance(this.sparkMesh, i);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;

    // 4. Engine Hood Damage Smoke (dark grey-charcoal rising puffs — 1 Draw Call)
    const hoodSmokeMat = new THREE.MeshBasicMaterial({
      map: createSoftSmokeTexture([62, 64, 68], 0.82),
      transparent: true,
      opacity: 0.80,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.hoodSmokeMesh = new THREE.InstancedMesh(smokeGeo, hoodSmokeMat, this.MAX_HOOD_SMOKE);
    this.hoodSmokeMesh.name = 'HoodDamageSmokeFX';
    this.hoodSmokeMesh.frustumCulled = false;
    this.hoodSmokeMesh.renderOrder = 4;
    this.root.add(this.hoodSmokeMesh);

    for (let i = 0; i < this.MAX_HOOD_SMOKE; i++) {
      this.hoodSmokePool.push({
        active: false,
        pos: new THREE.Vector3(0, -500, 0),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1.4,
        startScale: 0.36,
        endScale: 1.65,
        rotZ: 0,
      });
      this.hideInstance(this.hoodSmokeMesh, i);
    }
    this.hoodSmokeMesh.instanceMatrix.needsUpdate = true;
  }

  private hideInstance(mesh: THREE.InstancedMesh, idx: number): void {
    _dummy.position.set(0, -500, 0);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.set(0.0001, 0.0001, 0.0001);
    _dummy.updateMatrix();
    mesh.setMatrixAt(idx, _dummy.matrix);
  }

  emitTireEffects(
    dt: number,
    leftWheelPos: THREE.Vector3,
    rightWheelPos: THREE.Vector3,
    velYaw: number,
    roadPitch: number,
    slipIntensity: number,
    speedMs: number
  ): void {
    if (slipIntensity < 0.16 || speedMs < 3.5) return;

    // 1. Place dark asphalt skid marks behind both rear wheels
    this.skidAccum += dt * Math.max(12, speedMs * 2.2);
    if (this.skidAccum >= 1.0) {
      this.skidAccum = 0;
      const segLen = THREE.MathUtils.clamp(speedMs * 0.065, 0.72, 1.55);
      for (const wp of [leftWheelPos, rightWheelPos]) {
        const idx = this.skidCursor;
        this.skidCursor = (this.skidCursor + 1) % this.MAX_SKIDS;
        this.skidTotalPlaced++;

        _dummy.position.set(wp.x, wp.y + 0.05, wp.z);
        _dummy.rotation.order = 'YXZ';
        _dummy.rotation.set(roadPitch, velYaw, 0);
        _dummy.scale.set(0.95 + slipIntensity * 0.35, 1, segLen);
        _dummy.updateMatrix();
        this.skidMesh.setMatrixAt(idx, _dummy.matrix);
      }
      this.skidMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Emit dense soft tire smoke puffs from both rear tires
    this.tireSmokeAccum += dt * (22 + slipIntensity * 28);
    while (this.tireSmokeAccum >= 1.0) {
      this.tireSmokeAccum -= 1.0;
      for (const wp of [leftWheelPos, rightWheelPos]) {
        const p = this.tireSmokePool[this.tireSmokeCursor];
        this.tireSmokeCursor = (this.tireSmokeCursor + 1) % this.MAX_TIRE_SMOKE;
        p.active = true;
        p.age = 0;
        p.maxAge = 0.78 + Math.random() * 0.45;
        p.pos.set(
          wp.x + (Math.random() - 0.5) * 0.25,
          wp.y + 0.24 + Math.random() * 0.14,
          wp.z + (Math.random() - 0.5) * 0.25
        );
        const backX = Math.sin(velYaw);
        const backZ = Math.cos(velYaw);
        p.vel.set(
          backX * (1.2 + Math.random() * 1.4) + (Math.random() - 0.5) * 1.5,
          1.05 + Math.random() * 0.95,
          backZ * (1.2 + Math.random() * 1.4) + (Math.random() - 0.5) * 1.5
        );
        p.startScale = 0.52 + slipIntensity * 0.32;
        p.endScale = 2.0 + slipIntensity * 1.25;
        p.rotZ = Math.random() * Math.PI * 2;
      }
    }
  }

  /** Lightweight off-road dirt/grass dust kicked up behind rear tires on road shoulders (0 extra draw calls!) */
  emitOffroadDust(
    dt: number,
    leftWheelPos: THREE.Vector3,
    rightWheelPos: THREE.Vector3,
    velYaw: number,
    speedMs: number
  ): void {
    if (speedMs < 2.2) return;
    const rate = THREE.MathUtils.clamp(speedMs * 0.9, 4, 18);
    this.tireSmokeAccum += dt * rate;
    while (this.tireSmokeAccum >= 1.0) {
      this.tireSmokeAccum -= 1.0;
      for (const wp of [leftWheelPos, rightWheelPos]) {
        const p = this.tireSmokePool[this.tireSmokeCursor];
        this.tireSmokeCursor = (this.tireSmokeCursor + 1) % this.MAX_TIRE_SMOKE;
        p.active = true;
        p.age = 0;
        p.maxAge = 0.65 + Math.random() * 0.35;
        p.pos.set(
          wp.x + (Math.random() - 0.5) * 0.3,
          wp.y + 0.18 + Math.random() * 0.12,
          wp.z + (Math.random() - 0.5) * 0.3
        );
        const backX = Math.sin(velYaw);
        const backZ = Math.cos(velYaw);
        p.vel.set(
          backX * (1.0 + Math.random() * 1.2) + (Math.random() - 0.5) * 1.1,
          0.75 + Math.random() * 0.65,
          backZ * (1.0 + Math.random() * 1.2) + (Math.random() - 0.5) * 1.1
        );
        p.startScale = 0.42;
        p.endScale = 1.55;
        p.rotZ = Math.random() * Math.PI * 2;
      }
    }
  }

  /** Realistic water spray mist plumes billowing behind moving tires in Rain mode (0 extra draw calls!) */
  emitRainSpray(
    dt: number,
    leftWheelPos: THREE.Vector3,
    rightWheelPos: THREE.Vector3,
    velYaw: number,
    speedMs: number,
    intensity = 1.0
  ): void {
    if (speedMs < 3.0) return;
    const rate = THREE.MathUtils.clamp(speedMs * 1.15 * intensity, 4, 24);
    this.tireSmokeAccum += dt * rate;
    while (this.tireSmokeAccum >= 1.0) {
      this.tireSmokeAccum -= 1.0;
      const backX = Math.sin(velYaw);
      const backZ = Math.cos(velYaw);
      for (const wp of [leftWheelPos, rightWheelPos]) {
        const p = this.tireSmokePool[this.tireSmokeCursor];
        this.tireSmokeCursor = (this.tireSmokeCursor + 1) % this.MAX_TIRE_SMOKE;
        p.active = true;
        p.age = 0;
        p.maxAge = 0.42 + Math.random() * 0.24;
        p.pos.set(
          wp.x + backX * 0.45 + (Math.random() - 0.5) * 0.24,
          wp.y + 0.22 + Math.random() * 0.14,
          wp.z + backZ * 0.45 + (Math.random() - 0.5) * 0.24
        );
        p.vel.set(
          backX * (2.6 + speedMs * 0.18) + (Math.random() - 0.5) * 1.2,
          1.15 + Math.random() * 0.95,
          backZ * (2.6 + speedMs * 0.18) + (Math.random() - 0.5) * 1.2
        );
        p.startScale = 0.45 * intensity;
        p.endScale = 1.75 * intensity;
        p.rotZ = Math.random() * Math.PI * 2;
      }
    }
  }

  emitSparks(contactPos: THREE.Vector3, impactStrength: number): void {
    const count = Math.round(12 + THREE.MathUtils.clamp(impactStrength, 0, 1) * 16);
    for (let i = 0; i < count; i++) {
      const p = this.sparkPool[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.MAX_SPARKS;
      this.sparkTotalEmitted++;
      p.active = true;
      p.age = 0;
      p.maxAge = 0.28 + Math.random() * 0.26;
      p.pos.set(
        contactPos.x + (Math.random() - 0.5) * 0.45,
        contactPos.y + 0.45 + Math.random() * 0.4,
        contactPos.z + (Math.random() - 0.5) * 0.45
      );
      const ang = Math.random() * Math.PI * 2;
      const spd = 4.5 + Math.random() * (6.5 + impactStrength * 6.0);
      p.vel.set(Math.cos(ang) * spd, 2.5 + Math.random() * 5.2, Math.sin(ang) * spd);
      p.scale = 0.8 + Math.random() * 0.7;
    }
  }

  emitHoodSmoke(dt: number, hoodWorldPos: THREE.Vector3, damagePct: number): void {
    if (damagePct <= 60) return;
    const severity = THREE.MathUtils.clamp((damagePct - 60) / 40, 0.25, 1.0);
    this.hoodSmokeAccum += dt * (8 + severity * 11);
    while (this.hoodSmokeAccum >= 1.0) {
      this.hoodSmokeAccum -= 1.0;
      const p = this.hoodSmokePool[this.hoodSmokeCursor];
      this.hoodSmokeCursor = (this.hoodSmokeCursor + 1) % this.MAX_HOOD_SMOKE;
      p.active = true;
      p.age = 0;
      p.maxAge = 1.05 + Math.random() * 0.55;
      p.pos.set(
        hoodWorldPos.x + (Math.random() - 0.5) * 0.35,
        hoodWorldPos.y + 0.12,
        hoodWorldPos.z + (Math.random() - 0.5) * 0.35
      );
      p.vel.set(
        (Math.random() - 0.5) * 0.9,
        1.75 + Math.random() * 1.15,
        (Math.random() - 0.5) * 0.9
      );
      p.startScale = 0.38 + severity * 0.22;
      p.endScale = 1.45 + severity * 0.9;
      p.rotZ = Math.random() * Math.PI * 2;
    }
  }

  clearHoodSmoke(): void {
    for (let i = 0; i < this.MAX_HOOD_SMOKE; i++) {
      this.hoodSmokePool[i].active = false;
      this.hideInstance(this.hoodSmokeMesh, i);
    }
    this.activeHoodSmokeCount = 0;
    this.hoodSmokeMesh.instanceMatrix.needsUpdate = true;
  }

  clearSkidMarks(): void {
    for (let i = 0; i < this.MAX_SKIDS; i++) {
      this.hideInstance(this.skidMesh, i);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, camera: THREE.Camera): void {
    const cdt = Math.min(dt, 0.05);
    const camQuat = camera.quaternion;

    // 1. Update Tire Smoke Billboards
    let activeTire = 0;
    let tireDirty = false;
    for (let i = 0; i < this.MAX_TIRE_SMOKE; i++) {
      const p = this.tireSmokePool[i];
      if (!p.active) continue;
      tireDirty = true;
      p.age += cdt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.hideInstance(this.tireSmokeMesh, i);
        continue;
      }
      activeTire++;
      const t = p.age / p.maxAge;
      p.pos.addScaledVector(p.vel, cdt);
      p.vel.multiplyScalar(1 - cdt * 1.8);
      // Smooth bell fade-out via scale shrink near end
      const fadeShrink = t > 0.72 ? 1 - (t - 0.72) / 0.28 : 1;
      const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, t) * Math.max(0.05, fadeShrink);
      _dummy.position.copy(p.pos);
      _dummy.quaternion.copy(camQuat);
      _dummy.rotateZ(p.rotZ + t * 0.9);
      _dummy.scale.set(sc, sc, 1);
      _dummy.updateMatrix();
      this.tireSmokeMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.activeTireSmokeCount = activeTire;
    if (tireDirty) this.tireSmokeMesh.instanceMatrix.needsUpdate = true;

    // 2. Update Hood Damage Smoke Billboards
    let activeHood = 0;
    let hoodDirty = false;
    for (let i = 0; i < this.MAX_HOOD_SMOKE; i++) {
      const p = this.hoodSmokePool[i];
      if (!p.active) continue;
      hoodDirty = true;
      p.age += cdt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.hideInstance(this.hoodSmokeMesh, i);
        continue;
      }
      activeHood++;
      const t = p.age / p.maxAge;
      p.pos.addScaledVector(p.vel, cdt);
      p.vel.x *= 1 - cdt * 0.8;
      p.vel.z *= 1 - cdt * 0.8;
      const fadeShrink = t > 0.75 ? 1 - (t - 0.75) / 0.25 : 1;
      const sc = THREE.MathUtils.lerp(p.startScale, p.endScale, t) * Math.max(0.05, fadeShrink);
      _dummy.position.copy(p.pos);
      _dummy.quaternion.copy(camQuat);
      _dummy.rotateZ(p.rotZ - t * 0.7);
      _dummy.scale.set(sc, sc, 1);
      _dummy.updateMatrix();
      this.hoodSmokeMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.activeHoodSmokeCount = activeHood;
    if (hoodDirty) this.hoodSmokeMesh.instanceMatrix.needsUpdate = true;

    // 3. Update Collision Sparks
    let activeSparks = 0;
    let sparksDirty = false;
    for (let i = 0; i < this.MAX_SPARKS; i++) {
      const p = this.sparkPool[i];
      if (!p.active) continue;
      sparksDirty = true;
      p.age += cdt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.hideInstance(this.sparkMesh, i);
        continue;
      }
      activeSparks++;
      p.vel.y -= 16.5 * cdt;
      p.pos.addScaledVector(p.vel, cdt);
      const t = p.age / p.maxAge;
      const s = p.scale * (1 - t * 0.8);
      _dummy.position.copy(p.pos);
      _lookMat.lookAt(p.pos, p.pos.clone().add(p.vel), _up);
      _quat.setFromRotationMatrix(_lookMat);
      _dummy.quaternion.copy(_quat);
      _dummy.scale.set(s, s, s * 1.4);
      _dummy.updateMatrix();
      this.sparkMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.activeSparkCount = activeSparks;
    if (sparksDirty) this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  getStats() {
    return {
      activeTireSmoke: this.activeTireSmokeCount,
      skidMarksPlaced: this.skidTotalPlaced,
      activeHoodSmoke: this.activeHoodSmokeCount,
      activeSparks: this.activeSparkCount,
      sparksTotalEmitted: this.sparkTotalEmitted,
    };
  }
}
