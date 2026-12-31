import './styles/index.css';
import * as THREE from 'three';
import { Corridor } from './world/corridor';
import { buildYemeniWorld } from './world/worldBuilder';
import { PlayerController } from './game/playerController';
import { WeatherId, WeatherSystem } from './game/weather';
import { TrafficAndEvents } from './game/trafficAndEvents';
import { CalmAudioEngine } from './game/audio';
import { MultiTouchControls } from './game/controls';
import { MultiplayerClient } from './game/multiplayer';

// Register lightweight PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: window.devicePixelRatio <= 1.25,
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.2, 1100);

const corridor = new Corridor();
const world = buildYemeniWorld(corridor);
scene.add(world.root);

const player = new PlayerController(corridor, canvas);
scene.add(player.vehicle.root);

const weather = new WeatherSystem(scene);
const traffic = new TrafficAndEvents(corridor);
scene.add(traffic.root);

const audio = new CalmAudioEngine();
const controls = new MultiTouchControls();
const mp = new MultiplayerClient();
scene.add(mp.root);

// Apply default Golden Ibb Sunset (غروب إب الذهبي)!
const btnWeather = document.getElementById('btn-weather') as HTMLButtonElement;
const btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
const btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnMp = document.getElementById('btn-mp') as HTMLButtonElement;

btnWeather.textContent = weather.apply('sunset', world, player);

// HUD DOM references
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

// Minimap 2D Canvas
const minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
const mmCtx = minimapCanvas.getContext('2d')!;

// Toast message override (e.g. Fuel/Repair checkpoint!)
let toastText = '';
let toastTimer = 0;
player.onRefuelToast = (msg) => {
  toastText = msg;
  toastTimer = 4.5;
};

// Wire Multi-Touch, Shortcuts, Buttons & Calm Audio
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

// Resize handler
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
});

// Draw crisp Live Heading-Up Minimap
function drawMinimap(): void {
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const scale = 0.24; // pixels per meter (~280m view radius)

  mmCtx.clearRect(0, 0, w, h);
  mmCtx.fillStyle = '#0f141c';
  mmCtx.fillRect(0, 0, w, h);

  // Rotate map smoothly so player's heading always points UP
  const sinY = Math.sin(player.yaw);
  const cosY = Math.cos(player.yaw);
  const toMap = (wx: number, wz: number): [number, number] => {
    const dx = wx - player.pos.x;
    const dz = wz - player.pos.z;
    // Project onto player Right (cosY, -sinY) and Forward (-sinY, -cosY)
    const rx = dx * cosY - dz * sinY;
    const fz = -dx * sinY - dz * cosY;
    return [cx + rx * scale, cy - fz * scale];
  };

  // Road polyline around player
  const startI = Math.max(0, Math.floor(player.roadIndex) - 36);
  const endI = Math.min(corridor.points.length - 1, Math.floor(player.roadIndex) + 46);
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

  // Fuel Stations (green dots)
  for (const fs of corridor.fuelStations) {
    const [fx, fy] = toMap(fs.x, fs.z);
    mmCtx.fillStyle = '#38d97c';
    mmCtx.beginPath();
    mmCtx.arc(fx, fy, 4.5, 0, Math.PI * 2);
    mmCtx.fill();
  }

  // Al-Majd 4-Way Cross dot (gold ring)
  const [mjx, mjy] = toMap(corridor.alMajd.x, corridor.alMajd.z);
  mmCtx.strokeStyle = '#f5c242';
  mmCtx.lineWidth = 2;
  mmCtx.beginPath();
  mmCtx.arc(mjx, mjy, 5, 0, Math.PI * 2);
  mmCtx.stroke();

  // Player Golden Triangle Arrow (center pointing UP)
  mmCtx.fillStyle = '#f5c242';
  mmCtx.beginPath();
  mmCtx.moveTo(cx, cy - 8);
  mmCtx.lineTo(cx + 5.5, cy + 6);
  mmCtx.lineTo(cx - 5.5, cy + 6);
  mmCtx.closePath();
  mmCtx.fill();
}

// Diagnostic handle for real Chromium / Playwright verification
declare global {
  interface Window {
    __QIMMA__?: {
      getTelemetry: () => Record<string, unknown>;
      setWeather: (id: WeatherId) => void;
      teleportCheckpoint: (idx: number) => void;
      spawnDemoFriend: () => void;
    };
  }
}

let fpsEstimate = 60;
let hudAccum = 0;

window.__QIMMA__ = {
  getTelemetry: () => ({
    speedKmh: Math.round(player.getSpeedKmh()),
    yaw: Number(player.yaw.toFixed(3)),
    x: Number(player.pos.x.toFixed(2)),
    y: Number(player.pos.y.toFixed(2)),
    z: Number(player.pos.z.toFixed(2)),
    roadIndex: Number(player.roadIndex.toFixed(2)),
    weather: weather.current,
    camera: player.cameraMode,
    muted: audio.muted,
    fps: Math.round(fpsEstimate),
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
  }),
  setWeather: (id: WeatherId) => {
    btnWeather.textContent = weather.apply(id, world, player);
  },
  teleportCheckpoint: (idx: number) => {
    const cp = corridor.checkpoints[Math.max(0, Math.min(corridor.checkpoints.length - 1, idx))];
    if (cp) player.resetToIndex(cp.roadIndex);
  },
  spawnDemoFriend: () => mp.spawnDemoFriend(player),
};

// Main 60 FPS Animation Loop
let lastTime = performance.now();
function animate(now: number): void {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  fpsEstimate = fpsEstimate * 0.92 + (1 / dt) * 0.08;

  const input = controls.getState();
  player.update(dt, input);
  player.updateCamera(camera, dt);
  weather.update(player.pos, dt);
  world.updateStreaming(player.pos, dt, weather.lampLightEnergy);
  const liveEventBanner = traffic.update(dt, player);
  mp.update(dt, player);

  audio.updateEngine(player.getRpmNorm(), input.throttle);
  audio.setHorn(input.horn);

  // Throttled crisp HUD update (~12 Hz saves mobile battery!)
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
