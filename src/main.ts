import './styles/index.css';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Corridor } from './world/corridor';
import { buildYemeniWorld } from './world/worldBuilder';
import { QualityPreset } from './world/textures';
import {
  ALL_VEHICLE_KINDS,
  auditVehicle,
  BuiltVehicle,
  createVehicleInstance,
  FLAGSHIP_REAL_VEHICLES,
  GarageFilterGroup,
  getCatalogByCategory,
  getGarageFilterGroup,
  getLoadedVehicleModels,
  getRealGlbFileForKind,
  getVehicleEngineClass,
  isSketchfabVehicle,
  preloadAllRealVehicles,
  preloadCoreVehicle,
  preloadSketchfabVehicles,
  preloadTrafficVehicles,
  setVehicleContactShadowTexture,
  SKETCHFAB_VEHICLES,
  UNIQUE_GARAGE_CATALOG,
  VEHICLE_CATALOG,
  VEHICLE_MAP,
  VehicleAuditResult,
  VehicleKind,
} from './game/vehicleModels';
import { CameraMode, PlayerController } from './game/playerController';
import { WeatherId, WeatherSystem } from './game/weather';
import { TrafficAndEvents, TrafficDensity } from './game/trafficAndEvents';
import { RealAudioEngine } from './game/audio';
import { MultiTouchControls } from './game/controls';
import { MultiplayerClient } from './game/multiplayer';
import { VehicleEffectsManager } from './game/vehicleEffects';
import { GarageShowroom3D, ShowroomScreenMetrics } from './game/garageShowroom';
import { ZeroGlitchCockpitPass } from './game/cockpitPass';
import {
  GlassTint,
  loadVehicleCustomization,
  PAINT_PRESETS,
  PaintFinish,
  RimColorId,
  VehicleCustomConfig,
} from './game/vehicleCustomization';

// Register Cache-First PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// =========================================================================
// SAFE WEBGL RENDERER INIT (WebGL2 -> WebGL1 Fallback + Graceful Error UI)
// =========================================================================
const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

function createSafeRenderer(targetCanvas: HTMLCanvasElement): {
  renderer: THREE.WebGLRenderer;
  contextLabel: string;
} | null {
  try {
    const renderer = new THREE.WebGLRenderer({
      canvas: targetCanvas,
      antialias: (window.devicePixelRatio || 1) <= 1.25,
      powerPreference: 'high-performance',
    });
    const isWebGL2 = renderer.capabilities.isWebGL2;
    return { renderer, contextLabel: isWebGL2 ? 'webgl2' : 'webgl1' };
  } catch {
    try {
      const gl1 =
        (targetCanvas.getContext('webgl') as WebGLRenderingContext | null) ||
        (targetCanvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
      if (!gl1) return null;
      const renderer = new THREE.WebGLRenderer({
        canvas: targetCanvas,
        context: gl1,
        antialias: false,
      });
      return { renderer, contextLabel: 'webgl1-fallback' };
    } catch {
      return null;
    }
  }
}

const initRes = createSafeRenderer(canvas);
if (!initRes) {
  document.getElementById('webgl-error')?.classList.remove('hidden');
  throw new Error('WebGL context unavailable on this device.');
}

const { renderer, contextLabel } = initRes;
const maxAniso = renderer.capabilities.getMaxAnisotropy();

renderer.setSize(window.innerWidth, window.innerHeight, false);
// v9.5.3-web: True AgX Filmic Tone Mapping (exposure = 1.05) — balanced PBR contrast & ZERO washed-out glare!
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 1100);

// =========================================================================
// PBR ENVIRONMENT REFLECTIONS (v9.5.3):
// - RoomEnvironment PMREM for 3D Showroom & Cockpit (1.15 intensity -> crisp metallic/glass reflections)
// - Dynamic Sky/Sun PMREM for Road Scene (morning / sunset / rain / night, intensity 1.05-1.15!)
// =========================================================================
let sharedRoomEnvTex: THREE.Texture | null = null;
const roadSkyEnvCache = new Map<WeatherId, THREE.Texture>();
let sharedPmremGen: THREE.PMREMGenerator | null = null;

function getRoadSkyEnvTexture(id: WeatherId): THREE.Texture | null {
  const existing = roadSkyEnvCache.get(id);
  if (existing) return existing;
  if (!sharedPmremGen) return sharedRoomEnvTex;

  const envScene = new THREE.Scene();
  const palette: Record<WeatherId, { top: number; horiz: number; ground: number; sun: number; sunPos: [number, number, number]; sunScale: number }> = {
    morning: { top: 0x3b82f6, horiz: 0xdbeafe, ground: 0x3a4a34, sun: 0xfff8e6, sunPos: [18, 22, -16], sunScale: 6.5 },
    sunset:  { top: 0x2a4578, horiz: 0xf4a261, ground: 0x2f362c, sun: 0xffd27a, sunPos: [22, 11, -18], sunScale: 7.5 },
    rain:    { top: 0x475569, horiz: 0x94a3b8, ground: 0x252d36, sun: 0xcbd5e1, sunPos: [12, 24, -10], sunScale: 9.0 },
    night:   { top: 0x0b1326, horiz: 0x1e2c48, ground: 0x0c1018, sun: 0x9ec5ff, sunPos: [-16, 20, -14], sunScale: 4.5 },
  };
  const p = palette[id];

  // Procedural vertical gradient sky dome for realistic automotive reflections!
  const skyGeo = new THREE.SphereGeometry(40, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uTop: { value: new THREE.Color(p.top) },
      uHoriz: { value: new THREE.Color(p.horiz) },
      uGround: { value: new THREE.Color(p.ground) },
    },
    vertexShader: `varying vec3 vPos; void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uTop; uniform vec3 uHoriz; uniform vec3 uGround;
      varying vec3 vPos;
      void main() {
        float h = normalize(vPos).y;
        vec3 col = h >= 0.0 ? mix(uHoriz, uTop, pow(clamp(h, 0.0, 1.0), 0.55))
                            : mix(uHoriz * 0.65, uGround, pow(clamp(-h, 0.0, 1.0), 0.45));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  // Sun/Moon specular reflection disc + soft horizon bounce panel
  const sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(p.sunScale, 16, 12),
    new THREE.MeshBasicMaterial({ color: p.sun })
  );
  sunDisc.position.set(p.sunPos[0], p.sunPos[1], p.sunPos[2]);
  envScene.add(sunDisc);

  const tex = sharedPmremGen.fromScene(envScene, 0.035).texture;
  skyGeo.dispose();
  skyMat.dispose();
  roadSkyEnvCache.set(id, tex);
  return tex;
}

try {
  sharedPmremGen = new THREE.PMREMGenerator(renderer);
  sharedRoomEnvTex = sharedPmremGen.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = getRoadSkyEnvTexture('sunset') ?? sharedRoomEnvTex;
  scene.environmentIntensity = 1.12;
} catch {
  // Graceful fallback if PMREM unsupported on a rare legacy GPU
}

// 1. Build Real OSM + DEM Corridor & Progressive 27-Chunk Streamer (Ibb -> Ba'dan -> Dalal -> Al-Kharashbah!)
const corridor = new Corridor();
const world = buildYemeniWorld(corridor, maxAniso);
scene.add(world.root);

// Share soft contact shadow WebP texture with all vehicles
setVehicleContactShadowTexture(world.materials.contactShadowTex);

// 2. Fast-Start Core: lazy-load selected HD Player GLB on demand + lightweight Traffic LODs in background!
preloadCoreVehicle().finally(() => {
  preloadTrafficVehicles();
});

let initialVehicle: VehicleKind = 'santafe_new';
try {
  const savedCar = localStorage.getItem('qimmadrive_vehicle');
  if (savedCar && isSketchfabVehicle(savedCar)) {
    initialVehicle = savedCar;
  } else {
    localStorage.setItem('qimmadrive_vehicle', initialVehicle);
  }
} catch {
  // ignore storage restrictions
}

const player = new PlayerController(corridor, canvas, initialVehicle);
scene.add(player.vehicle.root);

const effects = new VehicleEffectsManager();
scene.add(effects.root);
player.attachEffects(effects);
player.attachSolidColliders(world.getNearbySolidBoxes);
player.attachGroundSampler(world.sampleGroundHeight);

const weather = new WeatherSystem(scene);
const traffic = new TrafficAndEvents(corridor, world.materials.contactShadowTex);
scene.add(traffic.root);
player.attachSubstepTrafficCollider(() => traffic.resolvePlayerTrafficCollisions(player));

// v9.5.3-web: Full-Screen Interactive 3D Showroom Garage + PBR Leather 3D Cockpit with RoomEnvironment PMREM!
const showroom = new GarageShowroom3D(canvas, sharedRoomEnvTex);
const cockpit = new ZeroGlitchCockpitPass(window.innerWidth / window.innerHeight, sharedRoomEnvTex);

// 3. Real CC0 Audio Engine (ZERO OscillatorNode!)
const audio = new RealAudioEngine();
const controls = new MultiTouchControls();
const mp = new MultiplayerClient();
scene.add(mp.root);

// =========================================================================
// QUALITY SETTINGS (تلقائي / منخفض / متوسط / عالٍ) + SMART DPR THROTTLING
// =========================================================================
const QUALITY_LABELS_AR: Record<QualityPreset, string> = {
  auto: '⚙ تلقائي',
  low: '⚙ منخفض',
  medium: '⚙ متوسط',
  high: '⚙ عالٍ',
};

let currentQuality: QualityPreset = 'auto';
try {
  const saved = localStorage.getItem('qimmadrive_quality') as QualityPreset | null;
  if (saved && saved in QUALITY_LABELS_AR) currentQuality = saved;
} catch {
  // ignore
}

const btnQuality = document.getElementById('btn-quality') as HTMLButtonElement;
const qualityModal = document.getElementById('quality-modal')!;
const qualityStatsEl = document.getElementById('quality-stats')!;
const qualityBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.quality-opt'));

function applyQualityPreset(preset: QualityPreset): void {
  currentQuality = preset;
  try {
    localStorage.setItem('qimmadrive_quality', preset);
  } catch {
    // ignore
  }

  const nativeDpr = window.devicePixelRatio || 1;
  const isSmallScreen = window.innerWidth <= 920;
  let targetDpr = Math.min(nativeDpr, 1.5);
  if (preset === 'low') targetDpr = Math.min(nativeDpr, 1.0);
  else if (preset === 'medium') targetDpr = Math.min(nativeDpr, 1.35);
  else if (preset === 'high') targetDpr = Math.min(nativeDpr, 2.0);
  else targetDpr = Math.min(nativeDpr, isSmallScreen ? 1.35 : 1.75);

  renderer.setPixelRatio(targetDpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  world.applyQuality(preset, maxAniso);

  btnQuality.textContent = '⚙';
  btnQuality.title = `الجودة: ${QUALITY_LABELS_AR[preset]}`;
  for (const b of qualityBtns) {
    b.classList.toggle('is-selected', b.dataset.quality === preset);
  }
}

applyQualityPreset(currentQuality);

btnQuality.addEventListener('click', () => {
  audio.unlock();
  const st = world.getStreamingStats();
  qualityStatsEl.textContent = `القطع النشطة: [${st.activeChunks.join(', ')}] | المفرّغة: ${st.disposedCount} | DPR: ${renderer.getPixelRatio().toFixed(2)} | الأسطول: ${UNIQUE_GARAGE_CATALOG.length} سيارة`;
  qualityModal.classList.remove('hidden');
});
document.getElementById('quality-close')!.addEventListener('click', () => qualityModal.classList.add('hidden'));
for (const b of qualityBtns) {
  b.addEventListener('click', () => {
    const q = (b.dataset.quality || 'auto') as QualityPreset;
    applyQualityPreset(q);
    qualityModal.classList.add('hidden');
  });
}

// Traffic Density Control (خفيف / متوسط / بدون مرور — default 'light' for zero crowding!)
const densityBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.density-opt'));
function applyTrafficDensity(mode: TrafficDensity): void {
  traffic.setDensity(mode);
  try {
    localStorage.setItem('qimmadrive_traffic_density', mode);
  } catch {
    // ignore
  }
  for (const b of densityBtns) {
    b.classList.toggle('is-selected', b.dataset.density === mode);
  }
}
let savedDensity: TrafficDensity = 'light';
try {
  const d = localStorage.getItem('qimmadrive_traffic_density') as TrafficDensity | null;
  if (d === 'light' || d === 'medium' || d === 'none') savedDensity = d;
} catch {
  // ignore
}
applyTrafficDensity(savedDensity);
for (const b of densityBtns) {
  b.addEventListener('click', () => {
    const mode = (b.dataset.density || 'light') as TrafficDensity;
    applyTrafficDensity(mode);
    const lbl = mode === 'none' ? 'بدون مرور' : mode === 'medium' ? 'متوسط (8 سيارات)' : 'خفيف (6 سيارات)';
    showCornerToast(`🚦 المرور: ${lbl}`);
    qualityModal.classList.add('hidden');
  });
}

// =========================================================================
// FULL-SCREEN 3D INTERACTIVE SHOWROOM GARAGE (v9.5.1-web — 13 Authentic Sketchfab Cars + Collapsible Drawers!)
// =========================================================================
const btnGarage = document.getElementById('btn-garage') as HTMLButtonElement;
const showroomOverlay = document.getElementById('showroom-overlay')!;
const garageBody = document.getElementById('garage-body')!;
const garageTabBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.garage-tab'));
const srCarName = document.getElementById('sr-car-name')!;
const srCarSub = document.getElementById('sr-car-sub')!;
const srEnginePill = document.getElementById('sr-engine-pill')!;
const srStatsBars = document.getElementById('sr-stats-bars')!;
const srPaintSwatches = document.getElementById('sr-paint-swatches')!;
const srFinishBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#sr-finish-seg .sr-seg-btn'));
const srTintBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#sr-tint-seg .sr-seg-btn'));
const srRimBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('#sr-rim-seg .sr-seg-btn'));
const srHeightSlider = document.getElementById('sr-height-slider') as HTMLInputElement;
const srHeightVal = document.getElementById('sr-height-val')!;
const srAccBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.sr-acc-btn[data-acc]'));
const srHlTypeBtn = document.getElementById('sr-hl-type-btn') as HTMLButtonElement;
const srPlateInput = document.getElementById('sr-plate-input') as HTMLInputElement;
const srBtnRev = document.getElementById('sr-btn-rev') as HTMLButtonElement;
const srBtnHorn = document.getElementById('sr-btn-horn') as HTMLButtonElement;
const srBtnLights = document.getElementById('sr-btn-lights') as HTMLButtonElement;
const srBtnDrive = document.getElementById('sr-btn-drive') as HTMLButtonElement;
const srToggleCustom = document.getElementById('sr-toggle-custom') as HTMLButtonElement;
const srToggleStats = document.getElementById('sr-toggle-stats') as HTMLButtonElement;
const srCloseCustom = document.getElementById('sr-close-custom') as HTMLButtonElement;
const srCloseStats = document.getElementById('sr-close-stats') as HTMLButtonElement;
const srCustomPanel = document.getElementById('sr-custom-panel')!;
const srStatsPanel = document.getElementById('sr-stats-panel')!;
const hudLayerEl = document.getElementById('hud')!;

let activeGarageCat: 'all' | '4x4' | 'van' | 'sedan' = 'all';

function setShowroomCustomPanelOpen(open: boolean): void {
  srCustomPanel.classList.toggle('hidden', !open);
  srToggleCustom.classList.toggle('is-open', open);
}

function setShowroomStatsPanelOpen(open: boolean): void {
  srStatsPanel.classList.toggle('hidden', !open);
  srToggleStats.classList.toggle('is-open', open);
}

function syncCockpitHoodColor(): void {
  const spec = player.vehicle.spec;
  const cfg = loadVehicleCustomization(spec.id, spec.defaultPaint, spec.era === 'قديم');
  cockpit.setHoodPaint(cfg.paintHex);
}
syncCockpitHoodColor();

function selectPlayerVehicle(kind: VehicleKind): void {
  const safeKind: VehicleKind = isSketchfabVehicle(kind) ? kind : 'santafe_new';
  player.setVehicle(safeKind, scene);
  syncCockpitHoodColor();
  audio.setVehicleAudio(
    player.vehicle.spec.engineBank,
    player.vehicle.spec.hornType,
    player.vehicle.spec.audioSignature,
    player.vehicle.spec.soundProfile,
    getVehicleEngineClass(safeKind)
  );
  syncSpecialButton();
  try {
    localStorage.setItem('qimmadrive_vehicle', safeKind);
  } catch {
    // ignore
  }
  showCornerToast(`🚗 ${player.vehicle.spec.nameAr}`);
}

function syncShowroomCustomizationUI(kind: VehicleKind, cfg: VehicleCustomConfig): void {
  const item = VEHICLE_MAP[kind];
  srCarName.textContent = item.nameAr;
  srCarSub.textContent = `${item.subtitleAr} • اسحب لتدوير السيارة 360°`;
  srEnginePill.textContent = item.engineLabelAr;

  const p = item.physics;
  const spdPct = Math.min(100, Math.round((p.maxSpeedKmh / 200) * 100));
  srStatsBars.innerHTML = `
    <div class="car-stat-row"><span>السرعة</span><div class="stat-bar"><div class="stat-bar-fill stat-speed" style="width:${spdPct}%"></div></div><span class="stat-val">${p.maxSpeedKmh}</span></div>
    <div class="car-stat-row"><span>التسارع</span><div class="stat-bar"><div class="stat-bar-fill stat-accel" style="width:${p.accelRating}%"></div></div><span class="stat-val">${p.accelRating}</span></div>
    <div class="car-stat-row"><span>الثبات</span><div class="stat-bar"><div class="stat-bar-fill stat-stab" style="width:${p.stabilityRating}%"></div></div><span class="stat-val">${p.stabilityRating}</span></div>
    <div class="car-stat-row"><span>الفرامل</span><div class="stat-bar"><div class="stat-bar-fill stat-brake" style="width:${p.brakeRating}%"></div></div><span class="stat-val">${p.brakeRating}</span></div>
    <div class="car-stat-row"><span>العزم</span><div class="stat-bar"><div class="stat-bar-fill stat-torque" style="width:${p.torqueRating}%"></div></div><span class="stat-val">${p.torqueRating}</span></div>
    <div class="car-stat-row"><span>التفحيط</span><div class="stat-bar"><div class="stat-bar-fill stat-drift" style="width:${p.driftRating}%"></div></div><span class="stat-val">${p.driftRating}</span></div>
  `;

  srPaintSwatches.innerHTML = '';
  for (const sw of PAINT_PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sr-swatch-btn' + (cfg.paintCustomized && cfg.paintHex.toLowerCase() === sw.hex.toLowerCase() ? ' is-active' : '');
    b.style.background = sw.hex;
    b.title = sw.labelAr;
    b.addEventListener('click', () => {
      const next = showroom.updateConfig({ paintHex: sw.hex, paintCustomized: true });
      syncShowroomCustomizationUI(showroom.getKind(), next);
    });
    srPaintSwatches.appendChild(b);
  }

  for (const b of srFinishBtns) b.classList.toggle('is-active', b.dataset.finish === cfg.paintFinish);
  for (const b of srTintBtns) b.classList.toggle('is-active', b.dataset.tint === cfg.glassTint);
  for (const b of srRimBtns) b.classList.toggle('is-active', b.dataset.rim === cfg.rimColor);
  srHeightSlider.value = String(cfg.rideHeightCm);
  srHeightVal.textContent = `${cfg.rideHeightCm > 0 ? '+' : ''}${cfg.rideHeightCm} سم`;

  for (const b of srAccBtns) {
    const k = b.dataset.acc as keyof VehicleCustomConfig;
    b.classList.toggle('is-active', Boolean(cfg[k]));
  }
  srHlTypeBtn.textContent = cfg.headlightType === 'led6000' ? '💡 LED 6000K' : '🔆 هالوجين 3200K';
  srHlTypeBtn.classList.toggle('is-active', cfg.headlightType === 'led6000');
  srPlateInput.value = cfg.plateNumber;
  srBtnLights.classList.toggle('is-on', showroom.headlightsOn);
}

function renderShowroomStrip(): void {
  const items =
    activeGarageCat === 'all'
      ? UNIQUE_GARAGE_CATALOG
      : UNIQUE_GARAGE_CATALOG.filter((item) => getGarageFilterGroup(item.id) === activeGarageCat);
  const selected = showroom.getKind();

  garageBody.innerHTML = '';
  for (const item of items) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.dataset.vehicleId = item.id;
    chip.className = 'sr-car-chip' + (item.id === selected ? ' is-selected' : '');
    chip.innerHTML = `
      <span class="sr-chip-name">${item.nameAr}</span>
      <span class="sr-chip-meta"><span>${item.engineLabelAr}</span><span>${item.physics.maxSpeedKmh} كم/س</span></span>
    `;
    chip.addEventListener('click', () => {
      audio.unlock();
      const cfg = showroom.selectVehicle(item.id);
      audio.setVehicleAudio(
        item.engineBank,
        item.hornType,
        item.audioSignature,
        item.soundProfile,
        getVehicleEngineClass(item.id)
      );
      syncShowroomCustomizationUI(item.id, cfg);
      renderShowroomStrip();
    });
    garageBody.appendChild(chip);
  }
}

function openShowroomGarage(kind?: VehicleKind): void {
  const rawTarget = kind ?? player.vehicle.kind;
  const target: VehicleKind = isSketchfabVehicle(rawTarget) ? rawTarget : 'santafe_new';
  const cfg = showroom.open(target);
  // Both side drawers start CLOSED by default so the 3D car occupies ~70% of the screen cleanly!
  setShowroomCustomPanelOpen(false);
  setShowroomStatsPanelOpen(false);
  hudLayerEl.classList.add('hidden');
  showroomOverlay.classList.remove('hidden');
  syncShowroomCustomizationUI(target, cfg);
  renderShowroomStrip();
}

function closeShowroomGarage(applySelection: boolean): void {
  const chosenKind = showroom.getKind();
  showroom.close();
  setShowroomCustomPanelOpen(false);
  setShowroomStatsPanelOpen(false);
  showroomOverlay.classList.add('hidden');
  hudLayerEl.classList.remove('hidden');
  if (applySelection) {
    selectPlayerVehicle(chosenKind);
    audio.playDoorClose();
  } else {
    player.applySavedCustomization();
    syncCockpitHoodColor();
    const s = player.vehicle.spec;
    audio.setVehicleAudio(s.engineBank, s.hornType, s.audioSignature, s.soundProfile, getVehicleEngineClass(s.id));
  }
}

btnGarage.addEventListener('click', () => {
  audio.unlock();
  openShowroomGarage();
});
document.getElementById('garage-close')!.addEventListener('click', () => closeShowroomGarage(false));
srBtnDrive.addEventListener('click', () => {
  audio.unlock();
  closeShowroomGarage(true);
});

srToggleCustom.addEventListener('click', () => {
  setShowroomCustomPanelOpen(srCustomPanel.classList.contains('hidden'));
});
srCloseCustom.addEventListener('click', () => setShowroomCustomPanelOpen(false));
srToggleStats.addEventListener('click', () => {
  setShowroomStatsPanelOpen(srStatsPanel.classList.contains('hidden'));
});
srCloseStats.addEventListener('click', () => setShowroomStatsPanelOpen(false));

for (const tab of garageTabBtns) {
  tab.addEventListener('click', () => {
    const val = tab.dataset.cat || 'all';
    activeGarageCat = val === '4x4' ? '4x4' : val === 'van' ? 'van' : val === 'sedan' ? 'sedan' : 'all';
    for (const t of garageTabBtns) t.classList.toggle('is-active', t === tab);
    renderShowroomStrip();
  });
}

for (const b of srFinishBtns) {
  b.addEventListener('click', () => {
    const next = showroom.updateConfig({ paintFinish: (b.dataset.finish || 'gloss') as PaintFinish, paintCustomized: true });
    syncShowroomCustomizationUI(showroom.getKind(), next);
  });
}
for (const b of srTintBtns) {
  b.addEventListener('click', () => {
    const next = showroom.updateConfig({ glassTint: (b.dataset.tint || 'medium') as GlassTint, glassCustomized: true });
    syncShowroomCustomizationUI(showroom.getKind(), next);
  });
}
for (const b of srRimBtns) {
  b.addEventListener('click', () => {
    const next = showroom.updateConfig({ rimColor: (b.dataset.rim || 'silver') as RimColorId, rimCustomized: true });
    syncShowroomCustomizationUI(showroom.getKind(), next);
  });
}
srHeightSlider.addEventListener('input', () => {
  const cm = Number(srHeightSlider.value);
  const next = showroom.updateConfig({ rideHeightCm: cm });
  srHeightVal.textContent = `${next.rideHeightCm > 0 ? '+' : ''}${next.rideHeightCm} سم`;
});
for (const b of srAccBtns) {
  b.addEventListener('click', () => {
    const key = b.dataset.acc as keyof VehicleCustomConfig;
    const cur = showroom.getConfig();
    const next = showroom.updateConfig({ [key]: !cur[key] } as Partial<VehicleCustomConfig>);
    syncShowroomCustomizationUI(showroom.getKind(), next);
  });
}
srHlTypeBtn.addEventListener('click', () => {
  const cur = showroom.getConfig();
  const next = showroom.updateConfig({
    headlightType: cur.headlightType === 'led6000' ? 'halogen3200' : 'led6000',
  });
  syncShowroomCustomizationUI(showroom.getKind(), next);
});
srPlateInput.addEventListener('input', () => {
  showroom.updateConfig({ plateNumber: srPlateInput.value });
});
srBtnRev.addEventListener('click', () => {
  audio.unlock();
  showroom.triggerRevPreview();
  audio.updateEngine(0.86, 1.0, 55, 'D2');
  setTimeout(() => audio.updateEngine(0.14, 0.0, 0, 'D1'), 850);
});
srBtnHorn.addEventListener('pointerdown', () => {
  audio.unlock();
  audio.setHorn(true);
});
const stopShowroomHorn = () => audio.setHorn(false);
srBtnHorn.addEventListener('pointerup', stopShowroomHorn);
srBtnHorn.addEventListener('pointerleave', stopShowroomHorn);
srBtnLights.addEventListener('click', () => {
  const on = showroom.toggleHeadlights();
  srBtnLights.classList.toggle('is-on', on);
});

// =========================================================================
// QUICK REGION TELEPORT MODAL (📍 الخريطة — 9 REAL OSM+DEM STATIONS!)
// =========================================================================
const btnMap = document.getElementById('btn-map') as HTMLButtonElement;
const mapModal = document.getElementById('map-modal')!;
const mapGrid = document.getElementById('map-grid')!;
const mapRouteSummary = document.getElementById('map-route-summary')!;

function teleportToCheckpoint(idx: number): void {
  const clamped = Math.max(0, Math.min(corridor.checkpoints.length - 1, idx));
  const cp = corridor.checkpoints[clamped];
  if (!cp) return;
  player.resetToIndex(cp.roadIndex);
  // Immediately kick chunk streaming for the destination so chunks load right away!
  const targetS = cp.s ?? player.lastProjection.sample.s;
  world.updateStreaming(player.pos, targetS, camera, 0.25, weather.lampLightEnergy);
  showCornerToast(`📍 ${cp.shortAr || cp.labelAr}`);
}

function renderMapStations(): void {
  const totalKm = (corridor.totalLengthM / 1000).toFixed(1);
  mapRouteSummary.textContent = `مسار OSM + DEM الحقيقي (${totalKm} كم • ${corridor.checkpoints.length} محطات): شارع الثلاثين إب ← بعدان ← الميدان ← حيسان ← دلال ← الخرشبة`;
  mapGrid.innerHTML = '';
  const curS = player.lastProjection.sample.s;

  corridor.checkpoints.forEach((cp, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'map-station-card';
    const cpS = cp.s ?? 0;
    const isNear = Math.abs(curS - cpS) < 900;
    if (isNear) btn.classList.add('is-current');
    const kmStr = (cpS / 1000).toFixed(1);
    const elevStr = cp.elevM ? `${Math.round(cp.elevM)} م` : '';
    const isUrban = cp.zoneClass === 'urban_souq';
    const badgeHtml = isUrban
      ? '<span class="map-badge map-badge-urban">🏙️ إنارة مدينة/سوق</span>'
      : '<span class="map-badge map-badge-dark">⛰️ جبلي مظلم ليلًا</span>';

    btn.innerHTML = `
      <div class="map-st-head">
        <span class="map-st-num">#${idx + 1}</span>
        ${badgeHtml}
      </div>
      <div class="map-st-title">${cp.labelAr}</div>
      <div class="map-st-meta">
        <span>🛣️ كم ${kmStr}</span>
        <span>${elevStr ? '⛰️ ' + elevStr : ''}</span>
      </div>
    `;
    btn.addEventListener('click', () => {
      audio.unlock();
      teleportToCheckpoint(idx);
      mapModal.classList.add('hidden');
    });
    mapGrid.appendChild(btn);
  });
}

btnMap.addEventListener('click', () => {
  audio.unlock();
  renderMapStations();
  mapModal.classList.remove('hidden');
});
document.getElementById('map-close')!.addEventListener('click', () => mapModal.classList.add('hidden'));

// =========================================================================
// HUD, WEATHER, MULTI-TOUCH & MULTIPLAYER WIRING
// =========================================================================
const btnWeather = document.getElementById('btn-weather') as HTMLButtonElement;
const btnBeam = document.getElementById('btn-beam') as HTMLButtonElement;
const btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
const btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
const btnRepair = document.getElementById('btn-repair') as HTMLButtonElement;
const btnSpecial = document.getElementById('btn-special') as HTMLButtonElement;
const btnFullscreen = document.getElementById('btn-fullscreen') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnMp = document.getElementById('btn-mp') as HTMLButtonElement;

const syncBeamButton = () => {
  const isNight = weather.current === 'night';
  btnBeam.classList.toggle('hidden', !isNight);
  btnBeam.classList.toggle('is-high', player.highBeam);
  btnBeam.textContent = player.highBeam ? '🔦 عالي' : '💡 واطي';
};

const setWeatherState = (id: WeatherId) => {
  btnWeather.textContent = weather.apply(id, world, player);
  player.setRainMode(id === 'rain');
  cockpit.setLightingMode(id === 'night', id === 'sunset');
  audio.setWeather(id);
  const skyEnv = getRoadSkyEnvTexture(id);
  if (skyEnv) scene.environment = skyEnv;
  scene.environmentIntensity = id === 'night' ? 0.45 : id === 'rain' ? 0.92 : id === 'morning' ? 1.15 : 1.10;
  renderer.toneMappingExposure = 1.05;
  syncBeamButton();
};
setWeatherState('sunset');

const zoneNameEl = document.getElementById('zone-name')!;
const metaElevEl = document.getElementById('meta-elev')!;
const metaFuelEl = document.getElementById('meta-fuel')!;
const metaDamageEl = document.getElementById('meta-damage')!;
const navTurnEl = document.getElementById('nav-turn')!;
const navFuelEl = document.getElementById('nav-fuel')!;
const cornerToastEl = document.getElementById('corner-toast')!;
const speedValEl = document.getElementById('speed-val')!;
const gearBadgeEl = document.getElementById('gear-badge')!;
const driftBadgeEl = document.getElementById('drift-badge')!;
const rpmFillEl = document.getElementById('rpm-fill') as HTMLElement;

const minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
const mmCtx = minimapCanvas.getContext('2d')!;

let toastText = '';
let toastTimer = 0;
function showCornerToast(msg: string): void {
  toastText = msg;
  toastTimer = 1.5;
}

function syncSpecialButton(): void {
  const meta = player.getSpecialButtonMeta();
  btnSpecial.classList.toggle('hidden', !meta.visible);
  btnSpecial.classList.toggle('is-on', meta.active);
  if (meta.visible) btnSpecial.textContent = meta.label;
}
syncSpecialButton();

player.onRefuelToast = (msg) => showCornerToast(msg);
player.onImpact = (kmh) => audio.playCrash(kmh);
player.onRepair = () => audio.playRepair();
player.onAirBrake = () => audio.playAirBrakeRelease();
player.onSpecialChange = (active, ability) => {
  audio.setSpecialAudio(active, ability);
  syncSpecialButton();
};
traffic.onTrafficAngryHorn = (ht) => audio.playTrafficAngryHorn(ht);

audio.setVehicleAudio(
  player.vehicle.spec.engineBank,
  player.vehicle.spec.hornType,
  player.vehicle.spec.audioSignature,
  player.vehicle.spec.soundProfile,
  getVehicleEngineClass(player.vehicle.spec.id)
);

// Fullscreen API + smart auto-fullscreen on mobile first touch
let autoFullscreenTried = false;
function toggleFullscreen(): void {
  const docEl = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  const doc = document as Document & {
    webkitFullscreenElement?: Element;
    webkitExitFullscreen?: () => Promise<void> | void;
  };
  try {
    if (!doc.fullscreenElement && !doc.webkitFullscreenElement) {
      if (docEl.requestFullscreen) {
        docEl.requestFullscreen().catch(() => {});
      } else if (docEl.webkitRequestFullscreen) {
        docEl.webkitRequestFullscreen();
      }
    } else {
      if (doc.exitFullscreen) {
        doc.exitFullscreen().catch(() => {});
      } else if (doc.webkitExitFullscreen) {
        doc.webkitExitFullscreen();
      }
    }
  } catch {
    // Graceful no-op on browsers that disallow Fullscreen API
  }
}
btnFullscreen.addEventListener('click', () => {
  audio.unlock();
  toggleFullscreen();
});
document.addEventListener('fullscreenchange', () => {
  btnFullscreen.textContent = document.fullscreenElement ? '🗗' : '⛶';
});

btnSpecial.addEventListener('click', () => {
  audio.unlock();
  player.toggleSpecial();
});

// =========================================================================
// AUDIO MIXER MODAL (Engine / SFX / Weather / Intermittent Crickets / Mute All)
// =========================================================================
const btnAudioMixer = document.getElementById('btn-audio-mixer') as HTMLButtonElement;
const audioModal = document.getElementById('audio-modal')!;
const mixerEngine = document.getElementById('mixer-engine') as HTMLInputElement;
const mixerSfx = document.getElementById('mixer-sfx') as HTMLInputElement;
const mixerWeather = document.getElementById('mixer-weather') as HTMLInputElement;
const mixerCrickets = document.getElementById('mixer-crickets') as HTMLInputElement;
const mixerEnginePct = document.getElementById('mixer-engine-pct')!;
const mixerSfxPct = document.getElementById('mixer-sfx-pct')!;
const mixerWeatherPct = document.getElementById('mixer-weather-pct')!;
const mixerMuteAllBtn = document.getElementById('mixer-mute-all') as HTMLButtonElement;

function syncAudioUi(): void {
  const m = audio.mixer;
  const eng = Math.round(m.engine * 100);
  const sfx = Math.round(m.sfx * 100);
  const wth = Math.round(m.weather * 100);
  mixerEngine.value = String(eng);
  mixerSfx.value = String(sfx);
  mixerWeather.value = String(wth);
  mixerCrickets.checked = audio.cricketsEnabled;
  mixerEnginePct.textContent = `${eng}%`;
  mixerSfxPct.textContent = `${sfx}%`;
  mixerWeatherPct.textContent = `${wth}%`;
  btnMute.textContent = m.muted ? '🔇' : '🔊';
  mixerMuteAllBtn.textContent = m.muted ? '🔊 تشغيل الصوت' : '🔇 كتم الكل';
}
syncAudioUi();

btnAudioMixer.addEventListener('click', () => {
  audio.unlock();
  syncAudioUi();
  audioModal.classList.remove('hidden');
});
document.getElementById('audio-close')!.addEventListener('click', () => audioModal.classList.add('hidden'));
document.getElementById('mixer-done')!.addEventListener('click', () => audioModal.classList.add('hidden'));
mixerEngine.addEventListener('input', () => {
  audio.unlock();
  const val = Number(mixerEngine.value) / 100;
  audio.setChannelVolume('engine', val);
  mixerEnginePct.textContent = `${mixerEngine.value}%`;
});
mixerSfx.addEventListener('input', () => {
  audio.unlock();
  const val = Number(mixerSfx.value) / 100;
  audio.setChannelVolume('sfx', val);
  mixerSfxPct.textContent = `${mixerSfx.value}%`;
});
mixerWeather.addEventListener('input', () => {
  audio.unlock();
  const val = Number(mixerWeather.value) / 100;
  audio.setChannelVolume('weather', val);
  mixerWeatherPct.textContent = `${mixerWeather.value}%`;
});
mixerCrickets.addEventListener('change', () => {
  audio.unlock();
  audio.setCricketsEnabled(mixerCrickets.checked);
});
mixerMuteAllBtn.addEventListener('click', () => {
  audio.unlock();
  audio.toggleMute();
  syncAudioUi();
});

controls.onFirstInteract = () => {
  audio.unlock();
  // Smart auto-fullscreen on touch devices when starting to drive
  if (!autoFullscreenTried && 'ontouchstart' in window && window.innerWidth <= 1024 && !document.fullscreenElement) {
    autoFullscreenTried = true;
    try {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } catch {
      // ignore
    }
  }
};
controls.onBrakeDown = () => {
  player.onBrakeImmediate();
};
controls.onHornStart = () => {
  traffic.onPlayerHorn(player.pos);
  mp.broadcastHorn();
};
controls.onHornChange = (active: boolean) => {
  audio.setHorn(active);
};

const doRepair = () => {
  audio.unlock();
  if (player.isInRepairZone) {
    if (!player.repairVehicle(player.nearestRepairName)) {
      showCornerToast('✅ سيارتك سليمة 100%');
    }
  } else if (player.damagePct > 50) {
    player.repairVehicle();
  } else if (player.damagePct > 0 || player.fuelPct < 98) {
    showCornerToast(`⛽ أقرب ورشة: ${player.nearestRepairDistM} م`);
  }
};
const doCycleCamera = () => {
  audio.unlock();
  btnCamera.textContent = player.cycleCamera();
};
const doReset = () => {
  audio.unlock();
  player.resetToRoad();
};
const doToggleMute = () => {
  audio.unlock();
  audio.toggleMute();
  syncAudioUi();
};
const doCycleWeather = () => {
  audio.unlock();
  btnWeather.textContent = weather.cycle(world, player);
  player.setRainMode(weather.current === 'rain');
  audio.setWeather(weather.current);
  scene.environmentIntensity =
    weather.current === 'night' ? 0.22 : weather.current === 'rain' ? 0.58 : weather.current === 'morning' ? 0.65 : 0.54;
  renderer.toneMappingExposure = weather.current === 'night' ? 1.15 : weather.current === 'rain' ? 1.12 : 1.14;
  cockpit.setLightingMode(weather.current === 'night', weather.current === 'sunset');
  syncBeamButton();
};
const doToggleBeam = () => {
  audio.unlock();
  const isHigh = player.toggleHighBeam();
  syncBeamButton();
  showCornerToast(isHigh ? '🔦 نور عالي (LED 115م)' : '💡 نور واطي (65م)');
};

controls.onCameraShortcut = doCycleCamera;
controls.onResetShortcut = doReset;
controls.onMuteShortcut = doToggleMute;
controls.onWeatherShortcut = doCycleWeather;
controls.onRepairShortcut = doRepair;
controls.onBeamShortcut = doToggleBeam;

btnWeather.addEventListener('click', doCycleWeather);
btnBeam.addEventListener('click', doToggleBeam);
btnCamera.addEventListener('click', doCycleCamera);
btnReset.addEventListener('click', doReset);
btnRepair.addEventListener('click', doRepair);
btnMute.addEventListener('click', doToggleMute);

// Multiplayer Modal Wiring
const mpModal = document.getElementById('mp-modal')!;
const mpStatus = document.getElementById('mp-status')!;
const mpCodeInput = document.getElementById('mp-code-input') as HTMLInputElement;
const mpRelayInput = document.getElementById('mp-relay-input') as HTMLInputElement;

mp.onStatus = (msg) => {
  mpStatus.textContent = msg;
};
mp.onRemoteHorn = () => {
  audio.setHorn(true);
  setTimeout(() => audio.setHorn(false), 320);
};

btnMp.addEventListener('click', () => {
  audio.unlock();
  mpModal.classList.remove('hidden');
});
document.getElementById('mp-close')!.addEventListener('click', () => mpModal.classList.add('hidden'));
document.getElementById('mp-create')!.addEventListener('click', () => {
  const code = mp.createRoom(mpRelayInput.value.trim());
  mpCodeInput.value = code;
});
document.getElementById('mp-join')!.addEventListener('click', () => {
  mp.joinRoom(mpCodeInput.value.trim(), mpRelayInput.value.trim());
});
document.getElementById('mp-demo')!.addEventListener('click', () => {
  mp.spawnDemoFriend(player);
  mpModal.classList.add('hidden');
});
document.getElementById('mp-disconnect')!.addEventListener('click', () => mp.disconnect());

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  showroom.setAspect(w / h);
  cockpit.setAspect(w / h);
  renderer.setSize(w, h, false);
});

// Live Heading-Up Minimap
function drawMinimap(): void {
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const scale = 0.24;

  mmCtx.clearRect(0, 0, w, h);
  mmCtx.fillStyle = '#0f141c';
  mmCtx.fillRect(0, 0, w, h);

  const sinY = Math.sin(player.yaw);
  const cosY = Math.cos(player.yaw);
  const toMap = (wx: number, wz: number): [number, number] => {
    const dx = wx - player.pos.x;
    const dz = wz - player.pos.z;
    const rx = dx * cosY - dz * sinY;
    const fz = -dx * sinY - dz * cosY;
    return [cx + rx * scale, cy - fz * scale];
  };

  const startI = Math.max(0, Math.floor(player.roadIndex) - 70);
  const endI = Math.min(corridor.points.length - 1, Math.floor(player.roadIndex) + 90);
  mmCtx.beginPath();
  for (let i = startI; i <= endI; i++) {
    const p = corridor.points[i];
    const [mx, my] = toMap(p.x, p.z);
    if (i === startI) mmCtx.moveTo(mx, my);
    else mmCtx.lineTo(mx, my);
  }
  mmCtx.strokeStyle = '#9aa6b5';
  mmCtx.lineWidth = 6;
  mmCtx.lineCap = 'round';
  mmCtx.lineJoin = 'round';
  mmCtx.stroke();

  for (const fs of corridor.fuelStations) {
    const [fx, fy] = toMap(fs.x, fs.z);
    mmCtx.fillStyle = '#38d97c';
    mmCtx.beginPath();
    mmCtx.arc(fx, fy, 4.5, 0, Math.PI * 2);
    mmCtx.fill();
  }

  const [mjx, mjy] = toMap(corridor.alMajd.x, corridor.alMajd.z);
  mmCtx.strokeStyle = '#f5c242';
  mmCtx.lineWidth = 2;
  mmCtx.beginPath();
  mmCtx.arc(mjx, mjy, 5, 0, Math.PI * 2);
  mmCtx.stroke();

  mmCtx.fillStyle = '#f5c242';
  mmCtx.beginPath();
  mmCtx.moveTo(cx, cy - 8);
  mmCtx.lineTo(cx + 5.5, cy + 6);
  mmCtx.lineTo(cx - 5.5, cy + 6);
  mmCtx.closePath();
  mmCtx.fill();
}

// =========================================================================
// 34-VEHICLE SHOWCASE LINEUP & AUTOMATED BOUNDING-BOX / UNIQUENESS AUDIT (v5-v9)
// =========================================================================
type LineupMode = 'cat1' | 'cat2' | 'cat3' | 'cat4' | 'rear' | 'front6' | 'real_v9';

let lineupActive = false;
let lineupDirty = false;
let lineupGroup: THREE.Group | null = null;
let lineupVehiclesSlot: THREE.Group | null = null;
let allBuiltAuditVehicles: BuiltVehicle[] = [];
const hudEl = document.getElementById('hud')!;

function ensureLineupStudio(): void {
  if (lineupGroup) return;
  lineupGroup = new THREE.Group();
  lineupGroup.name = 'VehiclesLineupShowcaseV5';
  lineupGroup.position.set(0, 520, 0);

  // Clean sunlit asphalt-slate showroom deck
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 56),
    new THREE.MeshStandardMaterial({ color: 0x505760, roughness: 0.78, metalness: 0.08 })
  );
  floor.rotation.x = -Math.PI / 2;
  lineupGroup.add(floor);

  const lineMat = new THREE.MeshBasicMaterial({ color: 0xd8dde4 });
  for (const lz of [-3.8, 3.8]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(46, 0.10), lineMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(0, 0.012, lz);
    lineupGroup.add(strip);
  }

  // Dedicated bright studio fill light inside showcase so clearcoat reflections & details pop!
  const studioKey = new THREE.DirectionalLight(0xfff6e8, 1.35);
  studioKey.position.set(12, 22, 18);
  lineupGroup.add(studioKey);

  const studioRim = new THREE.DirectionalLight(0xc8e0ff, 0.75);
  studioRim.position.set(-14, 14, -12);
  lineupGroup.add(studioRim);

  lineupVehiclesSlot = new THREE.Group();
  lineupVehiclesSlot.name = 'LineupVehiclesSlot';
  lineupGroup.add(lineupVehiclesSlot);

  lineupGroup.visible = false;
  scene.add(lineupGroup);
}

function populateLineupMode(mode: LineupMode): void {
  ensureLineupStudio();
  lineupVehiclesSlot!.clear();

  let kinds: VehicleKind[] = [];
  let isRear = false;
  let cols = 4;
  let xStep = 4.6;
  let zStep = 7.2;
  let camPos: [number, number, number] = [0, 526.4, 21.5];
  let camLook: [number, number, number] = [0, 521.1, 0.2];
  let fov = 40;

  if (mode === 'real_v9') {
    kinds = FLAGSHIP_REAL_VEHICLES; // 10 Real Community CC0 Sculpted 3D GLBs (2 rows of 5)!
    cols = 5;
    xStep = 5.1;
    zStep = 8.4;
    camPos = [0, 527.4, 24.8];
    camLook = [0, 521.0, 0.3];
    fov = 42;
  } else if (mode === 'cat1') {
    kinds = getCatalogByCategory(1).map((v) => v.id); // 12 Pickups/SUVs (2 rows of 6)
    cols = 6;
    xStep = 4.15;
    zStep = 7.2;
    camPos = [0, 527.8, 25.5];
    camLook = [0, 521.0, 0.4];
    fov = 40;
  } else if (mode === 'cat2') {
    kinds = getCatalogByCategory(2).map((v) => v.id); // 8 Buses/Dababs (2 rows of 4)
    cols = 4;
    xStep = 4.95;
    zStep = 7.8;
    camPos = [0, 526.8, 22.4];
    camLook = [0, 521.2, 0.4];
    fov = 40;
  } else if (mode === 'cat3') {
    kinds = getCatalogByCategory(3).map((v) => v.id); // 8 Sedans/Taxis (2 rows of 4)
    cols = 4;
    xStep = 4.45;
    zStep = 6.8;
    camPos = [0, 525.8, 19.8];
    camLook = [0, 520.9, 0.3];
    fov = 40;
  } else if (mode === 'cat4') {
    kinds = getCatalogByCategory(4).map((v) => v.id); // 6 Trucks/Tankers/Ambulance/Police (2 rows of 3)
    cols = 3;
    xStep = 6.8;
    zStep = 9.6;
    camPos = [0, 528.4, 25.8];
    camLook = [0, 521.3, 0.5];
    fov = 42;
  } else if (mode === 'rear') {
    kinds = ['santafe_new', 'hilux_new', 'lc_80_old', 'dump_truck', 'camry_old', 'accent_old'];
    isRear = true;
    cols = 3;
    xStep = 6.4;
    zStep = 9.4;
    camPos = [0, 527.2, 23.6];
    camLook = [0, 521.2, 0.5];
    fov = 41;
  } else {
    kinds = ['santafe_new', 'hilux_new', 'shas_double', 'lc_80_old', 'camry_old', 'corolla_new'];
    cols = 3;
    xStep = 5.6;
    zStep = 8.4;
    camPos = [0, 526.4, 21.8];
    camLook = [0, 521.1, 0.4];
    fov = 40;
  }

  const rows = Math.ceil(kinds.length / cols);
  kinds.forEach((kind, idx) => {
    const row = Math.floor(idx / cols);
    const col = idx % cols;
    const rowCount = row === rows - 1 ? kinds.length - row * cols : cols;
    const x = (col - (rowCount - 1) * 0.5) * xStep;
    const z = (row - (rows - 1) * 0.5) * zStep;

    const v = createVehicleInstance(kind, null, false, false);
    v.root.position.set(x, 0, z);
    // Front 3/4 angle faces camera (+Z) at 0.80*PI; Rear 3/4 angle shows rear (+Z) toward camera at -0.18*PI!
    v.root.rotation.set(0, isRear ? -Math.PI * 0.20 : Math.PI * 0.80, 0);
    // Slightly turn front wheels for dynamic showroom polish!
    v.setWheelTransform(0, isRear ? 0.16 : -0.22);
    if (isRear) {
      // Illuminate split brake lights slightly so red/amber/white segments pop clearly in rear showcase!
      v.brakeLightMat.emissiveIntensity = 1.6;
    }
    lineupVehiclesSlot!.add(v.root);
  });

  camera.fov = fov;
  camera.updateProjectionMatrix();
  camera.position.set(camPos[0], camPos[1], camPos[2]);
  camera.lookAt(camLook[0], camLook[1], camLook[2]);
}

function buildAll34ForAudit(): BuiltVehicle[] {
  if (allBuiltAuditVehicles.length === SKETCHFAB_VEHICLES.length) return allBuiltAuditVehicles;
  allBuiltAuditVehicles = SKETCHFAB_VEHICLES.map((kind) => createVehicleInstance(kind, null, false, false));
  return allBuiltAuditVehicles;
}

declare global {
  interface Window {
    __QIMMA__?: {
      getTelemetry: () => Record<string, unknown>;
      setWeather: (id: WeatherId) => void;
      setQuality: (preset: QualityPreset) => void;
      setTrafficDensity: (mode: TrafficDensity) => void;
      setHighBeam: (high: boolean) => void;
      setCamera: (mode: CameraMode) => void;
      setPlayerVehicle: (kind: VehicleKind) => void;
      toggleSpecial: () => boolean;
      teleportCheckpoint: (idx: number) => void;
      getCheckpoints: () => Corridor['checkpoints'];
      teleportToRepairStation: () => void;
      setSpeedKmh: (kmh: number) => void;
      stepPhysics: (frames: number, input?: { throttle?: number; brake?: number; steer?: number; handbrake?: boolean }) => void;
      triggerTestImpact: (impactKmh: number) => void;
      repairNow: () => boolean;
      spawnDemoFriend: () => void;
      placeTrafficAhead: (meters?: number) => void;
      placeBotBehindPlayer: (meters?: number) => void;
      stageLiveTrafficShowcase: () => void;
      showVehiclesLineup: (mode?: LineupMode) => void;
      showRealModelsShowcase: () => Promise<number>;
      hideVehiclesLineup: () => void;
      auditAllVehicles: () => VehicleAuditResult[];
      auditCatalogUniqueness: () => {
        totalVehicles: number;
        uniquePhysicsProfiles: number;
        uniqueAudioSignatures: number;
        distinctEngineBanksInCatalog: number;
        passed: boolean;
      };
      getCatalogSpecs: () => Array<{
        id: VehicleKind;
        nameAr: string;
        engineBank: string;
        engineLabelAr: string;
        maxSpeedKmh: number;
        accelRating: number;
        stabilityRating: number;
        brakeRating: number;
        torqueRating: number;
        driftRating: number;
      }>;
      getGarageCatalogList: () => Array<{ id: VehicleKind; nameAr: string; glbFile: string; group: GarageFilterGroup }>;
      testWheelSteering: () => { leftYaw: number; rightYaw: number; passed: boolean };
      getAudioAudit: () => ReturnType<RealAudioEngine['getAudioAudit']>;
      unlockAudio: () => void;
      openShowroom: (kind?: VehicleKind) => void;
      selectShowroomVehicle: (kind: VehicleKind) => void;
      closeShowroom: (apply?: boolean) => void;
      toggleShowroomCustomPanel: (open: boolean) => void;
      toggleShowroomStatsPanel: (open: boolean) => void;
      measureShowroomCar: () => ShowroomScreenMetrics | null;
      setShowroomCustomization: (patch: Partial<VehicleCustomConfig>) => VehicleCustomConfig;
      setShowroomOrbit: (yaw: number, pitch: number, dist?: number) => void;
      preloadSketchfabVehicles: () => Promise<number>;
      stageTwoSketchfabOnRoad: () => Promise<boolean>;
      getShowroomState: () => { active: boolean; kind: VehicleKind; config: VehicleCustomConfig };
      setRenderPaused: (paused: boolean) => void;
    };
  }
}

let fpsEstimate = 60;
let hudAccum = 0;
let renderPaused = false;

window.__QIMMA__ = {
  getTelemetry: () => {
    const st = world.getStreamingStats();
    const pool = traffic.getActivePoolSummary();
    const fx = effects.getStats();
    const susp = player.getSuspensionState();
    const v = player.vehicle;
    return {
      speedKmh: Number(player.getSpeedKmh().toFixed(2)),
      signedSpeedKmh: Number((player.speed * 3.6).toFixed(2)),
      gear: player.getGearLabel(),
      yaw: Number(player.yaw.toFixed(4)),
      velYaw: Number(player.velYaw.toFixed(4)),
      steerAngle: Number(player.steerAngle.toFixed(4)),
      driftAngleDeg: Number(player.driftAngleDeg.toFixed(2)),
      maxDriftAngleDeg: Number(player.maxDriftAngleDeg.toFixed(2)),
      rearGripState: player.getRearGripState(),
      isDrifting: player.isDrifting,
      tireSlipIntensity: Number(player.tireSlipIntensity.toFixed(3)),
      bodyPitch: susp.bodyPitch,
      bodyRoll: susp.bodyRoll,
      specialActive: player.specialActive,
      specialAbility: v.spec.specialAbility,
      highBeam: player.highBeam,
      hasSpotLightCookieMap: Boolean(v.spotLight?.map && v.spotLightL?.map),
      headlightColorHex: v.headlightColorHex ? '#' + v.headlightColorHex.toString(16).padStart(6, '0') : '#eaf4ff',
      nightHeadlightsRoadLit: Boolean(
        v.spotLight?.map &&
          (v.spotLight?.intensity ?? 0) >= 35 &&
          v.volumetricGroup?.visible
      ),
      spotLightIntensity: v.spotLight?.intensity ?? 0,
      spotLightDistance: v.spotLight?.distance ?? 0,
      volumetricOpacity: v.volumetricMat?.opacity ?? 0,
      toneMapping: renderer.toneMapping === THREE.AgXToneMapping ? 'AgX' : 'ACES',
      toneMappingExposure: Number(renderer.toneMappingExposure.toFixed(2)),
      damagePct: Number(player.damagePct.toFixed(1)),
      fuelPct: Number(player.fuelPct.toFixed(1)),
      isInRepairZone: player.isInRepairZone,
      repairCount: player.repairCount,
      effectsStats: fx,
      x: Number(player.pos.x.toFixed(2)),
      y: Number(player.pos.y.toFixed(2)),
      z: Number(player.pos.z.toFixed(2)),
      lateralM: Number(player.lastProjection.lateral.toFixed(2)),
      roadHalfWidthM: Number((player.lastProjection.sample.width * 0.5).toFixed(2)),
      roadIndex: Number(player.roadIndex.toFixed(2)),
      roadS: Math.round(player.lastProjection.sample.s),
      weather: weather.current,
      camera: player.cameraMode,
      cockpitActive: player.cameraMode === 'cockpit',
      showroomActive: showroom.active,
      playerVehicle: v.kind,
      playerVehicleNameAr: v.spec.nameAr,
      playerEngineBank: v.spec.engineBank,
      playerEngineLabelAr: v.spec.engineLabelAr,
      playerPhysics: v.spec.physics,
      playerAudioSignature: v.spec.audioSignature,
      fleetCount: UNIQUE_GARAGE_CATALOG.length,
      uniqueCatalogCount: UNIQUE_GARAGE_CATALOG.length,
      hasEnvironmentReflections: Boolean(scene.environment),
      trafficDensity: pool.density,
      trafficPoolActive: pool.activeCount,
      trafficPoolVisible: pool.visibleCount,
      trafficUniqueKinds: pool.uniqueKinds.length,
      trafficCollisionCount: traffic.trafficCollisionCount,
      trafficReactionCount: pool.trafficReactionCount,
      trafficAngryHornCount: pool.trafficAngryHornCount,
      trafficLookaheadBrakeCount: pool.trafficLookaheadBrakeCount,
      botOverlapCount: pool.botOverlapCount,
      botRearEndPlayerCount: pool.botRearEndPlayerCount,
      botWrongLaneCount: pool.botWrongLaneCount,
      botEmergencyStopCount: pool.botEmergencyStopCount,
      maxTrafficYawErrorDeg: pool.maxAgentYawErrorDeg,
      trafficSpawnSignature: pool.spawnSignature,
      weddingStartIdx: pool.weddingStartIdx,
      breakdownIndices: pool.breakdownIndices,
      muted: audio.muted,
      distinctEngineAudioBanks: audio.getLoadedEngineBankCount(),
      brakeIntensity: Number(player.brakeIntensity.toFixed(2)),
      stuck: player.stuck,
      wallSlideCount: player.wallSlideCount,
      visibleSolidCollisionCount: player.visibleSolidCollisionCount,
      isOffroad: player.isOffroad,
      offroadDepthM: Number(player.offroadDepthM.toFixed(2)),
      maxOffroadDepthM: Number(player.maxOffroadDepthM.toFixed(2)),
      maxAsphaltBounceCm: Number(player.maxAsphaltBounceCm.toFixed(3)),
      groundPenetration: Number(player.maxGroundPenetrationM.toFixed(4)),
      qualityPreset: currentQuality,
      rendererContext: contextLabel,
      dpr: Number(renderer.getPixelRatio().toFixed(2)),
      playerGlbLoaded: v.glbLoaded,
      playerIsRealGlb: Boolean(v.isRealGlb),
      playerRealGlbFile: v.realGlbFile ?? null,
      maxTerrainFloatErrorM: Number(player.maxTerrainFloatErrorM.toFixed(4)),
      frontDamage: Number(player.frontDamage.toFixed(3)),
      rearDamage: Number(player.rearDamage.toFixed(3)),
      sideDamage: Number(player.sideDamage.toFixed(3)),
      brokenHeadlightSide: player.brokenHeadlightSide,
      lastCrashTier: audio.lastCrashTier,
      totalRouteKm: Number((corridor.totalLengthM / 1000).toFixed(2)),
      totalChunks: st.totalChunks,
      checkpointCount: corridor.checkpoints.length,
      zoneClass: player.lastProjection.sample.zoneClass,
      nearbyStreetlampCount: world.getNearbyLampCount(player.pos.x, player.pos.z, 90),
      loadedVehicleModels: getLoadedVehicleModels(),
      sketchfabVehiclesCount: SKETCHFAB_VEHICLES.length,
      audioTracksLoaded: audio.getLoadedTracks(),
      activeChunks: st.activeChunks,
      disposedChunks: st.disposedCount,
      totalChunksFetched: st.totalFetched,
      treesLoaded: st.treesLoaded,
      palmTreeCount: st.palmTreeCount,
      floatingBuildingCount: st.floatingBuildingCount,
      fps: Math.round(fpsEstimate),
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
    };
  },
  setWeather: (id: WeatherId) => setWeatherState(id),
  setQuality: (preset: QualityPreset) => applyQualityPreset(preset),
  setTrafficDensity: (mode: TrafficDensity) => applyTrafficDensity(mode),
  setHighBeam: (high: boolean) => {
    player.setHighBeam(high);
    syncBeamButton();
  },
  setCamera: (mode: CameraMode) => {
    while (player.cameraMode !== mode) {
      btnCamera.textContent = player.cycleCamera();
    }
  },
  setPlayerVehicle: (kind: VehicleKind) => selectPlayerVehicle(kind),
  toggleSpecial: () => player.toggleSpecial(),
  teleportCheckpoint: (idx: number) => teleportToCheckpoint(idx),
  getCheckpoints: () => corridor.checkpoints,
  teleportToRepairStation: () => {
    const fs = corridor.fuelStations[0];
    if (fs) {
      player.resetToIndex(fs.roadIndex);
      player.pos.set(fs.x, fs.y + 0.05, fs.z);
      player.syncPostCollision();
      world.updateStreaming(player.pos, fs.roadS, camera, 0.25, weather.lampLightEnergy);
    }
  },
  setSpeedKmh: (kmh: number) => {
    player.speed = kmh / 3.6;
  },
  stepPhysics: (frames: number, input?: { throttle?: number; brake?: number; steer?: number; handbrake?: boolean }) => {
    const ctrl = {
      throttle: input?.throttle ?? 0,
      brake: input?.brake ?? 0,
      steer: input?.steer ?? 0,
      handbrake: Boolean(input?.handbrake),
      horn: false,
    };
    const dt = 1 / 30;
    const count = Math.max(1, Math.min(300, Math.round(frames)));
    for (let i = 0; i < count; i++) {
      player.update(dt, ctrl);
      player.updateCamera(camera, dt);
      traffic.update(dt, player);
    }
    weather.update(player.pos, dt);
    world.updateStreaming(player.pos, player.lastProjection.sample.s, camera, 0.25, weather.lampLightEnergy);
    speedValEl.textContent = String(Math.round(player.getSpeedKmh()));
    gearBadgeEl.textContent = player.getGearLabel();
    rpmFillEl.style.width = `${Math.round(player.getRpmNorm() * 100)}%`;
    zoneNameEl.textContent = corridor.getZoneLabelAr(player.lastProjection.sample.zone);
    metaElevEl.textContent = `${Math.round(corridor.originElevM + player.pos.y)} م`;
    drawMinimap();
    renderer.render(scene, camera);
    if (player.cameraMode === 'cockpit') {
      cockpit.update(dt, {
        speedKmh: player.getSpeedKmh(),
        rpmNorm: player.getRpmNorm(),
        gear: player.getGearLabel(),
        fuelPct: player.fuelPct,
        damagePct: player.damagePct,
        steerAngle: player.steerAngle,
        headlightsOn: weather.current === 'night' || weather.current === 'rain' || weather.current === 'sunset',
        highBeam: player.highBeam,
        isDrifting: player.isDrifting,
        specialActive: player.specialActive,
        vehicleNameAr: player.vehicle.spec.nameAr,
      });
      cockpit.render(renderer);
    }
  },
  triggerTestImpact: (impactKmh: number) => {
    const fx = -Math.sin(player.yaw);
    const fz = -Math.cos(player.yaw);
    const hitPos = new THREE.Vector3(player.pos.x + fx * 2.2 + 0.35, player.pos.y + 0.7, player.pos.z + fz * 2.2);
    const dmgDelta = impactKmh > 85 ? 28 : impactKmh >= 35 ? 14 : 4;
    player.registerCollisionImpact(impactKmh, hitPos, dmgDelta);
  },
  repairNow: () => player.repairVehicle(),
  spawnDemoFriend: () => mp.spawnDemoFriend(player),
  placeTrafficAhead: (meters = 14) => traffic.placeTrafficAhead(player, meters),
  placeBotBehindPlayer: (meters = 22) => traffic.placeBotBehindPlayer(player, meters),
  stageLiveTrafficShowcase: () => traffic.stageLiveTrafficShowcase(player),
  showVehiclesLineup: (mode: LineupMode = 'cat1') => {
    populateLineupMode(mode);
    lineupActive = true;
    lineupDirty = true;
    world.root.visible = false;
    traffic.root.visible = false;
    player.vehicle.root.visible = false;
    effects.root.visible = false;
    mp.root.visible = false;
    if (lineupGroup) lineupGroup.visible = true;
    hudEl.classList.add('hidden');
    setWeatherState('morning');
    scene.environmentIntensity = 0.72;
  },
  showRealModelsShowcase: async () => {
    await preloadAllRealVehicles();
    populateLineupMode('real_v9');
    lineupActive = true;
    lineupDirty = true;
    world.root.visible = false;
    traffic.root.visible = false;
    player.vehicle.root.visible = false;
    effects.root.visible = false;
    mp.root.visible = false;
    if (lineupGroup) lineupGroup.visible = true;
    hudEl.classList.add('hidden');
    setWeatherState('morning');
    scene.environmentIntensity = 0.78;
    // Wait a tick for mounted promises to attach fitted real GLB meshes!
    await new Promise((r) => setTimeout(r, 250));
    lineupDirty = true;
    renderer.render(scene, camera);
    return FLAGSHIP_REAL_VEHICLES.length;
  },
  hideVehiclesLineup: () => {
    lineupActive = false;
    lineupDirty = false;
    if (lineupGroup) lineupGroup.visible = false;
    world.root.visible = true;
    traffic.root.visible = true;
    player.vehicle.root.visible = true;
    effects.root.visible = true;
    mp.root.visible = true;
    hudEl.classList.remove('hidden');
    camera.fov = 62;
    camera.updateProjectionMatrix();
  },
  auditAllVehicles: () => {
    const all34 = buildAll34ForAudit();
    return all34.map((v) => {
      v.root.updateMatrixWorld(true);
      return auditVehicle(v);
    });
  },
  auditCatalogUniqueness: () => {
    const physSet = new Set<string>();
    const audioSet = new Set<string>();
    const bankSet = new Set<string>();
    for (const c of VEHICLE_CATALOG) {
      const p = c.physics;
      physSet.add(
        `${p.maxSpeedKmh}|${p.accelForce}|${p.hillClimbTorque}|${p.brakeForce}|${p.maxSteerAngle}|${p.driftFactor}|${p.massKg}|${p.suspensionRoll}`
      );
      const a = c.audioSignature;
      audioSet.add(`${c.engineBank}|${a.basePitch}|${a.exhaustBassDb}|${a.midPresenceDb}|${a.turboWhine}|${a.idleRumble}`);
      bankSet.add(c.engineBank);
    }
    return {
      totalVehicles: VEHICLE_CATALOG.length,
      uniquePhysicsProfiles: physSet.size,
      uniqueAudioSignatures: audioSet.size,
      distinctEngineBanksInCatalog: bankSet.size,
      passed: physSet.size === 34 && audioSet.size === 34 && bankSet.size >= 10,
    };
  },
  getCatalogSpecs: () =>
    VEHICLE_CATALOG.map((c) => ({
      id: c.id,
      nameAr: c.nameAr,
      engineBank: c.engineBank,
      engineLabelAr: c.engineLabelAr,
      maxSpeedKmh: c.physics.maxSpeedKmh,
      accelRating: c.physics.accelRating,
      stabilityRating: c.physics.stabilityRating,
      brakeRating: c.physics.brakeRating,
      torqueRating: c.physics.torqueRating,
      driftRating: c.physics.driftRating,
    })),
  getGarageCatalogList: () =>
    UNIQUE_GARAGE_CATALOG.map((c) => {
      const p = getRealGlbFileForKind(c.id) || '';
      const glbFile = p.includes('/') ? p.split('/').pop() || p : p;
      return {
        id: c.id,
        nameAr: c.nameAr,
        glbFile,
        group: getGarageFilterGroup(c.id),
      };
    }),
  testWheelSteering: () => {
    const v = player.vehicle;
    v.setWheelTransform(1.2, 0.36);
    const leftYaw = v.frontPivots[0]?.rotation.y ?? 0;
    v.setWheelTransform(2.4, -0.36);
    const rightYaw = v.frontPivots[0]?.rotation.y ?? 0;
    v.setWheelTransform(player.wheelSpin, 0);
    return {
      leftYaw: Number(leftYaw.toFixed(3)),
      rightYaw: Number(rightYaw.toFixed(3)),
      passed: leftYaw > 0.25 && rightYaw < -0.25 && v.frontPivots.length >= 2,
    };
  },
  getAudioAudit: () => audio.getAudioAudit(),
  unlockAudio: () => audio.unlock(),
  openShowroom: (kind?: VehicleKind) => {
    openShowroomGarage(kind ?? player.vehicle.kind);
    showroom.updateAndRender(0.016, renderer);
  },
  selectShowroomVehicle: (kind: VehicleKind) => {
    const cfg = showroom.selectVehicle(kind);
    syncShowroomCustomizationUI(showroom.getKind(), cfg);
    renderShowroomStrip();
    showroom.updateAndRender(0.016, renderer);
  },
  closeShowroom: (apply = false) => closeShowroomGarage(apply),
  toggleShowroomCustomPanel: (open: boolean) => setShowroomCustomPanelOpen(open),
  toggleShowroomStatsPanel: (open: boolean) => setShowroomStatsPanelOpen(open),
  measureShowroomCar: () => {
    showroom.autoFrameCurrentVehicle();
    showroom.updateAndRender(0.016, renderer);
    return showroom.measureScreenBounds(window.innerWidth, window.innerHeight);
  },
  setShowroomCustomization: (patch: Partial<VehicleCustomConfig>) => {
    const cfg = showroom.updateConfig(patch);
    syncShowroomCustomizationUI(showroom.getKind(), cfg);
    showroom.updateAndRender(0.016, renderer);
    return cfg;
  },
  setShowroomOrbit: (yaw: number, pitch: number, dist?: number) => {
    showroom.setOrbitAngles(yaw, pitch, dist);
    showroom.updateAndRender(0.016, renderer);
  },
  preloadSketchfabVehicles: async () => {
    await preloadSketchfabVehicles();
    return SKETCHFAB_VEHICLES.length;
  },
  stageTwoSketchfabOnRoad: async () => {
    await preloadSketchfabVehicles();
    selectPlayerVehicle('santafe_new'); // 2021 Toyota Fortuner (Sketchfab GLB)
    await new Promise((r) => setTimeout(r, 300));
    player.resetToIndex(42); // Wide dead-straight sunlit Yemeni boulevard in Ibb
    player.speed = 0;
    // Place a second crisp Sketchfab car (2020 Toyota Corolla) right ahead in the left lane!
    const oldDemo = scene.getObjectByName('ShowcaseSecondSketchfabCar');
    if (oldDemo) scene.remove(oldDemo);
    const buddy = createVehicleInstance('corolla_new', null, false, true);
    buddy.root.name = 'ShowcaseSecondSketchfabCar';
    const aheadIdx = Math.min(corridor.points.length - 4, Math.floor(player.roadIndex) + 1);
    const pAhead = corridor.points[aheadIdx];
    const tAhead = corridor.tangents[aheadIdx];
    const rAhead = corridor.rights[aheadIdx];
    const roadYaw = Math.atan2(-tAhead.x, -tAhead.z);
    const lat = -2.3;
    buddy.root.position.set(pAhead.x + rAhead.x * lat, pAhead.y + 0.015, pAhead.z + rAhead.z * lat);
    buddy.root.rotation.set(0, roadYaw, 0);
    scene.add(buddy.root);
    await new Promise((r) => setTimeout(r, 350));
    weather.update(player.pos, 0.05);
    player.updateCamera(camera, 0.05);
    world.updateStreaming(player.pos, player.lastProjection.sample.s, camera, 0.25, weather.lampLightEnergy);
    renderer.render(scene, camera);
    return true;
  },
  getShowroomState: () => ({
    active: showroom.active,
    kind: showroom.getKind(),
    config: showroom.getConfig(),
  }),
  setRenderPaused: (paused: boolean) => {
    renderPaused = paused;
  },
};

// Main Smooth Animation Loop
let lastTime = performance.now();
let lastLineupRender = 0;
let prevHandbrakeHeld = false;
function animate(now: number): void {
  requestAnimationFrame(animate);
  if (renderPaused) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  fpsEstimate = fpsEstimate * 0.92 + (1 / dt) * 0.08;

  if (showroom.active) {
    showroom.updateAndRender(dt, renderer);
    return;
  }

  if (lineupActive) {
    if (lineupDirty || now - lastLineupRender > 350) {
      lineupDirty = false;
      lastLineupRender = now;
      weather.update(new THREE.Vector3(0, 520, 0), dt);
      renderer.render(scene, camera);
    }
    return;
  }

  const input = controls.getState();
  player.update(dt, input);
  player.updateCamera(camera, dt);
  effects.update(dt, camera);
  weather.update(player.pos, dt);
  world.updateStreaming(player.pos, player.lastProjection.sample.s, camera, dt, weather.lampLightEnergy);
  traffic.update(dt, player);
  if (weather.current === 'rain') {
    traffic.emitTrafficRainSpray(dt, player, effects);
  }
  mp.update(dt, player);

  const speedKmh = player.getSpeedKmh();
  audio.updateEngine(player.getRpmNorm(), input.throttle, speedKmh, player.getGearLabel());
  audio.updateTireSlip(player.tireSlipIntensity, speedKmh);
  audio.updateRoadGravel(player.isOffroad, speedKmh);
  if (input.handbrake && !prevHandbrakeHeld) {
    audio.playHandbrake();
  }
  prevHandbrakeHeld = input.handbrake;
  audio.setHorn(input.horn);

  hudAccum += dt;
  if (hudAccum >= 0.08) {
    hudAccum = 0;
    const sample = player.lastProjection.sample;
    audio.updateZoneAmbience(sample.zone);
    zoneNameEl.textContent = corridor.getZoneLabelAr(sample.zone);
    metaElevEl.textContent = `${Math.round(corridor.originElevM + player.pos.y)} م`;
    metaFuelEl.textContent = `وقود ${Math.round(player.fuelPct)}%`;
    const dmgInt = Math.round(player.damagePct);
    metaDamageEl.textContent = dmgInt > 60 ? `🔥 ضرر ${dmgInt}%` : `ضرر ${dmgInt}%`;
    metaDamageEl.classList.toggle('meta-damage-warn', dmgInt > 60);

    const showWorkshopRepair = player.isInRepairZone && (player.damagePct > 0.5 || player.fuelPct < 98);
    const showEmergencyRepair = !showWorkshopRepair && player.damagePct > 50;
    if (showWorkshopRepair || showEmergencyRepair) {
      btnRepair.classList.remove('hidden');
      btnRepair.classList.toggle('is-emergency', showEmergencyRepair);
      btnRepair.textContent = showWorkshopRepair ? '🔧 إصلاح' : '🔧 إصلاح طارئ';
    } else {
      btnRepair.classList.add('hidden');
    }

    const turn = corridor.getNextTurnInfo(player.roadIndex);
    navTurnEl.textContent = `${turn.arrow} ${turn.text}`;
    const fuelInfo = corridor.getNearestFuelStation(player.pos);
    navFuelEl.textContent = player.isInRepairZone
      ? `🔧 ${fuelInfo.nameAr}`
      : `⛽ ${fuelInfo.nameAr} (${fuelInfo.distM} م)`;

    speedValEl.textContent = String(Math.round(player.getSpeedKmh()));
    gearBadgeEl.textContent = player.getGearLabel();
    rpmFillEl.style.width = `${Math.round(player.getRpmNorm() * 100)}%`;

    if (player.isDrifting && player.driftAngleDeg >= 10) {
      driftBadgeEl.textContent = `تفحيط ${Math.round(player.driftAngleDeg)}°`;
      driftBadgeEl.classList.remove('hidden');
    } else {
      driftBadgeEl.classList.add('hidden');
    }

    if (toastTimer > 0) {
      toastTimer -= 0.08;
      cornerToastEl.textContent = toastText;
      cornerToastEl.classList.remove('hidden');
    } else {
      cornerToastEl.classList.add('hidden');
    }

    drawMinimap();
  }

  renderer.render(scene, camera);

  // Pass 2: Zero-Glitch Dedicated Cockpit Render Pass (clearDepth + near=0.02..far=3.0)
  if (player.cameraMode === 'cockpit') {
    cockpit.update(dt, {
      speedKmh: player.getSpeedKmh(),
      rpmNorm: player.getRpmNorm(),
      gear: player.getGearLabel(),
      fuelPct: player.fuelPct,
      damagePct: player.damagePct,
      steerAngle: player.steerAngle,
      headlightsOn: weather.current === 'night' || weather.current === 'rain' || weather.current === 'sunset',
      highBeam: player.highBeam,
      isDrifting: player.isDrifting,
      specialActive: player.specialActive,
      vehicleNameAr: player.vehicle.spec.nameAr,
    });
    cockpit.render(renderer);
  }
}

requestAnimationFrame(animate);
