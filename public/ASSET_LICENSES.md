# QimmaDrive Web (`v6-web — Sprint D`) — Asset Licenses & Attribution

All 3D assets, PBR textures, and real-recorded audio files in `QimmaDrive Web (v6-web)` are authentic, open-licensed assets (CC0 1.0 Public Domain / CC-BY 3.0 / GPL-2.0+ / GPL-3.0). **Zero** synthesized waveforms or Web Audio oscillator nodes are used anywhere in the project.

---

## 1. Real Recorded Multi-Layer Automotive Audio (`v6-web — Sprint D`, ZERO Synthesis)

| File | Role | Source & Author | Direct Source URL | License |
| --- | --- | --- | --- | --- |
| `public/audio/engine_idle.mp3` | Genuine real car idle loop (`1.12s`, `44.1 kHz`, warm `219 Hz` centroid) | **Rigs of Rods** (`default_car_idle.wav`) | https://raw.githubusercontent.com/RigsOfRods/rigs-of-rods/master/resources/sounds/default_car_idle.wav | **GPL-3.0** |
| `public/audio/engine_mid.mp3` | Genuine real Toyota Corolla mid-RPM cruising loop (`1.91s`, `44.1 kHz`) | **Speed Dreams** (`corolla1400hi2.wav`) | https://raw.githubusercontent.com/xy008areshsu/speed-dreams-2/master/data/data/sound/corolla1400hi2.wav | **GPL-2.0+** |
| `public/audio/engine_high.mp3` | Genuine real high-RPM load & climb loop (`2.32s`, `44.1 kHz`) | **Speed Dreams** (`ford2c.wav`) | https://raw.githubusercontent.com/xy008areshsu/speed-dreams-2/master/data/data/sound/ford2c.wav | **GPL-2.0+** |
| `public/audio/horn.mp3` | Genuine microphone-recorded 2004 Ford Fiesta dual-tone car horn (`Rode NTG4+ & Zoom H5`, `1.05s`) | **Freesound `#732545`** (*Car horn (Ford Fiesta)*) by `Jokerman83` | https://freesound.org/s/732545/ | **CC0 1.0** |
| `public/audio/crash.mp3` | Genuine short car impact thud (`0.81s`, `44.1 kHz`, `>= 0.75s` cooldown) | **Speed Dreams** (`crash2.wav`) | https://raw.githubusercontent.com/xy008areshsu/speed-dreams-2/master/data/data/sound/crash2.wav | **GPL-2.0+** |
| `public/audio/brake.mp3` | Soft real tire scrub (`0.68s`, `44.1 kHz`, strictly silent `< 65 km/h`) | **Rigs of Rods** (`default_screetch.wav`) | https://raw.githubusercontent.com/RigsOfRods/rigs-of-rods/master/resources/sounds/default_screetch.wav | **GPL-3.0** |
| `public/audio/rain.mp3` | Gentle real rainfall loop (`1.96s`, `44.1 kHz`, rain weather only) | **Speed Dreams** (`rain.wav`) | https://raw.githubusercontent.com/xy008areshsu/speed-dreams-2/master/data/data/sound/rain.wav | **GPL-2.0+** |
| `public/audio/custom/` | User drop-in custom audio override directory (`manifest.json`) | User-extensible slot | — | — |

---

## 2. 34-Vehicle Authentic Yemeni Street Fleet (`v5-web — Sprint C`)

| Asset Module | Scope | Source & Author | License |
| --- | --- | --- | --- |
| `src/game/vehicleCatalog.ts` & `src/game/vehicleBuilder.ts` | 34 geometrically distinct sculpted Yemeni vehicles across 4 categories with clearcoat `MeshPhysicalMaterial`, `PMREMGenerator` + `RoomEnvironment` reflections, hollow cabins + physical glass, 3D 5-spoke wheels, split taillights, and Yemeni plates (`إب — خصوصي / أجرة / نقل`) | Original project procedural 3D architecture (`QimmaDrive Web`) | **CC0 1.0** |
| `public/models/custom_vehicles/` | Optional drop-in custom static `.glb` override directory (`manifest.json`) | User-extensible slot | — |

## 3. 3D Nature Models (`.glb` — Lush Green Ibb Highland Trees, ZERO Desert Palms)

| File | Role | Source & Author | License |
| --- | --- | --- | --- |
| `public/models/nature/mountain_tree.glb` | Ibb Highland Elm Tree (`elm-tree-68ool4zl6co`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |
| `public/models/nature/highland_oak.glb` | Ibb Highland Oak Tree (`oak-tree-0dtszfstwza`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |
| `public/models/nature/highland_sycamore.glb` | Ibb Highland Sycamore Tree (`sycamore-tree-2s3-h6xexyc`) | Google Poly via `harpreetsahota/grand-theft-gpu-assets` | **CC-BY 3.0** |

---

## 4. PBR Textures (`WebP` 512px–1024px with Diffuse, NormalGL & Roughness)

| Texture Set | Maps Included | Source | License |
| --- | --- | --- | --- |
| `asphalt_{albedo,normal,roughness}.webp` | 1024px Diffuse (Yemeni white edges & yellow dashed lane markings), Normal, Roughness | Poly Haven — `asphalt_02` | **CC0 1.0** |
| `sidewalk_{albedo,normal}.webp` | 512px Diffuse, Normal | Poly Haven — `stone_wall` | **CC0 1.0** |
| `retaining_{albedo,normal,roughness}.webp` | 1024px Diffuse, Normal, 512px Roughness (`-10m` road retaining walls & `-14m` building foundations) | Poly Haven — `rock_wall_08` | **CC0 1.0** |
| `terrain_{albedo,normal,roughness}.webp` | 1024px Lush Green Ibb Highland Terraces + Habash Basalt Rock, Normal, Roughness | Poly Haven `aerial_grass_rock` & AmbientCG `Grass004` | **CC0 1.0** |
| `facade_{stone,basalt,plaster,hospital}_*.webp` | 1024px Yemeni Qamariyah arched windows & shopfronts, Normal, Night Emissive | Poly Haven (`stone_wall`, `rock_wall_08`, `plastered_wall`) | **CC0 1.0** |
| `contact_shadow.webp` | 256px RGBA soft grounded vehicle contact shadow | Original project asset | **CC0 1.0** |
