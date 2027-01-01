QimmaDrive Web (v6-web) — Custom Audio Override Directory
=========================================================

You can replace any built-in sound file with your own real audio recording without modifying any code:

Supported keys:
  - engine_idle  (Idle engine loop)
  - engine_mid   (Mid-RPM cruising loop, 25–75 km/h)
  - engine_high  (High-RPM acceleration/climb loop, 75+ km/h)
  - horn         (Car horn)
  - crash        (Impact thud)
  - brake        (Hard braking tire scrub >= 65 km/h)
  - rain         (Soft rainfall loop)

How to override:
1. Place your `.mp3` / `.ogg` / `.wav` file here (e.g. `horn.mp3` or `engine_idle.mp3`).
2. Add the key or filename mapping to `manifest.json`, for example:
   ["horn.mp3", "engine_idle.mp3"]
3. Reload the app — QimmaDrive automatically loads your custom recording!
