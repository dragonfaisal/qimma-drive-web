#!/usr/bin/env node
/**
 * QimmaDrive Web v9.5.2 — Per-Car 3D Showroom Visual Audit Photoshoot (915x412 Mobile Landscape)
 * Usage:
 *   node scripts/audit_all_cars.mjs <url> <output_dir>
 *
 * Iterates through EVERY single authentic vehicle in the garage (1 car = 1 slot, zero duplicates)
 * at a crisp 3/4 front-side angle, stamps a top-corner audit badge (#, .glb filename, Arabic name, triangles),
 * saves car_01_<slug>.png .. car_NN_<slug>.png + car_audit_manifest.json, and enforces strict quality gates.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:4198/';
const outDir = path.resolve(process.argv[3] || './car_audit_out');
fs.mkdirSync(outDir, { recursive: true });

const pyCode = String.raw`
import base64
import json
import os
import sys
import time
from playwright.sync_api import sync_playwright

url = sys.argv[1]
out_dir = sys.argv[2]
os.makedirs(out_dir, exist_ok=True)

console_errors = []
page_errors = []
failed_requests = []

def capture_png(cdp, out_path):
    res = cdp.send("Page.captureScreenshot", {"format": "png"})
    with open(out_path, "wb") as f:
        f.write(base64.b64decode(res["data"]))

with sync_playwright() as p:
    browser = p.chromium.launch(
        headless=True,
        args=[
            "--use-gl=angle",
            "--use-angle=swiftshader",
            "--enable-webgl",
            "--ignore-gpu-blocklist",
            "--no-sandbox",
        ],
    )
    context = browser.new_context(
        viewport={"width": 915, "height": 412},
        device_scale_factor=1,
        locale="ar",
    )
    page = context.new_page()
    cdp = context.new_cdp_session(page)

    def on_console(m):
        if m.type == "error":
            print(f"[CONSOLE ERROR] {m.text}", flush=True)
            console_errors.append(m.text)

    def on_pageerror(err):
        print(f"[PAGE ERROR] {err}", flush=True)
        page_errors.append(str(err))

    page.on("console", on_console)
    page.on("pageerror", on_pageerror)
    page.on("requestfailed", lambda req: failed_requests.append(f"{req.url} ({req.failure})"))

    print(f"[audit_all_cars] Opening {url} at 915x412...", flush=True)
    page.goto(url, wait_until="domcontentloaded", timeout=45000)
    page.wait_for_function("() => Boolean(window.__QIMMA__)", timeout=30000)

    loaded_count = page.evaluate("async () => await window.__QIMMA__.preloadSketchfabVehicles()")
    page.evaluate("() => window.__QIMMA__.setRenderPaused(true)")
    print(f"[audit_all_cars] Preloaded {loaded_count} Draco vehicles.", flush=True)

    # Open Showroom on first vehicle and verify mobile-landscape layout & closed drawers
    catalog = page.evaluate("() => window.__QIMMA__.getGarageCatalogList()")
    first_id = catalog[0]["id"]
    page.evaluate("(id) => window.__QIMMA__.openShowroom(id)", first_id)
    time.sleep(0.25)

    dom_info = page.evaluate("""() => {
        const chips = Array.from(document.querySelectorAll('#garage-body .sr-car-chip'));
        const chipIds = chips.map(c => c.dataset.vehicleId || '');
        const bottomRect = document.getElementById('showroom-bottom')?.getBoundingClientRect();
        const topRect = document.querySelector('.sr-top')?.getBoundingClientRect();
        const customEl = document.getElementById('sr-custom-panel');
        const statsEl = document.getElementById('sr-stats-panel');
        return {
            domChipCount: chips.length,
            uniqueDomChipIds: new Set(chipIds).size,
            customClosedByDefault: customEl ? customEl.classList.contains('hidden') : false,
            statsClosedByDefault: statsEl ? statsEl.classList.contains('hidden') : false,
            bottomBarHeightPx: bottomRect ? Number(bottomRect.height.toFixed(1)) : 999,
            bottomBarTopPx: bottomRect ? Number(bottomRect.top.toFixed(1)) : 0,
            topBarBottomPx: topRect ? Number(topRect.bottom.toFixed(1)) : 0,
        };
    }""")

    # Inject crisp top-corner audit badge overlay for photoshoot identification
    page.evaluate("""() => {
        let el = document.getElementById('car-audit-badge');
        if (!el) {
            el = document.createElement('div');
            el.id = 'car-audit-badge';
            el.style.cssText = [
                'position:fixed',
                'top:44px',
                'left:10px',
                'z-index:9999',
                'display:flex',
                'align-items:center',
                'gap:8px',
                'background:rgba(8,12,20,0.88)',
                'border:1.5px solid #f5c242',
                'border-radius:9px',
                'padding:4px 10px',
                'color:#ffffff',
                'font-family:Cairo,system-ui,sans-serif',
                'font-size:11.5px',
                'font-weight:800',
                'direction:ltr',
                'pointer-events:none',
                'box-shadow:0 4px 14px rgba(0,0,0,0.45)',
            ].join(';');
            document.body.appendChild(el);
        }
    }""")

    cars_manifest = []
    all_height_ok = True
    all_above_bar = True
    all_grounded = True
    all_metric_ok = True
    all_glb_loaded = True

    for idx, item in enumerate(catalog, start=1):
        vid = item["id"]
        expected_glb = item.get("glbFile", f"{vid}.glb")
        slug = expected_glb.replace(".glb", "")
        page.evaluate("""(id) => {
            window.__QIMMA__.selectShowroomVehicle(id);
            window.__QIMMA__.toggleShowroomCustomPanel(false);
            window.__QIMMA__.toggleShowroomStatsPanel(false);
            window.__QIMMA__.setShowroomOrbit(Math.PI * 0.74, 0.16);
        }""", vid)

        m = None
        for _ in range(30):
            m = page.evaluate("() => window.__QIMMA__.measureShowroomCar()")
            if m and m.get("glbLoaded"):
                break
            time.sleep(0.12)
        assert m is not None, f"Failed to measure {vid}"

        glb_name = m.get("glbFile") or expected_glb
        tris = m.get("triangleCount", 0)
        page.evaluate("""([num, glb, ar, tr]) => {
            const el = document.getElementById('car-audit-badge');
            el.innerHTML =
                '<span style="color:#f5c242">' + num + '</span>' +
                '<span style="opacity:.4">|</span>' +
                '<span style="color:#93c5fd">' + glb + '</span>' +
                '<span style="opacity:.4">|</span>' +
                '<span dir="rtl" style="color:#fff">' + ar + '</span>' +
                '<span style="opacity:.4">|</span>' +
                '<span style="color:#86efac">' + tr + '</span>';
        }""", [f"#{idx:02d}", glb_name, m["nameAr"], f"{tris:,} tris"])
        time.sleep(0.12)

        shot_name = f"car_{idx:02d}_{slug}.png"
        shot_path = os.path.join(out_dir, shot_name)
        capture_png(cdp, shot_path)

        h_ok = 0.35 <= m["carScreenHeightRatio"] <= 0.78
        above_bar = m["bottomPx"] <= dom_info["bottomBarTopPx"] + 4.0
        grounded = abs(m["worldMinY"]) <= 0.08
        len_ok = 3.6 <= m["lengthM"] <= 7.0
        glb_ok = bool(m["glbLoaded"])

        if not h_ok: all_height_ok = False
        if not above_bar: all_above_bar = False
        if not grounded: all_grounded = False
        if not len_ok: all_metric_ok = False
        if not glb_ok: all_glb_loaded = False

        rec = {
            "index": idx,
            "id": vid,
            "glbFile": glb_name,
            "nameAr": m["nameAr"],
            "group": item.get("group", ""),
            "triangleCount": tris,
            "screenshot": shot_name,
            "lengthM": m["lengthM"],
            "widthM": m["widthM"],
            "heightM": m["heightM"],
            "worldMinY": m["worldMinY"],
            "topPx": m["topPx"],
            "bottomPx": m["bottomPx"],
            "carScreenHeightRatio": m["carScreenHeightRatio"],
            "orbitDist": m["orbitDist"],
            "glbLoaded": glb_ok,
            "tiresAboveBottomBar": above_bar,
            "passed": h_ok and above_bar and grounded and len_ok and glb_ok,
        }
        cars_manifest.append(rec)
        print(
            f"  [#{idx:02d}] {glb_name:24s} | {m['nameAr']} | tris={tris:6d} | "
            f"L={m['lengthM']}m minY={m['worldMinY']} hRatio={m['carScreenHeightRatio']} "
            f"bot={m['bottomPx']}px/{dom_info['bottomBarTopPx']}px -> {'OK' if rec['passed'] else 'FAIL'}",
            flush=True,
        )

    # Remove badge and run quick live road check (Draco car + traffic drawCalls <= 130)
    page.evaluate("""() => {
        document.getElementById('car-audit-badge')?.remove();
        window.__QIMMA__.closeShowroom(false);
        window.__QIMMA__.setPlayerVehicle('lc_300_new');
        window.__QIMMA__.setWeather('morning');
        window.__QIMMA__.setCamera('chase');
        window.__QIMMA__.setTrafficDensity('light');
        window.__QIMMA__.teleportCheckpoint(1);
    }""")
    time.sleep(0.65)
    page.evaluate("() => window.__QIMMA__.stepPhysics(36, { throttle: 0.78, steer: 0.0 })")
    time.sleep(0.20)
    road_tel = page.evaluate("() => window.__QIMMA__.getTelemetry()")

    gates = {
        "uniqueCatalogCountMatchesDom": len(catalog) == dom_info["domChipCount"] == dom_info["uniqueDomChipIds"] and len(catalog) >= 13,
        "drawersClosedByDefault": dom_info["customClosedByDefault"] and dom_info["statsClosedByDefault"],
        "bottomBarHeightOk": dom_info["bottomBarHeightPx"] <= 105.0,
        "allCarsHeightRatioOk": all_height_ok,
        "allCarsTiresAboveBottomBar": all_above_bar,
        "allCarsGrounded": all_grounded,
        "allCarsMetricLengthOk": all_metric_ok,
        "allCarsGlbLoaded": all_glb_loaded,
        "roadDrawCallsOk": road_tel["drawCalls"] <= 130,
        "zeroConsoleErrors": len(console_errors) == 0,
        "zeroPageErrors": len(page_errors) == 0,
    }

    manifest = {
        "version": "v9.5.2-web",
        "compression": "draco",
        "url": url,
        "viewport": {"width": 915, "height": 412},
        "totalCars": len(cars_manifest),
        "bottomBarHeightPx": dom_info["bottomBarHeightPx"],
        "bottomBarTopPx": dom_info["bottomBarTopPx"],
        "roadCheck": {
            "playerVehicle": road_tel["playerVehicle"],
            "playerVehicleNameAr": road_tel["playerVehicleNameAr"],
            "speedKmh": road_tel["speedKmh"],
            "drawCalls": road_tel["drawCalls"],
            "triangles": road_tel["triangles"],
            "maxAsphaltBounceCm": road_tel["maxAsphaltBounceCm"],
            "playerGlbLoaded": road_tel["playerGlbLoaded"],
        },
        "cars": cars_manifest,
        "consoleErrors": console_errors,
        "pageErrors": page_errors,
        "failedRequests": failed_requests,
        "gates": gates,
        "allGatesPassed": all(gates.values()),
    }

    manifest_path = os.path.join(out_dir, "car_audit_manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    browser.close()
    print("\n=== v9.5.2 CAR AUDIT GATES ===", flush=True)
    for k, v in gates.items():
        print(f"  [{'PASS' if v else 'FAIL'}] {k}", flush=True)
    print(f"Total cars photographed: {len(cars_manifest)} | Road drawCalls: {road_tel['drawCalls']} | All passed: {manifest['allGatesPassed']}", flush=True)
    if not manifest["allGatesPassed"]:
        sys.exit(1)
`;

const res = spawnSync('python3', ['-u', '-c', pyCode, url, outDir], { stdio: 'inherit' });
process.exit(res.status ?? 1);
