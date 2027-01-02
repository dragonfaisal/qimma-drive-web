const SHELL_CACHE = 'qimmadrive-shell-v9.5.2';
const ASSETS_CACHE = 'qimmadrive-assets-v9.5.2';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) =>
        cache.addAll([
          './',
          './manifest.webmanifest',
          './icon.svg',
          './draco/draco_decoder.wasm',
          './draco/draco_wasm_wrapper.js',
          './draco/draco_decoder.js',
          './data/ibb_badan_dalal_route.json',
          './models/sketchfab/manifest.json',
          './models/sketchfab/fortuner_2021.glb',
          './models/custom_vehicles/manifest.json',
          './audio/custom/manifest.json',
          './audio/engines/v6_modern.mp3',
          './audio/engines/petrol_idle.mp3',
          './audio/engines/petrol_1950.mp3',
          './audio/engines/petrol_2900.mp3',
          './audio/events/horn_car.mp3',
          './audio/events/crash_light.mp3',
          './audio/events/crash_medium.mp3',
          './audio/events/crash_heavy.mp3',
          './audio/events/crash_glass.mp3',
          './audio/crash.mp3',
          './audio/brake.mp3',
        ])
      )
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  const valid = new Set([SHELL_CACHE, ASSETS_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => !valid.has(k)).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

function isHeavyAsset(pathname) {
  return (
    pathname.includes('/models/') ||
    pathname.includes('/textures/') ||
    pathname.includes('/audio/') ||
    pathname.includes('/chunks/') ||
    pathname.includes('/data/')
  );
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Cache-First for immutable heavy 3D models (.glb), PBR textures (.webp), audio (.mp3) & spatial chunks (.json)!
  if (isHeavyAsset(url.pathname)) {
    event.respondWith(
      caches.open(ASSETS_CACHE).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        const resp = await fetch(event.request);
        if (resp && resp.ok) {
          cache.put(event.request, resp.clone());
        }
        return resp;
      })
    );
    return;
  }

  // Network-First for HTML/JS/CSS app shell so updates deploy instantly!
  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        if (resp && resp.ok) {
          const clone = resp.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(event.request, clone));
        }
        return resp;
      })
      .catch(() => caches.match(event.request))
  );
});
