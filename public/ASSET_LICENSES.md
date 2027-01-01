# QimmaDrive Web (`v6.5-web`) — Asset Licenses & Attribution

All 3D assets, PBR textures, and real-recorded audio files in `QimmaDrive Web (v6.5-web)` are authentic, open-licensed assets (CC0 1.0 Public Domain / CC BY 3.0 / CC BY 4.0 / GPL). **Zero** synthesized waveforms or Web Audio oscillator nodes are used anywhere in the project.

---

## 1. Multi-Profile Real Automotive & Ambience Audio (`v6.5-web` — `bazilinskyy/coupled-carla`)

Source repository: https://github.com/bazilinskyy/coupled-carla (`coupledcarla/data/sounds/`, full original table preserved in `public/audio/CREDITS.md`). All Ogg Vorbis files transcoded cleanly to universal 128–192 kbps MP3 for Android Chrome + iOS Safari compatibility.

| Local File | Role / Profile | Original Freesound Source & Author | License |
| --- | --- | --- | --- |
| `public/audio/engines/petrol_{idle,1950,2900}.mp3` | `shas_4x4` & `sedan_taxi` (3 RPM layers: 28.65 / 67.16 / 97.73 Hz) | Ford Ranger (2000) Petrol — Freesound `#779214` by `YannSauvin` | **CC0 1.0** |
| `public/audio/engines/diesel_{idle,1600,2050,2500,3050}.mp3` | `diesel_heavy` (5 RPM layers: 28.67 / 52.63 / 65.70 / 79.22 / 102.28 Hz) | Renault Master 2.8 dTi Turbo Diesel — Freesound `#425837` & `#425838` by `Soundholder` | **CC BY 3.0** |
| `public/audio/engines/motorbike_{idle,2700,3600,4600}.mp3` | `dabab_mini` (4 RPM layers: 22.47 / 45.25 / 59.98 / 76.92 Hz) | BMW F 800 GS Parallel Twin — Freesound `#641223` by `AlexanderChe` | **CC0 1.0** |
| `public/audio/events/horn_car.mp3` | Shas / Jeeps / Sedans / Taxis / Dababs (5 one-shot slots) | Freesound `#349922`, `#423990`, `#434878`, `#571322`, `#734253` by `AmishRob, DeVern, MicktheMicGuy, maciejadach, yfjesse` | **CC0 1.0** |
| `public/audio/events/horn_bus.mp3` | Farza HiAce / Voxy / H1 / Coaster / Ambulance | Freesound `#403980`, `#403981` by `arundasstp` | **CC BY 4.0** |
| `public/audio/events/horn_truck.mp3` | Water Tankers / Dyna / Dump Truck (air horn) | Freesound `#174819` by `goose278` | **CC0 1.0** |
| `public/audio/events/wiper.mp3` | Windshield wipers during Rain weather | Freesound `#200975` by `NHumphrey` | **CC0 1.0** |
| `public/audio/ambience/rain_in_car.mp3` | Inside-cabin rainfall during Rain weather | Freesound `#849916` by `leocb` | **CC0 1.0** |
| `public/audio/ambience/walla.mp3` | Soft city street life (Al-Thalathin / Al-Majd / Al-Maydan) | Freesound `#588217` by `klankbeeld` | **CC BY 4.0** |
| `public/audio/ambience/leaves.mp3` | Highland wind in trees on Ba'dan climb | Freesound `#361216` by `klankbeeld` | **CC BY 4.0** |
| `public/audio/ambience/crickets.mp3` | Gentle night crickets in Night weather | Freesound `#521129` by `C-V` | **CC0 1.0** |
| `public/audio/crash.mp3` | Short soft impact thud (`>= 750ms` cooldown) | Speed Dreams (`crash2.wav`) | **GPL-2.0+** |
| `public/audio/brake.mp3` | Soft tire scrub (strictly silent `< 65 km/h`) | Rigs of Rods (`default_screetch.wav`) | **GPL-3.0** |
| `public/audio/custom/` | User drop-in custom audio override directory (`manifest.json`) | User-extensible slot | — |

---

## 2. 34-Vehicle Authentic Yemeni Street Fleet (`v5-web — Sprint C`)

| Asset Module | Scope | Source & Author | License |
| --- | --- | --- | --- |
| `src/game/vehicleCatalog.ts` & `src/game/vehicleBuilder.ts` | 34 geometrically distinct sculpted Yemeni vehicles across 4 categories with clearcoat `MeshPhysicalMaterial`, `PMREMGenerator` + `RoomEnvironment` reflections, hollow cabins + physical glass, 3D 5-spoke wheels, split taillights, and Yemeni plates (`إب — خصوصي / أجرة / نقل`) | Original project procedural 3D architecture (`QimmaDrive Web`) | **CC0 1.0** |
| `public/models/custom_vehicles/` | Optional drop-in custom static `.glb` override directory (`manifest.json`) | User-extensible slot | — |

## 3. 3D Nature Models & PBR Textures

- **Highland Trees** (`mountain_tree.glb`, `highland_oak.glb`, `highland_sycamore.glb`): Google Poly via `harpreetsahota/grand-theft-gpu-assets` (**CC-BY 3.0**).
- **PBR Textures** (`asphalt`, `sidewalk`, `retaining`, `terrain`, `facade_*` WebP 1K): Poly Haven & AmbientCG (**CC0 1.0**).
