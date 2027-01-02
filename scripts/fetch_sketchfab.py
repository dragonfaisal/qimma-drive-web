#!/usr/bin/env python3
"""
QimmaDrive Web v9.5 — Automated Sketchfab API v3 Model Fetcher
- Resolves short links (skfb.ly/...) and full Sketchfab URLs to 32-char hex UIDs.
- Downloads GLB (preferred) or GLTF ZIP (auto-extracted) into tmp_raw_cars/ (gitignored).
- Reads SKETCHFAB_TOKEN strictly from environment variable (NEVER stored in code or Git).
- Automatically writes CC Attribution credits to public/models/CREDITS.md.
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

UID_RE = re.compile(r"([0-9a-fA-F]{32})")


import subprocess

BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"


def resolve_uid(url: str) -> tuple[str, str]:
    url = url.strip()
    m = UID_RE.search(url)
    if m and "skfb.ly" not in url:
        return m.group(1).lower(), url
    # Use HEAD redirect chain (fast, avoids downloading full HTML pages or CloudFront throttling)
    for _ in range(2):
        try:
            out = subprocess.check_output(
                ["curl", "-sI", "-L", "--max-redirs", "6", "-A", BROWSER_UA, url],
                text=True,
                timeout=25,
            )
            locs = re.findall(r"(?im)^location:\s*(\S+)", out)
            for candidate in reversed(locs):
                m = UID_RE.search(candidate)
                if m:
                    return m.group(1).lower(), candidate.strip()
        except Exception:
            pass
        time.sleep(0.8)
    req = urllib.request.Request(url, headers={"User-Agent": BROWSER_UA}, method="GET")
    with urllib.request.urlopen(req, timeout=30) as resp:
        final_url = resp.geturl()
    m = UID_RE.search(final_url)
    if not m:
        raise ValueError(f"Could not extract 32-char UID from {url} -> {final_url}")
    return m.group(1).lower(), final_url


def api_get_json(url: str, token: str) -> dict:
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Token {token}",
            "User-Agent": "QimmaDriveWeb-Fetcher/1.0",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def download_file(url: str, dest: Path) -> int:
    req = urllib.request.Request(url, headers={"User-Agent": "QimmaDriveWeb-Fetcher/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp:
        data = resp.read()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)
    return len(data)


def find_primary_model_file(folder: Path) -> Path | None:
    for ext in ("*.glb", "*.gltf", "*.fbx", "*.obj"):
        matches = sorted(folder.rglob(ext))
        if matches:
            return matches[0]
    return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch Sketchfab models via API v3")
    parser.add_argument("urls", nargs="*", help="Sketchfab or skfb.ly URLs")
    parser.add_argument("--urls-file", type=Path, help="Optional newline-separated file of URLs")
    parser.add_argument("--out-dir", type=Path, default=Path("tmp_raw_cars"))
    parser.add_argument("--credits-out", type=Path, default=Path("public/models/CREDITS.md"))
    args = parser.parse_args()

    token = os.environ.get("SKETCHFAB_TOKEN", "").strip()
    if not token:
        print("ERROR: SKETCHFAB_TOKEN environment variable is required.", file=sys.stderr)
        return 1

    urls = list(args.urls)
    if args.urls_file and args.urls_file.exists():
        for line in args.urls_file.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if s and not s.startswith("#"):
                urls.append(s)

    if not urls:
        print("ERROR: No Sketchfab URLs provided.", file=sys.stderr)
        return 1

    args.out_dir.mkdir(parents=True, exist_ok=True)
    manifest: list[dict] = []

    for idx, raw_url in enumerate(urls, 1):
        print(f"[{idx}/{len(urls)}] Resolving {raw_url} ...", flush=True)
        try:
            uid, final_url = resolve_uid(raw_url)
            meta = api_get_json(f"https://api.sketchfab.com/v3/models/{uid}", token)
            name = meta.get("name", f"model_{uid[:8]}")
            user = meta.get("user") or {}
            author = user.get("displayName") or user.get("username") or "Unknown"
            author_url = user.get("profileUrl") or ""
            lic = meta.get("license") or {}
            lic_label = lic.get("label") or lic.get("slug") or "Standard / CC Attribution"
            lic_url = lic.get("url") or ""
            is_downloadable = bool(meta.get("isDownloadable", False))
            face_count = int(meta.get("faceCount") or 0)
            vertex_count = int(meta.get("vertexCount") or 0)
            print(f"    -> UID={uid} | '{name}' by {author} | faces={face_count:,} | license={lic_label}", flush=True)

            model_dir = args.out_dir / f"{idx:02d}_{uid}"
            model_dir.mkdir(parents=True, exist_ok=True)

            existing = find_primary_model_file(model_dir)
            chosen_fmt = None
            raw_bytes = 0

            if existing:
                chosen_fmt = existing.suffix.lstrip(".")
                raw_bytes = existing.stat().st_size
                print(f"    -> Cached locally: {existing.name} ({raw_bytes // 1024} KB)", flush=True)
            else:
                if not is_downloadable:
                    raise RuntimeError(f"Model {uid} ({name}) is marked isDownloadable=false on Sketchfab")
                dl = api_get_json(f"https://api.sketchfab.com/v3/models/{uid}/download", token)
                if "glb" in dl and dl["glb"].get("url"):
                    chosen_fmt = "glb"
                    dest = model_dir / f"{uid}.glb"
                    raw_bytes = download_file(dl["glb"]["url"], dest)
                    existing = dest
                    print(f"    -> Downloaded GLB: {dest.name} ({raw_bytes // 1024} KB)", flush=True)
                elif "gltf" in dl and dl["gltf"].get("url"):
                    chosen_fmt = "gltf"
                    zpath = model_dir / f"{uid}_gltf.zip"
                    raw_bytes = download_file(dl["gltf"]["url"], zpath)
                    with zipfile.ZipFile(zpath, "r") as zf:
                        zf.extractall(model_dir / "extracted")
                    zpath.unlink(missing_ok=True)
                    existing = find_primary_model_file(model_dir / "extracted")
                    print(f"    -> Downloaded & extracted GLTF: {existing} ({raw_bytes // 1024} KB)", flush=True)
                elif "source" in dl and dl["source"].get("url"):
                    chosen_fmt = "source"
                    zpath = model_dir / f"{uid}_source.zip"
                    raw_bytes = download_file(dl["source"]["url"], zpath)
                    if zipfile.is_zipfile(zpath):
                        with zipfile.ZipFile(zpath, "r") as zf:
                            zf.extractall(model_dir / "extracted")
                        zpath.unlink(missing_ok=True)
                        existing = find_primary_model_file(model_dir / "extracted")
                    else:
                        existing = zpath
                    print(f"    -> Downloaded source archive: {existing} ({raw_bytes // 1024} KB)", flush=True)
                else:
                    raise RuntimeError(f"No downloadable format found in response keys: {list(dl.keys())}")

            manifest.append(
                {
                    "index": idx,
                    "shortUrl": raw_url,
                    "viewerUrl": meta.get("viewerUrl") or final_url,
                    "uid": uid,
                    "name": name,
                    "author": author,
                    "authorUrl": author_url,
                    "license": lic_label,
                    "licenseUrl": lic_url,
                    "originalFaces": face_count,
                    "originalVertices": vertex_count,
                    "format": chosen_fmt,
                    "rawBytes": raw_bytes,
                    "localPath": str(existing) if existing else None,
                    "status": "ok" if existing else "missing_file",
                }
            )
            time.sleep(0.35)
        except Exception as exc:
            print(f"    !! ERROR for {raw_url}: {exc}", file=sys.stderr, flush=True)
            manifest.append({"index": idx, "shortUrl": raw_url, "status": "error", "error": str(exc)})

    manifest_path = args.out_dir / "fetched_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")

    # Write clean CC Attribution CREDITS.md (zero tokens!)
    lines = [
        "# 3D Vehicle Model Credits & Licenses (QimmaDrive Web v9.5)",
        "",
        "All community 3D vehicle models below were fetched via the official Sketchfab Download API and processed through our Headless Blender + glTF-Transform pipeline.",
        "",
        "| # | Model Name | Creator | License | Source Link |",
        "| :-: | :--- | :--- | :--- | :--- |",
    ]
    for item in manifest:
        if item.get("status") != "ok":
            continue
        author_md = f"[{item['author']}]({item['authorUrl']})" if item.get("authorUrl") else item["author"]
        lic_md = f"[{item['license']}]({item['licenseUrl']})" if item.get("licenseUrl") else item["license"]
        lines.append(f"| {item['index']} | {item['name']} | {author_md} | {lic_md} | [Sketchfab]({item['viewerUrl']}) |")

    lines.append("")
    lines.append("Additional base CC0 vehicles & highland flora: Mint.gg CC0 1.0 Public Domain.")
    args.credits_out.parent.mkdir(parents=True, exist_ok=True)
    args.credits_out.write_text("\n".join(lines) + "\n", encoding="utf-8")

    ok_count = sum(1 for m in manifest if m.get("status") == "ok")
    print(f"\nDONE: {ok_count}/{len(urls)} models downloaded -> {manifest_path} & {args.credits_out}", flush=True)
    return 0 if ok_count > 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
