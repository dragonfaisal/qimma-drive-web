QimmaDrive Web — Custom GLB Vehicle Override Directory
======================================================

You can replace any of the 34 built-in Yemeni vehicles with your own custom static `.glb` model without modifying any code:

1. Place your clean bone-free static `.glb` file here named `<vehicle_id>.glb`
   (for example: `shas_new.glb`, `hiace_2012.glb`, `corolla_95_taxi.glb`, `water_tanker_big.glb`).
2. Add the `<vehicle_id>` string to `manifest.json` in this folder, e.g.:
   ["shas_new", "hiace_2012"]
3. Reload the app — QimmaDrive automatically scales, rotates, grounds (`minY = 0`), and loads your custom GLB!

Note: Custom GLBs must be bone-free static meshes (no SkinnedMesh) with embedded textures/materials.
