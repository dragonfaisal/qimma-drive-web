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
 * Generates a realistic pebble-grain stitched charcoal automotive leather CanvasTexture
 * (color + height bump) so the dashboard, binnacle, and steering wheel have true PBR micro-detail!
 */
function createLeatherTextures(): { colorTex: THREE.CanvasTexture; bumpTex: THREE.CanvasTexture } {
  const size = 256;
  const cCol = document.createElement('canvas');
  cCol.width = size;
  cCol.height = size;
  const ctxC = cCol.getContext('2d')!;

  const cBmp = document.createElement('canvas');
  cBmp.width = size;
  cBmp.height = size;
  const ctxB = cBmp.getContext('2d')!;

  // Rich charcoal-graphite automotive soft-touch leather base (not pitch black!)
  ctxC.fillStyle = '#252a33';
  ctxC.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, size, size);

  // Subtle deterministic leather pebble grain
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.8 + rand() * 1.9;
    const v = Math.floor(32 + rand() * 24);
    ctxC.fillStyle = `rgb(${v},${v + 3},${v + 8})`;
    ctxC.beginPath();
    ctxC.arc(x, y, r, 0, Math.PI * 2);
    ctxC.fill();

    const bv = Math.floor(96 + rand() * 96);
    ctxB.fillStyle = `rgb(${bv},${bv},${bv})`;
    ctxB.beginPath();
    ctxB.arc(x, y, r, 0, Math.PI * 2);
    ctxB.fill();
  }

  // Subtle double contrast stitch seam along the dash lip
  ctxC.strokeStyle = 'rgba(205, 195, 178, 0.32)';
  ctxC.lineWidth = 1.4;
  ctxC.setLineDash([5, 5]);
  ctxC.beginPath();
  ctxC.moveTo(0, 22);
  ctxC.lineTo(size, 22);
  ctxC.stroke();

  const colorTex = new THREE.CanvasTexture(cCol);
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.wrapS = colorTex.wrapT = THREE.RepeatWrapping;
  colorTex.repeat.set(5, 2.5);
  colorTex.anisotropy = 4;

  const bumpTex = new THREE.CanvasTexture(cBmp);
  bumpTex.wrapS = bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.repeat.set(5, 2.5);
  bumpTex.anisotropy = 4;

  return { colorTex, bumpTex };
}

/**
 * Zero-Glitch Second-Pass 3D Cockpit Renderer (`renderer.clearDepth()` + dedicated `near=0.02, far=3.0` camera):
 * - v9.5.3: Stitched pebble-grain leather PBR dashboard (`roughness: 0.72`) + PMREM reflections + 3-point cabin light!
 * - Sculpted 3D leather & brushed-aluminum 3-spoke steering wheel with paddle shifters & ergonomic grips!
 * - Hooded anti-glare recessed digital/analog instrument cluster with subtle glass reflection!
 */
export class ZeroGlitchCockpitPass {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private steerWheelPivot = new THREE.Group();
  private clusterCanvas: HTMLCanvasElement;
  private clusterCtx: CanvasRenderingContext2D;
  private clusterTex: THREE.CanvasTexture;
  private clusterAccum = 1.0;
  private hemiLight: THREE.HemisphereLight;
  private dashKeyLight: THREE.DirectionalLight;
  private dashRimLight: THREE.DirectionalLight;
  private hoodLipMesh: THREE.Mesh;
  private hoodLipMat: THREE.MeshStandardMaterial;

  constructor(aspect: number, envTex: THREE.Texture | null = null) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.02, 3.0);
    this.camera.position.set(0, 0, 0);
    this.camera.lookAt(0, -0.06, -1.0);

    if (envTex) {
      this.scene.environment = envTex;
      this.scene.environmentIntensity = 0.68;
    }

    // Balanced 3-point cabin lighting so leather grain, stitch seams & aluminum spokes show rich 3D depth!
    this.hemiLight = new THREE.HemisphereLight(0xdce8f8, 0x1b202b, 0.95);
    this.scene.add(this.hemiLight);

    this.dashKeyLight = new THREE.DirectionalLight(0xfff4e4, 1.15);
    this.dashKeyLight.position.set(0.65, 1.35, 0.55);
    this.scene.add(this.dashKeyLight);

    this.dashRimLight = new THREE.DirectionalLight(0x9ec4f4, 0.55);
    this.dashRimLight.position.set(-0.85, 0.45, -0.25);
    this.scene.add(this.dashRimLight);

    const { colorTex: leatherMap, bumpTex: leatherBump } = createLeatherTextures();

    const dashLeatherMat = new THREE.MeshStandardMaterial({
      map: leatherMap,
      bumpMap: leatherBump,
      bumpScale: 0.0045,
      color: 0xd8dee6,
      roughness: 0.72,
      metalness: 0.06,
      envMapIntensity: 0.75,
    });
    const wheelLeatherMat = new THREE.MeshStandardMaterial({
      map: leatherMap,
      bumpMap: leatherBump,
      bumpScale: 0.0038,
      color: 0xb8c0cc,
      roughness: 0.56,
      metalness: 0.08,
      envMapIntensity: 0.95,
    });
    const brushedAluMat = new THREE.MeshStandardMaterial({
      color: 0xc8d2de,
      roughness: 0.28,
      metalness: 0.84,
      envMapIntensity: 1.35,
    });
    const pianoTrimMat = new THREE.MeshStandardMaterial({
      color: 0x1a202a,
      roughness: 0.16,
      metalness: 0.35,
      envMapIntensity: 1.25,
    });
    const headlinerMat = new THREE.MeshStandardMaterial({
      color: 0x3a404c,
      roughness: 0.84,
      metalness: 0.04,
    });

    // 1. Sculpted Multi-Tier Leather Dashboard + Rounded Leading Pad + Brushed Aluminum Accent Strip
    const dashDeck = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.22, 0.56), dashLeatherMat);
    dashDeck.position.set(0, -0.37, -0.80);
    this.scene.add(dashDeck);

    // Smooth rounded front lip cylinder along dashboard edge (kills harsh boxy edges!)
    const dashLip = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 1.72, 16), dashLeatherMat);
    dashLip.rotation.z = Math.PI / 2;
    dashLip.position.set(0, -0.268, -0.53);
    this.scene.add(dashLip);

    // Brushed aluminum horizontal dash inlay + subtle HVAC vent bezels
    const accentStrip = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.014, 0.022), brushedAluMat);
    accentStrip.position.set(0, -0.282, -0.506);
    this.scene.add(accentStrip);

    for (const vx of [-0.46, 0.46]) {
      const ventFrame = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.052, 0.03), brushedAluMat);
      ventFrame.position.set(vx, -0.312, -0.515);
      this.scene.add(ventFrame);
      const ventCore = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.038, 0.034), pianoTrimMat);
      ventCore.position.set(vx, -0.312, -0.515);
      this.scene.add(ventCore);
    }

    // Curved arched instrument binnacle hood over the gauge cluster
    const binnacleArch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.25, 0.26, 24, 1, true, -Math.PI * 0.48, Math.PI * 0.96),
      dashLeatherMat
    );
    binnacleArch.rotation.x = Math.PI / 2;
    binnacleArch.position.set(0, -0.33, -0.68);
    binnacleArch.scale.set(1.06, 0.86, 1.0);
    this.scene.add(binnacleArch);

    // Back shroud behind gauge cluster
    const binnacleBack = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.17, 0.08), pianoTrimMat);
    binnacleBack.position.set(0, -0.228, -0.65);
    this.scene.add(binnacleBack);

    // 2. Clean Matte Exterior Hood Tip (matches player paint, zero glare blowout!)
    this.hoodLipMat = new THREE.MeshStandardMaterial({
      color: 0xd7c39e,
      roughness: 0.44,
      metalness: 0.34,
      envMapIntensity: 0.95,
    });
    const hoodGeo = new THREE.BoxGeometry(1.26, 0.045, 0.62);
    this.hoodLipMesh = new THREE.Mesh(hoodGeo, this.hoodLipMat);
    this.hoodLipMesh.position.set(0, -0.325, -1.36);
    this.hoodLipMesh.rotation.x = 0.055;
    this.scene.add(this.hoodLipMesh);

    // 3. Slim Rounded A-Pillars with Two-Tone Headliner Fabric Trim (non-blocky!)
    const pillarGeo = new THREE.CylinderGeometry(0.028, 0.036, 0.80, 12);
    const pillarL = new THREE.Mesh(pillarGeo, headlinerMat);
    pillarL.position.set(-0.76, 0.05, -0.74);
    pillarL.rotation.z = -0.25;
    pillarL.rotation.x = -0.32;
    this.scene.add(pillarL);

    const pillarR = new THREE.Mesh(pillarGeo, headlinerMat);
    pillarR.position.set(0.76, 0.05, -0.74);
    pillarR.rotation.z = 0.25;
    pillarR.rotation.x = -0.32;
    this.scene.add(pillarR);

    // Roof Header + Sleek Framed Interior Rearview Mirror
    const roofHeader = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.085, 0.15), headlinerMat);
    roofHeader.position.set(0, 0.44, -0.62);
    this.scene.add(roofHeader);

    const mirrorStem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.09, 8), pianoTrimMat);
    mirrorStem.position.set(0.24, 0.37, -0.62);
    this.scene.add(mirrorStem);

    const mirrorBody = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.054, 0.022), pianoTrimMat);
    mirrorBody.position.set(0.24, 0.32, -0.62);
    this.scene.add(mirrorBody);

    // 4. Recessed Instrument Cluster Screen with Soft Anti-Glare Lighting
    this.clusterCanvas = document.createElement('canvas');
    this.clusterCanvas.width = 512;
    this.clusterCanvas.height = 256;
    this.clusterCtx = this.clusterCanvas.getContext('2d')!;
    this.clusterTex = new THREE.CanvasTexture(this.clusterCanvas);
    this.clusterTex.colorSpace = THREE.SRGBColorSpace;
    this.clusterTex.anisotropy = 4;

    const clusterMat = new THREE.MeshStandardMaterial({
      map: this.clusterTex,
      emissiveMap: this.clusterTex,
      emissive: new THREE.Color(0xdce8f8),
      emissiveIntensity: 0.72,
      roughness: 0.18,
      metalness: 0.10,
    });
    const clusterScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.40, 0.155), clusterMat);
    clusterScreen.position.set(0, -0.226, -0.60);
    clusterScreen.rotation.x = -0.10;
    this.scene.add(clusterScreen);

    // Steering Column Stalks (behind wheel)
    const stalkGeo = new THREE.CylinderGeometry(0.006, 0.008, 0.12, 8);
    const stalkL = new THREE.Mesh(stalkGeo, pianoTrimMat);
    stalkL.rotation.z = Math.PI / 2 - 0.18;
    stalkL.position.set(-0.11, -0.255, -0.51);
    this.scene.add(stalkL);
    const stalkR = new THREE.Mesh(stalkGeo, pianoTrimMat);
    stalkR.rotation.z = Math.PI / 2 + 0.18;
    stalkR.position.set(0.11, -0.255, -0.51);
    this.scene.add(stalkR);

    // 5. Sculpted 3D Leather & Brushed-Aluminum Multi-Spoke Steering Wheel
    this.steerWheelPivot.position.set(0, -0.275, -0.45);
    this.steerWheelPivot.rotation.x = -0.23;

    // Smooth thick leather rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.0175, 18, 44), wheelLeatherMat);
    this.steerWheelPivot.add(rim);

    // Subtle metallic inner bezel ring inside steering wheel rim
    const innerRing = new THREE.Mesh(new THREE.TorusGeometry(0.148, 0.0032, 8, 40), brushedAluMat);
    innerRing.position.z = 0.004;
    this.steerWheelPivot.add(innerRing);

    // Top-center sporty stitched orientation ring (muted crimson leather, non-cartoony)
    const topMark = new THREE.Mesh(
      new THREE.TorusGeometry(0.0182, 0.005, 10, 18),
      new THREE.MeshStandardMaterial({ color: 0xb82936, roughness: 0.48, metalness: 0.1 })
    );
    topMark.rotation.y = Math.PI / 2;
    topMark.position.set(0, 0.165, 0);
    this.steerWheelPivot.add(topMark);

    // Sculpted circular airbag boss + brushed aluminum ring + emblem
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.060, 0.036, 28), dashLeatherMat);
    hub.rotation.x = Math.PI / 2;
    this.steerWheelPivot.add(hub);

    const hubRing = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.0035, 10, 28), brushedAluMat);
    hubRing.position.z = 0.018;
    this.steerWheelPivot.add(hubRing);

    const emblem = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.006, 20), brushedAluMat);
    emblem.rotation.x = Math.PI / 2;
    emblem.position.z = 0.020;
    this.steerWheelPivot.add(emblem);

    // 3 Sculpted Brushed-Aluminum & Piano-Black Spokes + Paddle Shifters
    const spokeL = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.024, 0.018), pianoTrimMat);
    spokeL.position.set(-0.095, -0.006, -0.004);
    this.steerWheelPivot.add(spokeL);
    const spokeLTrim = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.008, 0.020), brushedAluMat);
    spokeLTrim.position.set(-0.095, -0.014, -0.001);
    this.steerWheelPivot.add(spokeLTrim);

    const spokeR = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.024, 0.018), pianoTrimMat);
    spokeR.position.set(0.095, -0.006, -0.004);
    this.steerWheelPivot.add(spokeR);
    const spokeRTrim = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.008, 0.020), brushedAluMat);
    spokeRTrim.position.set(0.095, -0.014, -0.001);
    this.steerWheelPivot.add(spokeRTrim);

    // Split sporty lower Y-spoke
    const spokeBL = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.118, 0.018), brushedAluMat);
    spokeBL.position.set(-0.016, -0.095, -0.003);
    spokeBL.rotation.z = -0.08;
    this.steerWheelPivot.add(spokeBL);
    const spokeBR = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.118, 0.018), brushedAluMat);
    spokeBR.position.set(0.016, -0.095, -0.003);
    spokeBR.rotation.z = 0.08;
    this.steerWheelPivot.add(spokeBR);

    // Subtle metallic paddle shifters behind spokes
    for (const sx of [-0.098, 0.098]) {
      const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.056, 0.006), brushedAluMat);
      paddle.position.set(sx, 0.024, -0.022);
      this.steerWheelPivot.add(paddle);
    }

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
      this.hemiLight.intensity = 0.42;
      this.dashKeyLight.intensity = 0.36;
      this.dashKeyLight.color.setHex(0x9cb8dc);
      this.dashRimLight.intensity = 0.34;
      this.scene.environmentIntensity = 0.38;
    } else if (isSunset) {
      this.hemiLight.intensity = 0.86;
      this.dashKeyLight.intensity = 1.15;
      this.dashKeyLight.color.setHex(0xffd096);
      this.dashRimLight.intensity = 0.55;
      this.scene.environmentIntensity = 0.68;
    } else {
      this.hemiLight.intensity = 1.02;
      this.dashKeyLight.intensity = 1.25;
      this.dashKeyLight.color.setHex(0xfff7ec);
      this.dashRimLight.intensity = 0.60;
      this.scene.environmentIntensity = 0.78;
    }
  }

  update(dt: number, tel: CockpitTelemetry): void {
    const targetWheelZ = THREE.MathUtils.clamp(tel.steerAngle * 2.55, -1.65, 1.65);
    this.steerWheelPivot.rotation.z = THREE.MathUtils.lerp(
      this.steerWheelPivot.rotation.z,
      targetWheelZ,
      Math.min(1, dt * 14)
    );

    this.clusterAccum += dt;
    if (this.clusterAccum >= 1 / 18) {
      this.clusterAccum = 0;
      this.redrawCluster(tel);
    }
  }

  private redrawCluster(t: CockpitTelemetry): void {
    const ctx = this.clusterCtx;
    // Soft deep automotive OLED background gradient
    const bg = ctx.createLinearGradient(0, 0, 0, 256);
    bg.addColorStop(0, '#0a0f18');
    bg.addColorStop(1, '#111824');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 256);

    ctx.strokeStyle = 'rgba(148, 175, 210, 0.24)';
    ctx.lineWidth = 3;
    ctx.strokeRect(5, 5, 502, 246);

    // LEFT ANALOG-DIGITAL TACHOMETER WITH TICK MARKS
    const rpmCx = 116;
    const rpmCy = 138;
    const dialR = 76;
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#1d2736';
    ctx.beginPath();
    ctx.arc(rpmCx, rpmCy, dialR, Math.PI * 0.78, Math.PI * 2.22);
    ctx.stroke();

    // Tick marks 0..7
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.45)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 7; i++) {
      const a = Math.PI * 0.78 + (Math.PI * 1.44 * i) / 7;
      ctx.beginPath();
      ctx.moveTo(rpmCx + Math.cos(a) * (dialR - 12), rpmCy + Math.sin(a) * (dialR - 12));
      ctx.lineTo(rpmCx + Math.cos(a) * (dialR + 4), rpmCy + Math.sin(a) * (dialR + 4));
      ctx.stroke();
    }

    const rpmEnd = Math.PI * 0.78 + Math.PI * 1.44 * THREE.MathUtils.clamp(t.rpmNorm, 0.04, 1.0);
    ctx.lineWidth = 10;
    ctx.strokeStyle = t.rpmNorm > 0.84 ? '#dc2626' : t.rpmNorm > 0.62 ? '#d97706' : '#38bdf8';
    ctx.beginPath();
    ctx.arc(rpmCx, rpmCy, dialR, Math.PI * 0.78, rpmEnd);
    ctx.stroke();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = '700 30px Cairo, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((t.rpmNorm * 7.0).toFixed(1), rpmCx, rpmCy - 4);
    ctx.fillStyle = '#8fa3bc';
    ctx.font = '600 13px Cairo, sans-serif';
    ctx.fillText('RPM x1000', rpmCx, rpmCy + 24);

    // CENTER SPEEDOMETER + REFINED GEAR INDICATOR
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 62px Cairo, sans-serif';
    ctx.fillText(String(Math.round(t.speedKmh)), 256, 112);
    ctx.fillStyle = '#8fa3bc';
    ctx.font = '600 16px Cairo, sans-serif';
    ctx.fillText('KM/H', 256, 150);

    ctx.fillStyle = t.gear === 'R' ? 'rgba(185, 28, 28, 0.88)' : 'rgba(217, 119, 6, 0.85)';
    ctx.beginPath();
    ctx.roundRect(224, 174, 64, 34, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 22px Cairo, sans-serif';
    ctx.fillText(t.gear, 256, 192);

    if (t.headlightsOn) {
      ctx.fillStyle = t.highBeam ? '#38bdf8' : '#4ade80';
      ctx.font = '700 17px Cairo, sans-serif';
      ctx.fillText(t.highBeam ? 'HIGH BEAM' : 'LOW BEAM', 256, 34);
    }
    if (t.isDrifting) {
      ctx.fillStyle = '#fbbf24';
      ctx.font = '700 16px Cairo, sans-serif';
      ctx.fillText('TCS OFF', 256, 230);
    }

    // RIGHT: FUEL & ENGINE TEMP / HEALTH BARS
    const rx = 398;
    ctx.fillStyle = '#9fb0c6';
    ctx.font = '600 15px Cairo, sans-serif';
    ctx.fillText('FUEL', rx, 68);
    ctx.fillStyle = '#1b2432';
    ctx.beginPath();
    ctx.roundRect(342, 82, 112, 14, 5);
    ctx.fill();
    ctx.fillStyle = t.fuelPct < 20 ? '#dc2626' : '#34d399';
    ctx.beginPath();
    ctx.roundRect(342, 82, Math.max(4, Math.round(1.12 * THREE.MathUtils.clamp(t.fuelPct, 0, 100))), 14, 5);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 15px Cairo, sans-serif';
    ctx.fillText(`${Math.round(t.fuelPct)}%`, rx, 114);

    ctx.fillStyle = '#9fb0c6';
    ctx.font = '600 15px Cairo, sans-serif';
    ctx.fillText('STATUS', rx, 158);
    const healthPct = Math.max(0, 100 - Math.round(t.damagePct));
    ctx.fillStyle = '#1b2432';
    ctx.beginPath();
    ctx.roundRect(342, 172, 112, 14, 5);
    ctx.fill();
    ctx.fillStyle = healthPct < 40 ? '#dc2626' : healthPct < 75 ? '#f59e0b' : '#38bdf8';
    ctx.beginPath();
    ctx.roundRect(342, 172, Math.max(4, Math.round(1.12 * healthPct)), 14, 5);
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 15px Cairo, sans-serif';
    ctx.fillText(`${healthPct}%`, rx, 204);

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
