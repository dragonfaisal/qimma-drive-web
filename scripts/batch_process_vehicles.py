#!/usr/bin/env python3
"""
QimmaDrive Web v9.5 — Parallel Batch Processor (Headless Blender + gltf-transform Meshopt/WebP)
Processes all 13 Sketchfab cars in tmp_raw_cars/ into public/models/sketchfab/{slug}.glb (+ _lod.glb).
Preserves Wheel_FL/FR/RL/RR, Steer_FL/FR, Acc_*, Body_Paint, Glass, Rim_* node & material names!
"""
import argparse
import concurrent.futures
import json
import subprocess
import sys
import time
from pathlib import Path

CAR_SPECS = {
    "91514abc6abe4621abd7928af4e44e9b": {"slug": "l200_pickup", "len": 5.22, "cat": "pickup", "paint": "#eef1f4", "tris": 34000, "lod": 13500},
    "9743da567da24663a92c33619fe06746": {"slug": "hilux_2026", "len": 5.32, "cat": "pickup", "paint": "#f4f6f8", "tris": 38000, "lod": 14000},
    "a769b4f32e144669b1e14c4dab1074e7": {"slug": "rav4_trd", "len": 4.62, "cat": "suv", "paint": "#d8dfe6", "tris": 40000, "lod": 14000},
    "a70b997f11b7482e9affbf318a508f85": {"slug": "fortuner_2021", "len": 4.82, "cat": "suv", "paint": "#f2f3f5", "tris": 44000, "lod": 14000},
    "979f37a878f04b2a8d888b62ea6027e9": {"slug": "maybach_2022", "len": 5.35, "cat": "sedan", "paint": "#1e2430", "tris": 42000, "lod": 14000},
    "573fa6febfcf4c9284005441c220dc44": {"slug": "elantra_2026", "len": 4.68, "cat": "sedan", "paint": "#cfd8e3", "tris": 42000, "lod": 14000},
    "064ab4fa32104628890b4b130c4db143": {"slug": "i10_aura", "len": 4.10, "cat": "compact", "paint": "#e6e9ed", "tris": 38000, "lod": 13000},
    "032e14c718cb4e7e8fbd5b968cb79d04": {"slug": "camry_xv70", "len": 4.88, "cat": "sedan", "paint": "#edf0f3", "tris": 42000, "lod": 14000},
    "98c70e5aa53446728fea4d8f448bbf33": {"slug": "camry_v80", "len": 4.90, "cat": "sedan", "paint": "#d7dce2", "tris": 42000, "lod": 14000},
    "d87af59849814c5cb35a0c233f2c2f19": {"slug": "corolla_2017", "len": 4.64, "cat": "sedan", "paint": "#f0f2f4", "tris": 40000, "lod": 14000},
    "6d7d34ee42734d1ab28a6b1f1c5fc4fc": {"slug": "corolla_2020", "len": 4.66, "cat": "sedan", "paint": "#e8ecf0", "tris": 40000, "lod": 14000},
    "25003f4c9a68485ba2bdde6c0da633bf": {"slug": "zetros_4x4", "len": 6.40, "cat": "truck", "paint": "#ddd3ba", "tris": 38000, "lod": 14000},
    "64db1862be754722bbf4f23695bf06a5": {"slug": "g63_amg", "len": 4.86, "cat": "suv", "paint": "#22262e", "tris": 42000, "lod": 14000},
}

GT_BIN = Path("node_modules/.bin/gltf-transform")


def optimize_glb(raw_glb: Path, final_glb: Path, tex_size: int = 1024):
    """Compresses GLB with Meshopt (14-bit quantize) + WebP while strictly keeping named nodes & materials!"""
    cmd = [
        str(GT_BIN),
        "optimize",
        str(raw_glb),
        str(final_glb),
        "--compress",
        "meshopt",
        "--texture-compress",
        "webp",
        "--texture-size",
        str(tex_size),
        "--simplify",
        "false",
        "--join",
        "false",
        "--flatten",
        "false",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if proc.returncode != 0:
        # Fallback: copy raw GLB if gltf-transform complains about an unusual texture
        print(f"    [WARN] gltf-transform failed on {raw_glb.name}: {proc.stderr[-250:]} -> trying webp-only", flush=True)
        cmd2 = [str(GT_BIN), "meshopt", str(raw_glb), str(final_glb)]
        proc2 = subprocess.run(cmd2, capture_output=True, text=True, timeout=120)
        if proc2.returncode != 0:
            final_glb.write_bytes(raw_glb.read_bytes())


def inspect_glb_nodes(glb_path: Path) -> dict:
    """Uses Node + @gltf-transform/core to verify 0 skins and presence of Wheel_*/Acc_*/Body_Paint."""
    js = f"""
const {{ NodeIO }} = require('@gltf-transform/core');
const {{ ALL_EXTENSIONS }} = require('@gltf-transform/extensions');
const {{ MeshoptDecoder }} = require('meshoptimizer');
(async () => {{
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({{ 'meshopt.decoder': MeshoptDecoder }});
  const doc = await io.read({json.dumps(str(glb_path))});
  const root = doc.getRoot();
  const nodes = root.listNodes().map(n => n.getName());
  const mats = root.listMaterials().map(m => m.getName());
  let tris = 0;
  for (const m of root.listMeshes()) {{
    for (const p of m.listPrimitives()) {{
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      tris += idx ? Math.floor(idx.getCount() / 3) : (pos ? Math.floor(pos.getCount() / 3) : 0);
    }}
  }}
  console.log(JSON.stringify({{
    skins: root.listSkins().length,
    meshes: root.listMeshes().length,
    tris,
    wheels: nodes.filter(n => n.startsWith('Wheel_')).sort(),
    steers: nodes.filter(n => n.startsWith('Steer_')).sort(),
    accessories: nodes.filter(n => n.startsWith('Acc_')).sort(),
    hasBodyPaint: mats.some(m => m.startsWith('Body_Paint')),
    hasGlass: mats.some(m => m.startsWith('Glass')),
    hasRim: mats.some(m => m.startsWith('Rim_Mat'))
  }}));
}})();
"""
    out = subprocess.check_output(["node", "-e", js], text=True, timeout=60)
    return json.loads(out.strip().splitlines()[-1])


def process_one(entry: dict, out_dir: Path, tmp_dir: Path, flip_slugs: set[str]) -> dict:
    uid = entry["uid"]
    spec = CAR_SPECS.get(uid)
    if not spec:
        return {"uid": uid, "status": "skipped"}
    slug = spec["slug"]
    t0 = time.time()
    print(f"[START] {slug} ({entry['name']}, {entry['originalFaces']:,} raw faces) ...", flush=True)

    raw_out = tmp_dir / f"{slug}_raw.glb"
    raw_lod = tmp_dir / f"{slug}_lod_raw.glb"
    stats_file = tmp_dir / f"{slug}_stats.json"
    final_out = out_dir / f"{slug}.glb"
    final_lod = out_dir / f"{slug}_lod.glb"

    blender_input = entry["localPath"]
    prejoined = tmp_dir / f"{slug}_joined.glb"
    if prejoined.exists():
        blender_input = str(prejoined)
    elif Path(blender_input).suffix.lower() == ".glb" and Path(blender_input).stat().st_size > 8 * 1024 * 1024:
        # Check mesh count fast; if > 600 separate meshes, pre-flatten + join in gltf-transform first!
        try:
            mc = int(subprocess.check_output(
                ["node", "-e", f"const {{NodeIO}}=require('@gltf-transform/core');const {{ALL_EXTENSIONS}}=require('@gltf-transform/extensions');(async()=>{{const d=await new NodeIO().registerExtensions(ALL_EXTENSIONS).read({json.dumps(blender_input)});console.log(d.getRoot().listMeshes().length);}})();"],
                text=True, timeout=60
            ).strip().splitlines()[-1])
            if mc > 600:
                print(f"    [PRE-JOIN] {slug} has {mc} fragmented meshes -> flattening & joining before Blender...", flush=True)
                pflat = tmp_dir / f"{slug}_flat.glb"
                subprocess.run([str(GT_BIN), "flatten", blender_input, str(pflat)], check=True, timeout=120)
                subprocess.run([str(GT_BIN), "join", str(pflat), str(prejoined)], check=True, timeout=120)
                blender_input = str(prejoined)
        except Exception as exc:
            print(f"    [WARN] pre-join check skipped for {slug}: {exc}", flush=True)

    cmd = [
        "blender",
        "--background",
        "--python",
        "scripts/process_vehicle.py",
        "--",
        "--input",
        blender_input,
        "--output",
        str(raw_out),
        "--lod-output",
        str(raw_lod),
        "--stats-output",
        str(stats_file),
        "--target-length",
        str(spec["len"]),
        "--target-tris",
        str(spec["tris"]),
        "--lod-tris",
        str(spec["lod"]),
        "--category",
        spec["cat"],
        "--default-paint",
        spec["paint"],
    ]
    if slug in flip_slugs:
        cmd.append("--flip-forward")

    import os as _os
    blender_env = {k: v for k, v in _os.environ.items() if not k.startswith(("PYTHON", "PYENV", "VIRTUAL_ENV"))}
    blender_env["PATH"] = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=600, env=blender_env)
    if proc.returncode != 0 or not raw_out.exists():
        print(f"[ERROR] Blender failed for {slug}: {proc.stderr[-500:]}", file=sys.stderr, flush=True)
        return {"slug": slug, "uid": uid, "name": entry["name"], "status": "error", "error": proc.stderr[-400:]}

    bstats = json.loads(stats_file.read_text(encoding="utf-8"))
    optimize_glb(raw_out, final_out, tex_size=1024)
    if raw_lod.exists():
        optimize_glb(raw_lod, final_lod, tex_size=512)

    insp = inspect_glb_nodes(final_out)
    lod_insp = inspect_glb_nodes(final_lod) if final_lod.exists() else {}
    elapsed = round(time.time() - t0, 1)

    res = {
        "slug": slug,
        "uid": uid,
        "name": entry["name"],
        "author": entry["author"],
        "license": entry["license"],
        "viewerUrl": entry["viewerUrl"],
        "category": spec["cat"],
        "file": f"{slug}.glb",
        "lodFile": f"{slug}_lod.glb" if final_lod.exists() else None,
        "originalFaces": entry["originalFaces"],
        "rawKb": round(entry["rawBytes"] / 1024),
        "finalKb": round(final_out.stat().st_size / 1024, 1),
        "lodKb": round(final_lod.stat().st_size / 1024, 1) if final_lod.exists() else 0,
        "playerTris": insp["tris"],
        "lodTris": lod_insp.get("tris", 0),
        "skinnedMeshCount": insp["skins"],
        "wheels": insp["wheels"],
        "steers": insp["steers"],
        "accessories": insp["accessories"],
        "hasBodyPaint": insp["hasBodyPaint"],
        "hasGlass": insp["hasGlass"],
        "hasRim": insp["hasRim"],
        "widthM": bstats["widthM"],
        "lengthM": bstats["lengthM"],
        "heightM": bstats["heightM"],
        "minY": bstats["minY"],
        "elapsedSec": elapsed,
        "status": "ok",
    }
    print(
        f"[DONE] {slug}: {res['originalFaces']:,} -> {res['playerTris']:,} tris ({res['finalKb']} KB) | "
        f"LOD {res['lodTris']:,} tris ({res['lodKb']} KB) | wheels={res['wheels']} | {elapsed}s",
        flush=True,
    )
    return res


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", nargs="*", help="Optional list of slugs to process")
    parser.add_argument("--flip", nargs="*", default=[], help="Slugs whose forward axis should be flipped 180 deg")
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--rebuild-manifest", action="store_true", help="Inspect all existing GLBs and rebuild full manifest.json")
    args = parser.parse_args()

    manifest = json.loads(Path("tmp_raw_cars/fetched_manifest.json").read_text(encoding="utf-8"))
    out_dir = Path("public/models/sketchfab")
    tmp_dir = Path("tmp_raw_cars/processed_tmp")
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_dir.mkdir(parents=True, exist_ok=True)
    manifest_out = out_dir / "manifest.json"

    if args.rebuild_manifest:
        rebuilt = []
        for entry in manifest:
            uid = entry["uid"]
            spec = CAR_SPECS.get(uid)
            if not spec:
                continue
            slug = spec["slug"]
            final_out = out_dir / f"{slug}.glb"
            final_lod = out_dir / f"{slug}_lod.glb"
            stats_file = tmp_dir / f"{slug}_stats.json"
            if not final_out.exists():
                print(f"[MISSING] {slug}.glb", flush=True)
                continue
            bstats = json.loads(stats_file.read_text(encoding="utf-8")) if stats_file.exists() else {}
            insp = inspect_glb_nodes(final_out)
            lod_insp = inspect_glb_nodes(final_lod) if final_lod.exists() else {}
            rebuilt.append({
                "slug": slug,
                "uid": uid,
                "name": entry["name"],
                "author": entry["author"],
                "license": entry["license"],
                "viewerUrl": entry["viewerUrl"],
                "category": spec["cat"],
                "file": f"{slug}.glb",
                "lodFile": f"{slug}_lod.glb" if final_lod.exists() else None,
                "originalFaces": entry["originalFaces"],
                "rawKb": round(entry["rawBytes"] / 1024),
                "finalKb": round(final_out.stat().st_size / 1024, 1),
                "lodKb": round(final_lod.stat().st_size / 1024, 1) if final_lod.exists() else 0,
                "playerTris": insp["tris"],
                "lodTris": lod_insp.get("tris", 0),
                "skinnedMeshCount": insp["skins"],
                "wheels": insp["wheels"],
                "steers": insp["steers"],
                "accessories": insp["accessories"],
                "hasBodyPaint": insp["hasBodyPaint"],
                "hasGlass": insp["hasGlass"],
                "hasRim": insp["hasRim"],
                "widthM": bstats.get("widthM", 0),
                "lengthM": bstats.get("lengthM", spec["len"]),
                "heightM": bstats.get("heightM", 0),
                "minY": bstats.get("minY", 0),
                "status": "ok",
            })
        rebuilt.sort(key=lambda x: x["slug"])
        manifest_out.write_text(json.dumps(rebuilt, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"REBUILT MANIFEST: {len(rebuilt)}/13 cars -> {manifest_out}", flush=True)
        for r in rebuilt:
            print(f"  {r['slug']:15s} | raw={r['originalFaces']:>9,} | player={r['playerTris']:>6,} tris ({r['finalKb']:>6.1f} KB) | lod={r['lodTris']:>6,} ({r['lodKb']:>5.1f} KB) | wheels={r['wheels']} | skins={r['skinnedMeshCount']}", flush=True)
        return 0 if len(rebuilt) == 13 else 1

    todo = [e for e in manifest if e.get("status") == "ok" and e["uid"] in CAR_SPECS]
    if args.only:
        only_set = set(args.only)
        todo = [e for e in todo if CAR_SPECS[e["uid"]]["slug"] in only_set]

    flip_set = set(args.flip)
    results = []
    if args.workers <= 1 or len(todo) == 1:
        for e in todo:
            results.append(process_one(e, out_dir, tmp_dir, flip_set))
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = [ex.submit(process_one, e, out_dir, tmp_dir, flip_set) for e in todo]
            for fut in concurrent.futures.as_completed(futs):
                results.append(fut.result())

    # Merge with existing manifest if --only was used
    existing = {}
    if manifest_out.exists() and args.only:
        for item in json.loads(manifest_out.read_text(encoding="utf-8")):
            if "slug" in item:
                existing[item["slug"]] = item
    for r in results:
        if "slug" in r:
            existing[r["slug"]] = r

    ordered = sorted(existing.values(), key=lambda x: x["slug"])
    manifest_out.write_text(json.dumps(ordered, indent=2, ensure_ascii=False), encoding="utf-8")
    ok = sum(1 for r in results if r.get("status") == "ok")
    print(f"\nBATCH SUMMARY: {ok}/{len(todo)} succeeded -> {manifest_out}", flush=True)
    return 0 if ok == len(todo) else 1


if __name__ == "__main__":
    raise SystemExit(main())
