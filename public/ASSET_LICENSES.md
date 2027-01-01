# QimmaDrive Web (v2-web) — Asset Licenses & Attribution

All 3D models, PBR textures, and audio files in `QimmaDrive Web (v2-web)` are authentic, open-licensed assets (CC0 1.0 Public Domain / CC-BY 4.0) compressed with **Meshopt (`EXT_meshopt_compression`)**, **WebP**, and **MP3**.

---

## 1. 3D Models (`.glb` — Meshopt Compressed)

| File | Role | Source & Author | License |
| --- | --- | --- | --- |
| `public/models/vehicles/shas_4x4.glb` | Player 4x4 Pickup (Shas) & Multiplayer Friend (4 separate wheels) | RGSDev Low Poly Vehicle Pack (via OpenGameArt / Godot conversion + `gltf-transform meshopt`) | **CC0 1.0** |
| `public/models/vehicles/water_tanker.glb` | Yemeni Water Tanker / Cargo Truck (6 separate wheels) | RGSDev Low Poly Vehicle Pack (`gltf-transform meshopt`) | **CC0 1.0** |
| `public/models/vehicles/hilux.glb` | Traffic Pickup (`japanese-mini-truck-d5d93879`) | Sketchfab artist via Objaverse / `codepawl/objaverse-clean-glb` (`harpreetsahota/grand-theft-gpu-assets`) | **CC-BY 4.0** |
| `public/models/vehicles/farza_bus.glb` | Traffic Farza Minibus / Delivery Van (`french-delivery-van-a350a422`) | Sketchfab artist via Objaverse / `codepawl/objaverse-clean-glb` (`harpreetsahota/grand-theft-gpu-assets`) | **CC-BY 4.0** |
| `public/models/vehicles/taxi.glb` | Traffic Yemeni Taxi (`taxi-sedan-210f95a0`) | Sketchfab artist via Objaverse / `codepawl/objaverse-clean-glb` (`harpreetsahota/grand-theft-gpu-assets`) | **CC-BY 4.0** |
| `public/models/vehicles/sedan.glb` | Traffic City Sedan & Breakdown Event (`low-poly-car-6cee6dbd`) | Sketchfab artist via Objaverse / `codepawl/objaverse-clean-glb` (`harpreetsahota/grand-theft-gpu-assets`) | **CC-BY 4.0** |
| `public/models/vehicles/city_bus.glb` | City Bus (`city-bus-050e8acd`) | Sketchfab artist via Objaverse / `codepawl/objaverse-clean-glb` (`harpreetsahota/grand-theft-gpu-assets`) | **CC-BY 4.0** |
| `public/models/nature/mountain_tree.glb` | Ibb Highland Elm Tree (`elm-tree-68ool4zl6co`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |
| `public/models/nature/highland_oak.glb` | Ibb Highland Oak Tree (`oak-tree-0dtszfstwza`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |
| `public/models/nature/highland_sycamore.glb` | Ibb Highland Sycamore Tree (`sycamore-tree-2s3-h6xexyc`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |

---

## 2. PBR Textures (`WebP` 512px–1024px with Diffuse, NormalGL & Roughness)

| Texture Set | Maps Included | Source | License |
| --- | --- | --- | --- |
| `asphalt_{albedo,normal,roughness}.webp` | 1024px Diffuse (with Yemeni white edge & yellow dashed lane markings), Normal, Roughness | Poly Haven — `asphalt_02` | **CC0 1.0** |
| `sidewalk_{albedo,normal}.webp` | 512px Diffuse, Normal | Poly Haven — `stone_wall` | **CC0 1.0** |
| `retaining_{albedo,normal,roughness}.webp` | 1024px Diffuse, Normal, 512px Roughness (Road retaining walls & `-14m` building foundations) | Poly Haven — `rock_wall_08` | **CC0 1.0** |
| `terrain_{albedo,normal,roughness}.webp` | 1024px Lush Green Ibb Highland Terraces + Habash Basalt Rock, Normal, Roughness | Poly Haven `aerial_grass_rock` & AmbientCG `Grass004` | **CC0 1.0** |
| `facade_stone_{albedo,normal,emissive}.webp` | 1024px Yemeni stone + Qamariyah arched windows & shopfronts, Normal, Night Emissive | Poly Haven — `stone_wall` | **CC0 1.0** |
| `facade_basalt_{albedo,normal,emissive}.webp` | 1024px Habash dark basalt stone + Qamariyah windows, Normal, Night Emissive | Poly Haven — `rock_wall_08` | **CC0 1.0** |
| `facade_plaster_{albedo,normal,emissive}.webp` | 1024px Yemeni white gypsum plaster + windows, Normal, Night Emissive | Poly Haven — `plastered_wall` | **CC0 1.0** |
| `facade_hospital_{albedo,emissive}.webp` | 1024px Al-Majd Hospital facade & Night Emissive | Poly Haven — `plastered_wall` | **CC0 1.0** |
| `contact_shadow.webp` | 256px RGBA soft grounded vehicle contact shadow | Original project asset | **CC0 1.0** |

---

## 3. Audio (`.wav` / `.mp3` — Zero Oscillator Synthesis, Warm Low-Pass Filtered)

| File | Role | Source | License |
| --- | --- | --- | --- |
| `public/audio/engine_loop.wav` | Gapless 4s warm low-frequency 4x4 engine purr (`<=340 Hz` low-pass, zero buzz) | OpenGameArt / Freesound CC0 Engine Loops (`engine_idle.ogg`) | **CC0 1.0** |
| `public/audio/horn.mp3` | Soft warm vehicle horn | OpenGameArt / Freesound CC0 Car Horn (`horn.ogg`) | **CC0 1.0** |
| `public/audio/brake.mp3` | Soft muffled tire brake (gated strictly to hard braking `>= 50 km/h`) | OpenGameArt / Freesound CC0 Tire Skid (`tire_skid.ogg`) | **CC0 1.0** |
| `public/audio/rain_soft.mp3` | Gentle Ibb highland rainfall loop (only active in Rain weather) | OpenGameArt / Freesound CC0 Rain Loop (`rain_loop.ogg`) | **CC0 1.0** |

---

## 4. Map & Elevation Data

- Real corridor alignment (`شارع الثلاثين إب ← مثلث المواصلات ← تقاطع المجد الرباعي ← طلعة بعدان ← سوق الميدان`) derived from **OpenStreetMap** (`© OpenStreetMap contributors`, ODbL) and **Copernicus DEM GLO-30** (`© European Union / ESA`), smoothed via `THREE.CatmullRomCurve3` and partitioned into 10 progressive spatial chunks (`public/chunks/chunk_0.json` – `chunk_9.json`).
