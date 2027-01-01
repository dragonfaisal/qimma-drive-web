import './styles/index.css';
import * as THREE from 'three';
import { Corridor } from './world/corridor';
import { buildYemeniWorld } from './world/worldBuilder';
import { QualityPreset } from './world/textures';
import {
  ALL_VEHICLE_KINDS,
  auditVehicle,
  BuiltVehicle,
  createVehicleInstance,
  getLoadedVehicleModels,
  preloadCoreVehicle,
  preloadTrafficVehicles,
  setVehicleContactShadowTexture,
  VehicleAuditResult,
} from './game/vehicleModels';
import { CameraMode, PlayerController } from './game/playerController';
import { WeatherId, WeatherSystem } from './game/weather';
import { TrafficAndEvents } from './game/trafficAndEvents';
import { RealAudioEngine } from './game/audio';
import { MultiTouchControls } from './game/controls';
import { MultiplayerClient } from './game/multiplayer';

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
    // Explicit WebGL1 context fallback if WebGL2 fails on older mobile GPU drivers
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
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 1100);

// 1. Build Smooth CatmullRomCurve3 Corridor & Progressive Chunk Streamer (Real 1K WebP PBR!)
const corridor = new Corridor();
const world = buildYemeniWorld(corridor, maxAniso);
scene.add(world.root);

// Share soft contact shadow WebP texture with all GLB vehicles!
setVehicleContactShadowTexture(world.materials.contactShadowTex);

// 2. Fast-Start Core: preload Player Shas 4x4 GLB immediately, then traffic GLBs in background!
preloadCoreVehicle().finally(() => {
  preloadTrafficVehicles();
});

const player = new PlayerController(corridor, canvas);
scene.add(player.vehicle.root);

const weather = new WeatherSystem(scene);
const traffic = new TrafficAndEvents(corridor);
scene.add(traffic.root);

// 3. Real CC0 MP3 Audio Engine (ZERO OscillatorNode!)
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
  // ignore storage restrictions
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

  btnQuality.textContent = QUALITY_LABELS_AR[preset];
  for (const b of qualityBtns) {
    b.classList.toggle('is-selected', b.dataset.quality === preset);
  }
}

applyQualityPreset(currentQuality);

btnQuality.addEventListener('click', () => {
  audio.unlock();
  const st = world.getStreamingStats();
  qualityStatsEl.textContent = `القطع النشطة: [${st.activeChunks.join(', ')}] | المفرّغة من الذاكرة: ${st.disposedCount} | DPR: ${renderer.getPixelRatio().toFixed(2)}`;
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

// =========================================================================
// HUD, WEATHER, MULTI-TOUCH & MULTIPLAYER WIRING
// =========================================================================
const btnWeather = document.getElementById('btn-weather') as HTMLButtonElement;
const btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
const btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnMp = document.getElementById('btn-mp') as HTMLButtonElement;

const setWeatherState = (id: WeatherId) => {
  btnWeather.textContent = weather.apply(id, world, player);
  audio.setRain(id === 'rain');
};
setWeatherState('sunset'); // Default: Golden Ibb Sunset (غروب إب الذهبي)!

const zoneNameEl = document.getElementById('zone-name')!;
const metaElevEl = document.getElementById('meta-elev')!;
const metaFuelEl = document.getElementById('meta-fuel')!;
const metaDamageEl = document.getElementById('meta-damage')!;
const navTurnEl = document.getElementById('nav-turn')!;
const navFuelEl = document.getElementById('nav-fuel')!;
const eventBannerEl = document.getElementById('event-banner')!;
const speedValEl = document.getElementById('speed-val')!;
const gearBadgeEl = document.getElementById('gear-badge')!;
const rpmFillEl = document.getElementById('rpm-fill') as HTMLElement;

const minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
const mmCtx = minimapCanvas.getContext('2d')!;

let toastText = '';
let toastTimer = 0;
player.onRefuelToast = (msg) => {
  toastText = msg;
  toastTimer = 4.5;
};

controls.onFirstInteract = () => audio.unlock();
controls.onHornStart = () => {
  traffic.onPlayerHorn(player.pos);
  mp.broadcastHorn();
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
  const muted = audio.toggleMute();
  btnMute.textContent = muted ? '🔇' : '🔊';
};
const doCycleWeather = () => {
  audio.unlock();
  btnWeather.textContent = weather.cycle(world, player);
  audio.setRain(weather.current === 'rain');
};

controls.onCameraShortcut = doCycleCamera;
controls.onResetShortcut = doReset;
controls.onMuteShortcut = doToggleMute;
controls.onWeatherShortcut = doCycleWeather;

btnWeather.addEventListener('click', doCycleWeather);
btnCamera.addEventListener('click', doCycleCamera);
btnReset.addEventListener('click', doReset);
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

// Diagnostic Handle for Real Chromium / Playwright Verification
// =========================================================================
// VEHICLE SHOWCASE LINEUP & AUTOMATED BOUNDING-BOX / MATERIAL AUDIT (v4)
// =========================================================================
let lineupActive = false;
let lineupGroup: THREE.Group | null = null;
let lineupVehicles: BuiltVehicle[] = [];
const hudEl = document.getElementById('hud')!;

function ensureLineupScene(): void {
  if (lineupGroup) return;
  lineupGroup = new THREE.Group();
  lineupGroup.name = 'VehiclesLineupShowcase';
  // High clean flat showcase studio terrace well above world geometry so zero background clutter!
  lineupGroup.position.set(0, 520, 0);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(54, 30),
    new THREE.MeshStandardMaterial({ color: 0x565c64, roughness: 0.82, metalness: 0.04 })
  );
  floor.rotation.x = -Math.PI / 2;
  lineupGroup.add(floor);

  // Subtle white showroom bay lines
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xd8dde4 });
  const frontLine = new THREE.Mesh(new THREE.PlaneGeometry(34, 0.14), lineMat);
  frontLine.rotation.x = -Math.PI / 2;
  frontLine.position.set(0, 0.012, 3.6);
  lineupGroup.add(frontLine);

  const xSlots = [-9.8, -6.0, -2.1, 1.8, 5.6, 9.8];
  ALL_VEHICLE_KINDS.forEach((kind, idx) => {
    const v = createVehicleInstance(kind, null, false);
    v.root.position.set(xSlots[idx], 0, 0);
    // 3/4 flattering showroom angle so front grille, side windows, wheels & body paint are crystal clear!
    v.root.rotation.set(0, Math.PI * 0.84, 0);
    lineupGroup!.add(v.root);
    lineupVehicles.push(v);
  });

  lineupGroup.visible = false;
  scene.add(lineupGroup);
}

declare global {
  interface Window {
    __QIMMA__?: {
      getTelemetry: () => Record<string, unknown>;
      setWeather: (id: WeatherId) => void;
      setQuality: (preset: QualityPreset) => void;
      setCamera: (mode: CameraMode) => void;
      teleportCheckpoint: (idx: number) => void;
      spawnDemoFriend: () => void;
      placeTrafficAhead: (meters?: number) => void;
      showVehiclesLineup: () => void;
      hideVehiclesLineup: () => void;
      auditAllVehicles: () => VehicleAuditResult[];
    };
  }
}

let fpsEstimate = 60;
let hudAccum = 0;

window.__QIMMA__ = {
  getTelemetry: () => {
    const st = world.getStreamingStats();
    return {
      speedKmh: Math.round(player.getSpeedKmh()),
      yaw: Number(player.yaw.toFixed(3)),
      x: Number(player.pos.x.toFixed(2)),
      y: Number(player.pos.y.toFixed(2)),
      z: Number(player.pos.z.toFixed(2)),
      roadIndex: Number(player.roadIndex.toFixed(2)),
      roadS: Math.round(player.lastProjection.sample.s),
      weather: weather.current,
      camera: player.cameraMode,
      muted: audio.muted,
      brakeIntensity: Number(player.brakeIntensity.toFixed(2)),
      stuck: player.stuck,
      wallSlideCount: player.wallSlideCount,
      trafficCollisionCount: traffic.trafficCollisionCount,
      qualityPreset: currentQuality,
      rendererContext: contextLabel,
      dpr: Number(renderer.getPixelRatio().toFixed(2)),
      playerGlbLoaded: player.vehicle.glbLoaded,
      loadedVehicleModels: getLoadedVehicleModels(),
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
  setCamera: (mode: CameraMode) => {
    while (player.cameraMode !== mode) {
      btnCamera.textContent = player.cycleCamera();
    }
  },
  teleportCheckpoint: (idx: number) => {
    const cp = corridor.checkpoints[Math.max(0, Math.min(corridor.checkpoints.length - 1, idx))];
    if (cp) player.resetToIndex(cp.roadIndex);
  },
  spawnDemoFriend: () => mp.spawnDemoFriend(player),
  placeTrafficAhead: (meters = 14) => traffic.placeTrafficAhead(player, meters),
  showVehiclesLineup: () => {
    ensureLineupScene();
    lineupActive = true;
    world.root.visible = false;
    traffic.root.visible = false;
    player.vehicle.root.visible = false;
    mp.root.visible = false;
    if (lineupGroup) lineupGroup.visible = true;
    hudEl.classList.add('hidden');
    setWeatherState('morning');
    camera.fov = 42;
    camera.updateProjectionMatrix();
    camera.position.set(0, 524.2, 21.2);
    camera.lookAt(0, 521.15, 0);
  },
  hideVehiclesLineup: () => {
    lineupActive = false;
    if (lineupGroup) lineupGroup.visible = false;
    world.root.visible = true;
    traffic.root.visible = true;
    player.vehicle.root.visible = true;
    mp.root.visible = true;
    hudEl.classList.remove('hidden');
    camera.fov = 62;
    camera.updateProjectionMatrix();
  },
  auditAllVehicles: () => {
    ensureLineupScene();
    if (lineupGroup) lineupGroup.updateMatrixWorld(true);
    return lineupVehicles.map((v) => auditVehicle(v));
  },
};

// Main Smooth Animation Loop
let lastTime = performance.now();
function animate(now: number): void {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  fpsEstimate = fpsEstimate * 0.92 + (1 / dt) * 0.08;

  if (lineupActive) {
    weather.update(new THREE.Vector3(0, 520, 0), dt);
    renderer.render(scene, camera);
    return;
  }

  const input = controls.getState();
  player.update(dt, input);
  player.updateCamera(camera, dt);
  weather.update(player.pos, dt);
  world.updateStreaming(player.pos, player.lastProjection.sample.s, camera, dt, weather.lampLightEnergy);
  const liveEventBanner = traffic.update(dt, player);
  mp.update(dt, player);

  audio.updateEngine(player.getRpmNorm(), input.throttle, player.getSpeedKmh());
  audio.updateBrake(player.brakeIntensity, player.getSpeedKmh());
  audio.setHorn(input.horn);

  hudAccum += dt;
  if (hudAccum >= 0.08) {
    hudAccum = 0;
    const sample = player.lastProjection.sample;
    zoneNameEl.textContent = corridor.getZoneLabelAr(sample.zone);
    metaElevEl.textContent = `${Math.round(corridor.originElevM + player.pos.y)} م`;
    metaFuelEl.textContent = `وقود ${Math.round(player.fuelPct)}%`;
    metaDamageEl.textContent = `ضرر ${Math.round(player.damagePct)}%`;

    const turn = corridor.getNextTurnInfo(player.roadIndex);
    navTurnEl.textContent = `${turn.arrow} ${turn.text}`;
    const fuelInfo = corridor.getNearestFuelStation(player.pos);
    navFuelEl.textContent = `⛽ ${fuelInfo.nameAr} (${fuelInfo.distM} م)`;

    speedValEl.textContent = String(Math.round(player.getSpeedKmh()));
    gearBadgeEl.textContent = player.getGearLabel();
    rpmFillEl.style.width = `${Math.round(player.getRpmNorm() * 100)}%`;

    if (toastTimer > 0) {
      toastTimer -= 0.08;
      eventBannerEl.textContent = toastText;
      eventBannerEl.classList.remove('hidden');
    } else if (liveEventBanner) {
      eventBannerEl.textContent = liveEventBanner;
      eventBannerEl.classList.remove('hidden');
    } else {
      eventBannerEl.classList.add('hidden');
    }

    drawMinimap();
  }

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
