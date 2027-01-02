import * as THREE from 'three';
import {
  BuiltVehicle,
  computeCoreVehicleBox,
  createVehicleInstance,
  isSketchfabVehicle,
  VEHICLE_MAP,
  VehicleKind,
} from './vehicleModels';
import {
  applyCustomizationToVehicle,
  loadVehicleCustomization,
  saveVehicleCustomization,
  VehicleCustomConfig,
} from './vehicleCustomization';

export interface ShowroomScreenMetrics {
  kind: VehicleKind;
  nameAr: string;
  glbFile: string;
  triangleCount: number;
  lengthM: number;
  widthM: number;
  heightM: number;
  worldMinY: number;
  topPx: number;
  bottomPx: number;
  leftPx: number;
  rightPx: number;
  carScreenHeightRatio: number;
  carScreenWidthRatio: number;
  orbitDist: number;
  glbLoaded: boolean;
}

/**
 * Full-Screen Interactive 3D Showroom Garage (v9.5.1-web):
 * - Reflective dark studio floor + glowing circular turntable ring + dramatic overhead softbox lighting
 * - Automatic BoundingSphere + apparent-height framing so EVERY car of the 13 fills ~50%-62% of viewport height
 *   with tires sitting cleanly ABOVE the compact mobile bottom selector bar!
 * - Smooth turntable auto-rotation + 360° touch/mouse orbit & pinch/wheel zoom
 */
export class GarageShowroom3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private turntable = new THREE.Group();
  private currentVehicle: BuiltVehicle | null = null;
  private currentKind: VehicleKind = 'santafe_new';
  private currentConfig: VehicleCustomConfig | null = null;

  active = false;
  headlightsOn = false;
  private revTimer = 0;
  private revPhase = 0;

  // Interactive 360° orbit & zoom state
  private orbitYaw = Math.PI * 0.74;
  private orbitPitch = 0.16;
  private orbitDist = 6.6;
  private lookTargetY = 0.62;
  private dragging = false;
  private dragPointerId: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private autoRotatePause = 0;

  constructor(private canvas: HTMLCanvasElement, envTex: THREE.Texture | null) {
    this.camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.15, 120);
    this.scene.background = new THREE.Color(0x0b0f18);
    this.scene.fog = new THREE.Fog(0x0b0f18, 18, 54);
    if (envTex) {
      this.scene.environment = envTex;
      // Rich RoomEnvironment PMREM reflections (1.15) so metallic paints, chrome & glass gleam authentically!
      this.scene.environmentIntensity = 1.15;
    }

    // 1. Satin Dark Automotive Studio Floor (rich dark slate contrast, ZERO white hotspot glare!)
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0b0f17,
      roughness: 0.48,
      metalness: 0.18,
      envMapIntensity: 0.24,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(28, 48), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.005;
    this.scene.add(floor);

    // 2. Elevated Dark Satin Turntable Deck + Warm Gold LED Perimeter Ring
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x121824,
      roughness: 0.40,
      metalness: 0.26,
      envMapIntensity: 0.34,
    });
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(4.15, 4.32, 0.08, 48), deckMat);
    deck.position.y = -0.04;
    this.scene.add(deck);

    const ringGeo = new THREE.RingGeometry(4.14, 4.23, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe6b94c,
      transparent: true,
      opacity: 0.80,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.004;
    this.scene.add(ring);

    // Balanced studio overhead softbox strips (diffused, non-blinding!)
    const softboxMat = new THREE.MeshBasicMaterial({ color: 0x8ea6c8 });
    for (const sx of [-2.4, 2.4]) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 7.2), softboxMat);
      bar.rotation.x = Math.PI / 2;
      bar.position.set(sx, 6.4, 0);
      this.scene.add(bar);
    }

    // 3. Balanced 3-Point Automotive Softbox Studio Lighting (v9.5.3: crisp reflections, ZERO washed-out glare!)
    const hemi = new THREE.HemisphereLight(0xdce8ff, 0x141822, 0.72);
    this.scene.add(hemi);

    const softKey = new THREE.DirectionalLight(0xfff7ec, 1.55);
    softKey.position.set(5.2, 8.8, 5.6);
    this.scene.add(softKey);

    const softFill = new THREE.DirectionalLight(0xc2d8ff, 0.72);
    softFill.position.set(-6.0, 4.2, 4.5);
    this.scene.add(softFill);

    const coolRim = new THREE.DirectionalLight(0x9ac8ff, 1.05);
    coolRim.position.set(-6.8, 5.0, -6.8);
    this.scene.add(coolRim);

    this.scene.add(this.turntable);

    // 4. Interactive 360° Touch/Mouse Orbit + Wheel Zoom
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
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.006, 0.06, 0.68);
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
        this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + e.deltaY * 0.004, 3.8, 13.5);
      },
      { passive: false }
    );
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    if (this.active && this.currentVehicle) {
      this.autoFrameCurrentVehicle();
    }
  }

  open(kind: VehicleKind): VehicleCustomConfig {
    this.active = true;
    this.orbitYaw = Math.PI * 0.74;
    this.orbitPitch = 0.16;
    this.autoRotatePause = 1.4;
    return this.selectVehicle(kind);
  }

  close(): void {
    this.active = false;
    this.dragging = false;
    this.dragPointerId = null;
  }

  /**
   * Computes exact real-world core bounding box (excluding Acc_* / headlight cones) and
   * automatically calculates orbit distance & vertical lookAt offset so EVERY car fills ~52%-58%
   * of screen height with tires cleanly ABOVE the compact bottom selector bar!
   */
  autoFrameCurrentVehicle(): void {
    const v = this.currentVehicle;
    if (!v) return;
    v.root.updateMatrixWorld(true);
    const localBox = computeCoreVehicleBox(v.modelSlot);
    const worldBox = localBox.clone().applyMatrix4(v.modelSlot.matrixWorld);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    worldBox.getSize(size);
    worldBox.getCenter(center);

    // Fallback to spec dimensions if placeholder is momentarily empty
    const spec = v.spec;
    const len = size.z > 0.5 ? size.z : spec.length;
    const wid = size.x > 0.5 ? size.x : spec.width;
    const hgt = size.y > 0.4 ? size.y : spec.height;
    const centerY = size.y > 0.4 ? center.y : hgt * 0.5;

    const sphere = new THREE.Sphere();
    worldBox.getBoundingSphere(sphere);
    const radius = Math.max(1.8, sphere.radius || Math.hypot(len, wid, hgt) * 0.5);

    const halfFovV = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
    const tanV = Math.tan(halfFovV);
    const aspect = Math.max(0.6, this.camera.aspect || window.innerWidth / Math.max(1, window.innerHeight));

    // Apparent vertical span at our 3/4 showroom angle
    const cosP = Math.cos(this.orbitPitch);
    const sinP = Math.sin(this.orbitPitch);
    const projHorizDepth = len * Math.abs(Math.cos(this.orbitYaw)) + wid * Math.abs(Math.sin(this.orbitYaw));
    const apparentH = hgt * cosP + projHorizDepth * sinP;
    const projHorizWidth = len * Math.abs(Math.sin(this.orbitYaw)) + wid * Math.abs(Math.cos(this.orbitYaw));

    // Target 52% of viewport height (well inside [45%, 65%] with generous top & bottom clearance!)
    const targetHeightFill = 0.52;
    const distByHeight = apparentH / (2 * tanV * targetHeightFill);
    // Also ensure car fits cleanly horizontally (<= 66% width) on narrower viewports
    const distByWidth = projHorizWidth / (2 * tanV * aspect * 0.66);
    const minSafeDist = radius * 1.84;

    this.orbitDist = THREE.MathUtils.clamp(Math.max(distByHeight, distByWidth, minSafeDist), 4.8, 12.4);

    // Shift lookAt target slightly BELOW vehicle vertical center so EVERY car (including low sedans)
    // sits clearly ABOVE the compact <=90px bottom bar on 915x412 and 844x390 landscape phones!
    const visibleHAtCenter = 2 * this.orbitDist * tanV;
    const shiftCarUpFrac = aspect >= 1.65 ? 0.125 : 0.08;
    this.lookTargetY = Math.max(0.10, centerY - visibleHAtCenter * shiftCarUpFrac);
  }

  selectVehicle(kind: VehicleKind): VehicleCustomConfig {
    this.currentKind = isSketchfabVehicle(kind) ? kind : 'santafe_new';
    const spec = VEHICLE_MAP[this.currentKind];
    this.currentConfig = loadVehicleCustomization(this.currentKind, spec.defaultPaint, spec.era === 'قديم');

    this.turntable.clear();
    const built = createVehicleInstance(this.currentKind, null, true, false);
    this.currentVehicle = built;
    this.turntable.add(built.root);

    // Apply customization immediately AND re-apply + re-frame as soon as async GLB finishes mounting!
    this.applyCurrentCustomization();
    this.autoFrameCurrentVehicle();
    built.onModelMounted = () => {
      if (this.currentVehicle !== built) return;
      this.applyCurrentCustomization();
      this.syncShowroomLights();
      this.autoFrameCurrentVehicle();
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
    if (v.spotLight) {
      v.spotLight.intensity = 0;
      v.spotLight.visible = false;
    }
    if (v.spotLightL) {
      v.spotLightL.intensity = 0;
      v.spotLightL.visible = false;
    }
    if (v.volumetricGroup) v.volumetricGroup.visible = on;
    if (v.volumetricMat) v.volumetricMat.uniforms.uOpacity.value = on ? 0.18 : 0.0;
    if (v.lensFlareMat) v.lensFlareMat.opacity = on ? 0.44 : 0.0;
    if (v.beamGroup) v.beamGroup.visible = on;
    if (v.headlightPoolMat) v.headlightPoolMat.opacity = on ? 0.13 : 0.0;
  }

  triggerRevPreview(): void {
    this.revTimer = 1.35;
  }

  setOrbitAngles(yawRad: number, pitchRad = 0.16, dist?: number): void {
    this.orbitYaw = yawRad;
    this.orbitPitch = THREE.MathUtils.clamp(pitchRad, 0.06, 0.68);
    if (dist !== undefined) {
      this.orbitDist = THREE.MathUtils.clamp(dist, 3.8, 13.5);
    } else {
      this.autoFrameCurrentVehicle();
    }
    this.autoRotatePause = 6.0;
  }

  private updateCameraPose(): void {
    const rHoriz = Math.cos(this.orbitPitch) * this.orbitDist;
    const camY = this.lookTargetY + Math.sin(this.orbitPitch) * this.orbitDist;
    this.camera.position.set(Math.sin(this.orbitYaw) * rHoriz, camY, Math.cos(this.orbitYaw) * rHoriz);
    this.camera.lookAt(0, this.lookTargetY, 0);
    this.camera.updateMatrixWorld(true);
  }

  /**
   * Projects the 8 corners of the mounted car's real core-body Box3 through the showroom camera
   * to measure exact viewport screen pixels and height ratio (used by automated 915x412 Playwright gates).
   */
  measureScreenBounds(viewportW = window.innerWidth, viewportH = window.innerHeight): ShowroomScreenMetrics | null {
    const v = this.currentVehicle;
    if (!v) return null;
    this.updateCameraPose();
    v.root.updateMatrixWorld(true);
    const localBox = computeCoreVehicleBox(v.modelSlot);
    const worldBox = localBox.clone().applyMatrix4(v.modelSlot.matrixWorld);
    const size = new THREE.Vector3();
    worldBox.getSize(size);

    const xs = [worldBox.min.x, worldBox.max.x];
    const ys = [worldBox.min.y, worldBox.max.y];
    const zs = [worldBox.min.z, worldBox.max.z];

    let minSx = Infinity;
    let maxSx = -Infinity;
    let minSy = Infinity;
    let maxSy = -Infinity;
    const pt = new THREE.Vector3();

    for (const x of xs) {
      for (const y of ys) {
        for (const z of zs) {
          pt.set(x, y, z).project(this.camera);
          const sx = (pt.x * 0.5 + 0.5) * viewportW;
          const sy = (-pt.y * 0.5 + 0.5) * viewportH;
          if (sx < minSx) minSx = sx;
          if (sx > maxSx) maxSx = sx;
          if (sy < minSy) minSy = sy;
          if (sy > maxSy) maxSy = sy;
        }
      }
    }

    const heightPx = Math.max(0, maxSy - minSy);
    const widthPx = Math.max(0, maxSx - minSx);

    let triangleCount = 0;
    v.modelSlot.traverse((obj) => {
      if ((obj.name || '').startsWith('Acc_')) return;
      if ((obj as THREE.Mesh).isMesh) {
        const g = (obj as THREE.Mesh).geometry;
        if (!g) return;
        const idx = g.index;
        const pos = g.getAttribute('position');
        triangleCount += idx ? Math.floor(idx.count / 3) : pos ? Math.floor(pos.count / 3) : 0;
      }
    });
    const rawFile = v.realGlbFile || '';
    const glbFile = rawFile.includes('/') ? rawFile.split('/').pop() || rawFile : rawFile;

    return {
      kind: v.kind,
      nameAr: v.spec.nameAr,
      glbFile,
      triangleCount,
      lengthM: Number(size.z.toFixed(3)),
      widthM: Number(size.x.toFixed(3)),
      heightM: Number(size.y.toFixed(3)),
      worldMinY: Number(worldBox.min.y.toFixed(4)),
      topPx: Number(minSy.toFixed(1)),
      bottomPx: Number(maxSy.toFixed(1)),
      leftPx: Number(minSx.toFixed(1)),
      rightPx: Number(maxSx.toFixed(1)),
      carScreenHeightRatio: Number((heightPx / Math.max(1, viewportH)).toFixed(4)),
      carScreenWidthRatio: Number((widthPx / Math.max(1, viewportW)).toFixed(4)),
      orbitDist: Number(this.orbitDist.toFixed(2)),
      glbLoaded: Boolean(v.glbLoaded),
    };
  }

  updateAndRender(dt: number, renderer: THREE.WebGLRenderer): void {
    if (!this.active) return;

    if (this.autoRotatePause > 0) {
      this.autoRotatePause = Math.max(0, this.autoRotatePause - dt);
    } else if (!this.dragging) {
      this.orbitYaw += dt * 0.28;
    }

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
      this.currentVehicle.setWheelTransform(0, -0.22);
    }

    this.updateCameraPose();
    renderer.render(this.scene, this.camera);
  }
}

