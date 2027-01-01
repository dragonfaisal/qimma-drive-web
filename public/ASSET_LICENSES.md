# QimmaDrive Web (`v5-web — Sprint C`) — Asset Licenses & Attribution

All 3D assets, procedural vehicle architectures, PBR textures, and real recorded audio in `QimmaDrive Web (v5-web)` are authentic, open-licensed assets (CC0 1.0 Public Domain / CC-BY 3.0), verified bone-free (Static Meshes ONLY, ZERO SkinnedMesh), and tested live in real Chromium/Playwright.

---

## 1. 34-Vehicle Authentic Yemeni Street Fleet (`v5-web — Sprint C`)

| Asset Module | Scope | Source & Author | License |
| --- | --- | --- | --- |
| `src/game/vehicleCatalog.ts` & `src/game/vehicleBuilder.ts` | 34 geometrically distinct sculpted Yemeni vehicles across 4 categories (12 Pickups/Jeeps/SUVs, 8 Buses/Dababs, 8 Sedans/Taxis, 6 Trucks/Water Tankers/Ambulance/Traffic Police) with clearcoat `MeshPhysicalMaterial`, `PMREMGenerator` + `RoomEnvironment` reflections, dark physical glass + cabin interiors, 3D 5-spoke grooved wheels, split taillights, and Yemeni license plate atlas (`إب — خصوصي / أجرة / نقل`) | Original project procedural 3D architecture (`QimmaDrive Web`) | **CC0 1.0** |
| `public/models/custom_vehicles/` | Optional drop-in custom static `.glb` override directory (`manifest.json`) allowing user-supplied `.glb` vehicles without code edits | User-extensible slot | — |

## 2. 3D Nature Models (`.glb` — Lush Green Ibb Highland Trees, ZERO Desert Palms)

| File | Role | Source & Author | License |
| --- | --- | --- | --- |
| `public/models/nature/mountain_tree.glb` | Ibb Highland Elm Tree (`elm-tree-68ool4zl6co`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |
| `public/models/nature/highland_oak.glb` | Ibb Highland Oak Tree (`oak-tree-0dtszfstwza`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |
| `public/models/nature/highland_sycamore.glb` | Ibb Highland Sycamore Tree (`sycamore-tree-2s3-h6xexyc`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |

---

## 3. PBR Textures (`WebP` 512px–1024px with Diffuse, NormalGL & Roughness)

| Texture Set | Maps Included | Source | License |
| --- | --- | --- | --- |
| `asphalt_{albedo,normal,roughness}.webp` | 1024px Diffuse (Yemeni white edges & yellow dashed lane markings), Normal, Roughness | Poly Haven — `asphalt_02` | **CC0 1.0** |
| `sidewalk_{albedo,normal}.webp` | 512px Diffuse, Normal | Poly Haven — `stone_wall` | **CC0 1.0** |
| `retaining_{albedo,normal,roughness}.webp` | 1024px Diffuse, Normal, 512px Roughness (`-10m` road retaining walls & `-14m` building foundations) | Poly Haven — `rock_wall_08` | **CC0 1.0** |
| `terrain_{albedo,normal,roughness}.webp` | 1024px Lush Green Ibb Highland Terraces + Habash Basalt Rock, Normal, Roughness | Poly Haven `aerial_grass_rock` & AmbientCG `Grass004` | **CC0 1.0** |
| `facade_{stone,basalt,plaster,hospital}_*.webp` | 1024px Yemeni Qamariyah arched windows & shopfronts, Normal, Night Emissive | Poly Haven (`stone_wall`, `rock_wall_08`, `plastered_wall`) | **CC0 1.0** |
| `contact_shadow.webp` | 256px RGBA soft grounded vehicle contact shadow | Original project asset | **CC0 1.0** |

---

## 4. Real Recorded Audio (`.wav` / `.mp3` — Zero Oscillator Synthesis)

| File | Role | Source & Author | License |
| --- | --- | --- | --- |
| `public/audio/engine_loop.wav` | Genuine real-car contact-mic recording (`4.0s` equal-power circular crossfade loop, warm low-pass, `0.85x–1.45x` pitch) | Freesound `#669618` (*Car Engine Contact Recording - Mini Cooper S 2019*) by `TheLittleCrow` | **CC0 1.0** |
| `public/audio/horn.wav` | Genuine real recorded car horn (`0.65s` warm honk) | Freesound `#182474` (*car horn honks*) by `keweldog` | **CC0 1.0** |
| `public/audio/brake.mp3` | Soft muffled tire brake (gated strictly to hard braking `>= 50 km/h`) | OpenGameArt / Freesound CC0 (`tire_skid.ogg`) | **CC0 1.0** |
| `public/audio/rain_soft.mp3` | Gentle Ibb highland rainfall loop (only active in Rain weather) | OpenGameArt / Freesound CC0 (`rain_loop.ogg`) | **CC0 1.0** |
