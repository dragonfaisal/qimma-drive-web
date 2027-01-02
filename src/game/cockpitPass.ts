import * as THREE from 'three';

export interface CockpitTelemetry {
  speedKmh: number;
  rpmNorm: number;
  gear: string;
  fuelPct: number;
  damagePct: number;
  steerAngle: number;
  headlightsOn: boolean;
  highBeam: boolean;
  isDrifting: boolean;
  specialActive: boolean;
  vehicleNameAr: string;
}

/**
 * Zero-Glitch Second-Pass 3D Cockpit Renderer (`renderer.clearDepth()` + dedicated `near=0.02, far=3.0` camera):
 * - Impossible for mountains, road geometry, or car seats/headrests/windshield glass to ever clip or z-fight!
 * - Real rotating 3D steering wheel synchronized to player.steerAngle.
 * - Live 512x256 CanvasTexture instrument cluster updated cleanly at 18 Hz (speed, RPM, gear, fuel, beam icon).
 */
export class ZeroGlitchCockpitPass {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private steerWheelPivot = new THREE.Group();
  private clusterCanvas: HTMLCanvasElement;
  private clusterCtx: CanvasRenderingContext2D;
  private clusterTex: THREE.CanvasTexture;
  private clusterAccum = 1.0; // draw on first frame immediately
  private ambientLight: THREE.AmbientLight;
  private dashLight: THREE.DirectionalLight;
  private hoodLipMesh: THREE.Mesh;
  private hoodLipMat: THREE.MeshStandardMaterial;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(64, aspect, 0.02, 3.0);
    this.camera.position.set(0, 0, 0);
    this.camera.lookAt(0, -0.06, -1.0);

    // Subtle interior cabin lighting so cockpit looks grounded in day, sunset, and dark mountain nights
    this.ambientLight = new THREE.AmbientLight(0xd8e2f0, 0.9);
    this.scene.add(this.ambientLight);
    this.dashLight = new THREE.DirectionalLight(0xfff4e2, 0.85);
    this.dashLight.position.set(0.5, 1.2, 0.4);
    this.scene.add(this.dashLight);

    const dashMat = new THREE.MeshStandardMaterial({
      color: 0x181c22,
      roughness: 0.78,
      metalness: 0.08,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x3b424d,
      roughness: 0.42,
      metalness: 0.55,
    });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x111418,
      roughness: 0.65,
      metalness: 0.12,
    });

    // 1. Sleek Top Dashboard Deck & Instrument Binnacle Hood
    const dashDeck = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.24, 0.55), dashMat);
    dashDeck.position.set(0, -0.37, -0.78);
    this.scene.add(dashDeck);

    const binnacle = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.26), dashMat);
    binnacle.position.set(0, -0.23, -0.72);
    this.scene.add(binnacle);

    const accentStrip = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.014, 0.02), trimMat);
    accentStrip.position.set(0, -0.26, -0.52);
    this.scene.add(accentStrip);

    // 2. Clean Matte Exterior Hood Tip (matches player paint with roughness >= 0.52 -> ZERO headlight burnout!)
    this.hoodLipMat = new THREE.MeshStandardMaterial({
      color: 0xd7c39e,
      roughness: 0.54,
      metalness: 0.28,
    });
    const hoodGeo = new THREE.BoxGeometry(1.26, 0.05, 0.62);
    this.hoodLipMesh = new THREE.Mesh(hoodGeo, this.hoodLipMat);
    this.hoodLipMesh.position.set(0, -0.32, -1.36);
    this.hoodLipMesh.rotation.x = 0.06;
    this.scene.add(this.hoodLipMesh);

    // 3. Slim Left & Right A-Pillars framing the windshield cleanly (zero obstruction!)
    const pillarGeo = new THREE.BoxGeometry(0.065, 0.78, 0.08);
    const pillarL = new THREE.Mesh(pillarGeo, dashMat);
    pillarL.position.set(-0.74, 0.04, -0.74);
    pillarL.rotation.z = -0.26;
    pillarL.rotation.x = -0.32;
    this.scene.add(pillarL);

    const pillarR = new THREE.Mesh(pillarGeo, dashMat);
    pillarR.position.set(0.74, 0.04, -0.74);
    pillarR.rotation.z = 0.26;
    pillarR.rotation.x = -0.32;
    this.scene.add(pillarR);

    // Top Windshield Roof Header + Interior Rearview Mirror
    const roofHeader = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.10, 0.16), dashMat);
    roofHeader.position.set(0, 0.44, -0.62);
    this.scene.add(roofHeader);

    const mirrorBody = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.055, 0.025), leatherMat);
    mirrorBody.position.set(0.26, 0.31, -0.62);
    this.scene.add(mirrorBody);

    // 4. Live 512x256 CanvasTexture Instrument Cluster (updated at 18 Hz!)
    this.clusterCanvas = document.createElement('canvas');
    this.clusterCanvas.width = 512;
    this.clusterCanvas.height = 256;
    this.clusterCtx = this.clusterCanvas.getContext('2d')!;
    this.clusterTex = new THREE.CanvasTexture(this.clusterCanvas);
    this.clusterTex.colorSpace = THREE.SRGBColorSpace;
    this.clusterTex.anisotropy = 4;

    const clusterMat = new THREE.MeshBasicMaterial({ map: this.clusterTex });
    const clusterScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.15), clusterMat);
    clusterScreen.position.set(0, -0.225, -0.585);
    clusterScreen.rotation.x = -0.10;
    this.scene.add(clusterScreen);

    // 5. Real 3D Rotating Steering Wheel (Torus Rim + 3 Spokes + Center Horn Pad!)
    this.steerWheelPivot.position.set(0, -0.275, -0.45);
    this.steerWheelPivot.rotation.x = -0.24;

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.017, 12, 32), leatherMat);
    this.steerWheelPivot.add(rim);

    // Top-center sporty orientation marker
    const topMark = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.036, 0.038),
      new THREE.MeshStandardMaterial({ color: 0xe63946, roughness: 0.4 })
    );
    topMark.position.set(0, 0.165, 0);
    this.steerWheelPivot.add(topMark);

    // Center horn boss + emblem
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.062, 0.036, 20), leatherMat);
    hub.rotation.x = Math.PI / 2;
    this.steerWheelPivot.add(hub);

    const emblem = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.040, 16), trimMat);
    emblem.rotation.x = Math.PI / 2;
    this.steerWheelPivot.add(emblem);

    // 3 sculpted spokes (Left, Right, Bottom)
    const spokeL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.026, 0.022), trimMat);
    spokeL.position.set(-0.095, -0.008, -0.004);
    this.steerWheelPivot.add(spokeL);

    const spokeR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.026, 0.022), trimMat);
    spokeR.position.set(0.095, -0.008, -0.004);
    this.steerWheelPivot.add(spokeR);

    const spokeB = new THREE.Mesh(new THREE.BoxGeometry(0.030, 0.125, 0.022), trimMat);
    spokeB.position.set(0, -0.095, -0.004);
    this.steerWheelPivot.add(spokeB);

    this.scene.add(this.steerWheelPivot);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setHoodPaint(hexColor: string | number): void {
    if (typeof hexColor === 'string') {
      this.hoodLipMat.color.set(hexColor);
    } else {
      this.hoodLipMat.color.setHex(hexColor);
    }
  }

  setLightingMode(isNight: boolean, isSunset: boolean): void {
    if (isNight) {
      this.ambientLight.intensity = 0.24;
      this.dashLight.intensity = 0.18;
      this.dashLight.color.setHex(0x88a8d4);
    } else if (isSunset) {
      this.ambientLight.intensity = 0.72;
      this.dashLight.intensity = 0.95;
      this.dashLight.color.setHex(0xffcb8c);
    } else {
      this.ambientLight.intensity = 0.95;
      this.dashLight.intensity = 1.05;
      this.dashLight.color.setHex(0xfff7ea);
    }
  }

  update(dt: number, tel: CockpitTelemetry): void {
    // Real responsive steering wheel rotation (+left -> counter-clockwise, -right -> clockwise!)
    const targetWheelZ = THREE.MathUtils.clamp(tel.steerAngle * 2.55, -1.65, 1.65);
    this.steerWheelPivot.rotation.z = THREE.MathUtils.lerp(
      this.steerWheelPivot.rotation.z,
      targetWheelZ,
      Math.min(1, dt * 14)
    );

    // Update CanvasTexture instrument cluster cleanly at 18 Hz (zero per-frame canvas thrash!)
    this.clusterAccum += dt;
    if (this.clusterAccum >= 1 / 18) {
      this.clusterAccum = 0;
      this.redrawCluster(tel);
    }
  }

  private redrawCluster(t: CockpitTelemetry): void {
    const ctx = this.clusterCtx;
    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, 512, 256);

    // Subtle bezel border
    ctx.strokeStyle = '#1f2b3d';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 504, 248);

    // LEFT DIAL: RPM Arc Gauge (0..8 x1000)
    const rpmCx = 112;
    const rpmCy = 138;
    const dialR = 76;
    ctx.lineWidth = 14;
    ctx.strokeStyle = '#1c2432';
    ctx.beginPath();
    ctx.arc(rpmCx, rpmCy, dialR, Math.PI * 0.75, Math.PI * 2.25);
    ctx.stroke();

    const rpmEnd = Math.PI * 0.75 + Math.PI * 1.5 * THREE.MathUtils.clamp(t.rpmNorm, 0.04, 1.0);
    ctx.strokeStyle = t.rpmNorm > 0.82 ? '#ef4444' : t.rpmNorm > 0.60 ? '#f59e0b' : '#22c55e';
    ctx.beginPath();
    ctx.arc(rpmCx, rpmCy, dialR, Math.PI * 0.75, rpmEnd);
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '800 32px Cairo, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((t.rpmNorm * 7.2).toFixed(1), rpmCx, rpmCy - 4);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 14px Cairo, sans-serif';
    ctx.fillText('RPM x1000', rpmCx, rpmCy + 26);

    // CENTER: Digital Speedometer + Gear + Status Icons
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 66px Cairo, sans-serif';
    ctx.fillText(String(Math.round(t.speedKmh)), 256, 108);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 18px Cairo, sans-serif';
    ctx.fillText('KM/H', 256, 148);

    // Gear Pill
    ctx.fillStyle = t.gear === 'R' ? '#b91c1c' : '#d97706';
    ctx.fillRect(222, 174, 68, 36);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 24px Cairo, sans-serif';
    ctx.fillText(t.gear, 256, 193);

    // Top Status Indicators: Low/High Beam + Drift + 4x4
    if (t.headlightsOn) {
      ctx.fillStyle = t.highBeam ? '#38bdf8' : '#4ade80';
      ctx.font = '800 20px Cairo, sans-serif';
      ctx.fillText(t.highBeam ? '🔦 HIGH' : '💡 LOW', 256, 36);
    }
    if (t.isDrifting) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = '800 18px Cairo, sans-serif';
      ctx.fillText('DRIFT', 256, 232);
    }

    // RIGHT DIAL: Fuel Bar & Vehicle Health
    const rx = 400;
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 18px Cairo, sans-serif';
    ctx.fillText('⛽ FUEL', rx, 62);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(344, 80, 112, 18);
    ctx.fillStyle = t.fuelPct < 20 ? '#ef4444' : '#38d97c';
    ctx.fillRect(344, 80, Math.round(1.12 * THREE.MathUtils.clamp(t.fuelPct, 0, 100)), 18);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 16px Cairo, sans-serif';
    ctx.fillText(`${Math.round(t.fuelPct)}%`, rx, 116);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 18px Cairo, sans-serif';
    ctx.fillText('🔧 HEALTH', rx, 158);
    const healthPct = Math.max(0, 100 - Math.round(t.damagePct));
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(344, 176, 112, 18);
    ctx.fillStyle = healthPct < 40 ? '#ef4444' : healthPct < 75 ? '#f59e0b' : '#38bdf8';
    ctx.fillRect(344, 176, Math.round(1.12 * healthPct), 18);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 16px Cairo, sans-serif';
    ctx.fillText(`${healthPct}%`, rx, 212);

    this.clusterTex.needsUpdate = true;
  }

  render(renderer: THREE.WebGLRenderer): void {
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = prevAutoClear;
  }
}
