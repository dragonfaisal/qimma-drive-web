const SHELL_CACHE = 'qimmadrive-shell-v9.5.3';
const ASSETS_CACHE = 'qimmadrive-assets-v9.5.3';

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
          './models/custom_vehicles/manifest.json',
          './audio/custom/manifest.json',
          './audio/v96_manifest.json',
          './audio/engines/diesel_pickup_idle.m4a',
          './audio/engines/diesel_pickup_mid.m4a',
          './audio/engines/diesel_pickup_high.m4a',
          './audio/events/horn_car.m4a',
          './audio/events/door_close.m4a',
          './audio/events/handbrake.m4a',
          './audio/events/crash_light.m4a',
          './audio/events/crash_medium.m4a',
          './audio/events/crash_heavy.m4a',
          './audio/events/crash_glass.m4a',
          './audio/loops/tire_screech.m4a',
          './audio/loops/gravel_offroad.m4a',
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

  // Cache-First for immutable heavy 3D models (.glb), PBR textures (.webp), audio (.m4a) & spatial chunks (.json)!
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
