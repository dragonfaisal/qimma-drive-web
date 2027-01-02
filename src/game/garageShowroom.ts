import * as THREE from 'three';
import {
  BuiltVehicle,
  createVehicleInstance,
  VEHICLE_MAP,
  VehicleKind,
} from './vehicleModels';
import {
  applyCustomizationToVehicle,
  loadVehicleCustomization,
  saveVehicleCustomization,
  VehicleCustomConfig,
} from './vehicleCustomization';

/**
 * Full-Screen Interactive 3D Showroom Garage (v9.5-web):
 * - Reflective dark studio floor + glowing circular turntable ring + dramatic overhead softbox lighting
 * - Smooth turntable auto-rotation + 360° touch/mouse orbit & pinch/wheel zoom
 * - Live real-time customization (paint, gloss/matte, window tint, rims, ride height, Yemeni accessories, custom plate, LED/Halogen)
 * - Live preview buttons inside showroom: Rev engine, Horn, Headlights On/Off!
 */
export class GarageShowroom3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private turntable = new THREE.Group();
  private currentVehicle: BuiltVehicle | null = null;
  private currentKind: VehicleKind = 'shas_new';
  private currentConfig: VehicleCustomConfig | null = null;

  active = false;
  headlightsOn = true;
  private revTimer = 0;
  private revPhase = 0;

  // Interactive 360° orbit & zoom state
  private orbitYaw = Math.PI * 0.78;
  private orbitPitch = 0.24;
  private orbitDist = 7.4;
  private dragging = false;
  private dragPointerId: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private autoRotatePause = 0;

  constructor(private canvas: HTMLCanvasElement, envTex: THREE.Texture | null) {
    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.15, 120);
    this.scene.background = new THREE.Color(0x0b0f17);
    this.scene.fog = new THREE.Fog(0x0b0f17, 16, 46);
    if (envTex) {
      this.scene.environment = envTex;
      this.scene.environmentIntensity = 0.92;
    }

    // 1. Reflective Polished Showroom Studio Floor (crisp env reflections, fast on mobile GPUs!)
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x121722,
      roughness: 0.20,
      metalness: 0.42,
      envMapIntensity: 1.45,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(28, 48), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.005;
    this.scene.add(floor);

    // 2. Elevated Glossy Turntable Deck + Glowing LED Perimeter Ring
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x19202e,
      roughness: 0.24,
      metalness: 0.50,
      envMapIntensity: 1.35,
    });
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(4.15, 4.32, 0.08, 48), deckMat);
    deck.position.y = -0.04;
    this.scene.add(deck);

    const ringGeo = new THREE.RingGeometry(4.14, 4.24, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf5c242,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.004;
    this.scene.add(ring);

    // Subtle overhead studio light-bar softboxes (visual ceiling reflection cues!)
    const softboxMat = new THREE.MeshBasicMaterial({ color: 0xeef5ff });
    for (const sx of [-2.4, 2.4]) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 7.6), softboxMat);
      bar.rotation.x = Math.PI / 2;
      bar.position.set(sx, 6.2, 0);
      this.scene.add(bar);
    }

    // 3. Dramatic Top & Rim Automotive Studio Lighting (crisp & mobile-GPU friendly!)
    const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x141821, 0.92);
    this.scene.add(hemi);

    const topKey = new THREE.DirectionalLight(0xfff6e8, 2.25);
    topKey.position.set(4.5, 9.5, 5.2);
    this.scene.add(topKey);

    const coolRim = new THREE.DirectionalLight(0x8ec5ff, 1.15);
    coolRim.position.set(-7.5, 5.2, -6.5);
    this.scene.add(coolRim);

    this.scene.add(this.turntable);

    // 4. Interactive 360° Touch/Mouse Orbit + Wheel Zoom on the canvas when showroom is active!
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      this.dragging = true;
      this.dragPointerId = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.autoRotatePause = 4.5;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.active || !this.dragging || e.pointerId !== this.dragPointerId) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.orbitYaw -= dx * 0.0085;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.006, 0.08, 0.72);
      this.autoRotatePause = 4.5;
    });
    const endDrag = (e: PointerEvent) => {
      if (this.dragPointerId === e.pointerId) {
        this.dragging = false;
        this.dragPointerId = null;
      }
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.active) return;
        e.preventDefault();
        this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + e.deltaY * 0.004, 4.4, 12.5);
      },
      { passive: false }
    );
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  open(kind: VehicleKind): VehicleCustomConfig {
    this.active = true;
    this.orbitYaw = Math.PI * 0.76;
    this.orbitPitch = 0.22;
    this.autoRotatePause = 1.2;
    return this.selectVehicle(kind);
  }

  close(): void {
    this.active = false;
    this.dragging = false;
    this.dragPointerId = null;
  }

  selectVehicle(kind: VehicleKind): VehicleCustomConfig {
    this.currentKind = VEHICLE_MAP[kind] ? kind : 'shas_new';
    const spec = VEHICLE_MAP[this.currentKind];
    this.currentConfig = loadVehicleCustomization(this.currentKind, spec.defaultPaint, spec.era === 'قديم');

    this.turntable.clear();
    const built = createVehicleInstance(this.currentKind, null, true, false);
    this.currentVehicle = built;
    this.turntable.add(built.root);

    // Ideal framing distance scaled to vehicle length
    this.orbitDist = THREE.MathUtils.clamp(spec.length * 1.48, 5.8, 10.6);

    // Apply customization immediately AND re-apply as soon as async real GLB finishes mounting!
    this.applyCurrentCustomization();
    built.onModelMounted = () => {
      this.applyCurrentCustomization();
      this.syncShowroomLights();
    };
    this.syncShowroomLights();
    return { ...this.currentConfig };
  }

  getKind(): VehicleKind {
    return this.currentKind;
  }

  getConfig(): VehicleCustomConfig {
    const spec = VEHICLE_MAP[this.currentKind];
    if (!this.currentConfig) {
      this.currentConfig = loadVehicleCustomization(this.currentKind, spec.defaultPaint, spec.era === 'قديم');
    }
    return { ...this.currentConfig };
  }

  updateConfig(patch: Partial<VehicleCustomConfig>): VehicleCustomConfig {
    const next: VehicleCustomConfig = { ...this.getConfig(), ...patch };
    this.currentConfig = next;
    saveVehicleCustomization(this.currentKind, next);
    this.applyCurrentCustomization();
    return { ...next };
  }

  private applyCurrentCustomization(): void {
    if (!this.currentVehicle || !this.currentConfig) return;
    applyCustomizationToVehicle(this.currentVehicle, this.currentConfig);
  }

  toggleHeadlights(): boolean {
    this.headlightsOn = !this.headlightsOn;
    this.syncShowroomLights();
    return this.headlightsOn;
  }

  setHeadlights(on: boolean): void {
    this.headlightsOn = on;
    this.syncShowroomLights();
  }

  private syncShowroomLights(): void {
    const v = this.currentVehicle;
    if (!v) return;
    const on = this.headlightsOn;
    v.headlightMat.emissiveIntensity = on ? 4.4 : 0.2;
    v.brakeLightMat.emissiveIntensity = on ? 1.8 : 0.15;
    // Keep road SpotLights off inside the studio (lenses + flares + volumetric cones + floor pool render crisp at 60 FPS!)
    if (v.spotLight) {
      v.spotLight.intensity = 0;
      v.spotLight.visible = false;
    }
    if (v.spotLightL) {
      v.spotLightL.intensity = 0;
      v.spotLightL.visible = false;
    }
    if (v.volumetricGroup) v.volumetricGroup.visible = on;
    if (v.volumetricMat) v.volumetricMat.uniforms.uOpacity.value = on ? 0.24 : 0.0;
    if (v.lensFlareMat) v.lensFlareMat.opacity = on ? 0.72 : 0.0;
    if (v.beamGroup) v.beamGroup.visible = on;
    if (v.headlightPoolMat) v.headlightPoolMat.opacity = on ? 0.16 : 0.0;
  }

  triggerRevPreview(): void {
    this.revTimer = 1.35;
  }

  setOrbitAngles(yawRad: number, pitchRad = 0.22, dist?: number): void {
    this.orbitYaw = yawRad;
    this.orbitPitch = THREE.MathUtils.clamp(pitchRad, 0.08, 0.72);
    if (dist !== undefined) this.orbitDist = THREE.MathUtils.clamp(dist, 4.4, 12.5);
    this.autoRotatePause = 6.0;
  }

  updateAndRender(dt: number, renderer: THREE.WebGLRenderer): void {
    if (!this.active) return;

    if (this.autoRotatePause > 0) {
      this.autoRotatePause = Math.max(0, this.autoRotatePause - dt);
    } else if (!this.dragging) {
      this.orbitYaw += dt * 0.28;
    }

    // Engine rev chassis vibration preview!
    if (this.currentVehicle) {
      if (this.revTimer > 0) {
        this.revTimer = Math.max(0, this.revTimer - dt);
        this.revPhase += dt * 48;
        const amp = Math.min(1, this.revTimer) * 0.014;
        this.currentVehicle.bodyGroup.rotation.z = Math.sin(this.revPhase) * amp;
        this.currentVehicle.bodyGroup.rotation.x = -amp * 0.7;
      } else {
        this.currentVehicle.bodyGroup.rotation.z = THREE.MathUtils.lerp(this.currentVehicle.bodyGroup.rotation.z, 0, Math.min(1, dt * 8));
        this.currentVehicle.bodyGroup.rotation.x = THREE.MathUtils.lerp(this.currentVehicle.bodyGroup.rotation.x, 0, Math.min(1, dt * 8));
      }
      // Subtle front wheel show angle
      this.currentVehicle.setWheelTransform(0, -0.22);
    }

    const rHoriz = Math.cos(this.orbitPitch) * this.orbitDist;
    const camY = 0.95 + Math.sin(this.orbitPitch) * this.orbitDist;
    // Offset camera target slightly left/down so the right-side customization drawer & bottom car bar never obscure the car!
    this.camera.position.set(Math.sin(this.orbitYaw) * rHoriz, camY, Math.cos(this.orbitYaw) * rHoriz);
    this.camera.lookAt(0, 0.88, 0);

    renderer.render(this.scene, this.camera);
  }
}
