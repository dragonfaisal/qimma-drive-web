#!/usr/bin/env python3
"""
QimmaDrive Web v9.6 — Authentic Real-Recorded CC0 / CC-BY Audio Pipeline
========================================================================
- Purges ALL legacy / synthetic / MP3 engine audio files from public/audio/
  (preserves public/audio/custom/ for user overrides).
- Downloads 100% genuine microphone-recorded automotive audio from:
    1) BigSoundBank (CC0 1.0 Public Domain, uncompressed WAV masters)
    2) bazilinskyy/coupled-carla (CC0 / CC BY real vehicle & ambience recordings)
- Extracts steady-state loop windows, aligns EXACT rising zero-crossings,
  applies equal-power cosine loop-seam crossfade, and wraps +-0.08s pad
  so AAC-LC .m4a (44.1 kHz, Mono, 80-96 kbps) loops with ZERO clicks or pops!
- Outputs public/audio/v96_manifest.json with exact loopStart / loopEnd
  timestamps (including 3-stage Attack -> Sustain Loop -> Release for horns)
  and public/audio/CREDITS.md with full source URLs & licenses.
"""

from __future__ import annotations

import json
import math
import os
import shutil
import subprocess
import urllib.request
from pathlib import Path
import numpy as np
import wave

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "tmp_raw_audio"
OUT_ROOT = ROOT / "public" / "audio"
CUSTOM_DIR = OUT_ROOT / "custom"

SR = 44100
PAD_SEC = 0.08  # 80ms pad before loopStart and after loopEnd to defeat AAC frame edge artifacts

# Verified direct open-licensed real recordings
SOURCES = {
    # BigSoundBank CC0 1.0 WAV masters
    "bsb_1145": ("https://bigsoundbank.com/UPLOAD/bwf-en/1145.wav", "BigSoundBank #1145 — Iveco Daily 3.0 HPI Diesel Truck Engine (Idle/Low)", "CC0 1.0", "https://bigsoundbank.com/sound-1145-truck-engine.html"),
    "bsb_1146": ("https://bigsoundbank.com/UPLOAD/bwf-en/1146.wav", "BigSoundBank #1146 — Iveco Daily 3.0 HPI Diesel Small Accelerations", "CC0 1.0", "https://bigsoundbank.com/sound-1146-truck-engine-small-accelerations.html"),
    "bsb_1147": ("https://bigsoundbank.com/UPLOAD/bwf-en/1147.wav", "BigSoundBank #1147 — Iveco Daily 3.0 HPI Diesel High Accelerations", "CC0 1.0", "https://bigsoundbank.com/sound-1147-truck-engine-big-accelerations.html"),
    "bsb_0534": ("https://bigsoundbank.com/UPLOAD/bwf-en/0534.wav", "BigSoundBank #0534 — AC Cobra 427 V8 Engine", "CC0 1.0", "https://bigsoundbank.com/sound-0534-ac-cobra-427-engine.html"),
    "bsb_0600": ("https://bigsoundbank.com/UPLOAD/bwf-en/0600.wav", "BigSoundBank #0600 — Aston Martin V8/V12 Acceleration", "CC0 1.0", "https://bigsoundbank.com/sound-0600-acceleration-aston-martin.html"),
    "bsb_0966": ("https://bigsoundbank.com/UPLOAD/bwf-en/0966.wav", "BigSoundBank #0966 — Peugeot 107 Small Gasoline Engine", "CC0 1.0", "https://bigsoundbank.com/sound-0966-small-gasoline-engine.html"),
    "bsb_0258": ("https://bigsoundbank.com/UPLOAD/bwf-en/0258.wav", "BigSoundBank #0258 — Recent Car Horn #2", "CC0 1.0", "https://bigsoundbank.com/sound-0258-recent-car-horn-2.html"),
    "bsb_2721": ("https://bigsoundbank.com/UPLOAD/bwf-en/2721.wav", "BigSoundBank #2721 — Truck Air Horn", "CC0 1.0", "https://bigsoundbank.com/sound-2721-truck-horn.html"),
    "bsb_2368": ("https://bigsoundbank.com/UPLOAD/bwf-en/2368.wav", "BigSoundBank #2368 — Screeching Tires #1", "CC0 1.0", "https://bigsoundbank.com/sound-2368-screeching-tires-1.html"),
    "bsb_1117": ("https://bigsoundbank.com/UPLOAD/bwf-en/1117.wav", "BigSoundBank #1117 — Gravel Road / Dirt Loop", "CC0 1.0", "https://bigsoundbank.com/sound-1117-gravel-2.html"),
    "bsb_0148": ("https://bigsoundbank.com/UPLOAD/bwf-en/0148.wav", "BigSoundBank #0148 — Vehicle Crash & Glass Shatter", "CC0 1.0", "https://bigsoundbank.com/sound-0148-car-accident.html"),
    "bsb_1524": ("https://bigsoundbank.com/UPLOAD/bwf-en/1524.wav", "BigSoundBank #1524 — Car Door Close #3", "CC0 1.0", "https://bigsoundbank.com/sound-1524-car-door-3.html"),
    "bsb_3103": ("https://bigsoundbank.com/UPLOAD/bwf-en/3103.wav", "BigSoundBank #3103 — Handbrake Lever Ratchet #4", "CC0 1.0", "https://bigsoundbank.com/sound-3103-handbrake-4.html"),
    "bsb_1021": ("https://bigsoundbank.com/UPLOAD/bwf-en/1021.wav", "BigSoundBank #1021 — Turn Signal Blinker #1 (Peugeot 107)", "CC0 1.0", "https://bigsoundbank.com/sound-1021-turn-signal-1.html"),

    # bazilinskyy/coupled-carla (CC0 / CC BY real recordings)
    "cc_diesel_idle": ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/engines/diesel_idle.ogg", "coupled-carla — Renault Master 2.8 dTi Diesel Idle", "CC BY 3.0 / CC0 (see coupled-carla SOURCES.md)", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_diesel_2050": ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/engines/diesel_2050.ogg", "coupled-carla — Renault Master 2.8 dTi Diesel 2050 RPM", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_diesel_3050": ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/engines/diesel_3050.ogg", "coupled-carla — Renault Master 2.8 dTi Diesel 3050 RPM", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_petrol_idle": ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/engines/petrol_idle.ogg", "coupled-carla — Ford Ranger 2000 Petrol Idle", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_petrol_1950": ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/engines/petrol_1950.ogg", "coupled-carla — Ford Ranger 2000 Petrol 1950 RPM", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_petrol_2900": ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/engines/petrol_2900.ogg", "coupled-carla — Ford Ranger 2000 Petrol 2900 RPM", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_horn_bus":    ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/events/horn_bus.ogg", "coupled-carla — Real Bus Horn", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_rain_in_car": ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/ambience/rain_in_car.ogg", "coupled-carla — Cabin Rain Ambience", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_wiper":       ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/events/wiper.ogg", "coupled-carla — Windshield Wiper", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_walla":       ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/ambience/walla.ogg", "coupled-carla — City Street Walla Ambience", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_leaves":      ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/ambience/leaves.ogg", "coupled-carla — Mountain Wind & Leaves Ambience", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
    "cc_crickets":    ("https://raw.githubusercontent.com/bazilinskyy/coupled-carla/main/coupledcarla/data/sounds/ambience/crickets.ogg", "coupled-carla — Night Crickets Ambience", "CC BY 3.0 / CC0", "https://github.com/bazilinskyy/coupled-carla/blob/main/coupledcarla/data/sounds/SOURCES.md"),
}


def download_all() -> dict[str, Path]:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}
    for key, (url, desc, _lic, _page) in SOURCES.items():
        ext = ".ogg" if url.endswith(".ogg") else ".wav"
        dest = RAW_DIR / f"{key}{ext}"
        if not dest.exists() or dest.stat().st_size < 1024:
            urls_to_try = [url]
            if "/bwf-en/" in url:
                urls_to_try.append(url.replace("/bwf-en/", "/m4a/").replace(".wav", ".m4a"))
            data = None
            for u in urls_to_try:
                try:
                    print(f"Downloading {key} <- {u}")
                    req = urllib.request.Request(u, headers={"User-Agent": "QimmaDriveAudioBuilder/9.6"})
                    with urllib.request.urlopen(req, timeout=45) as resp:
                        data = resp.read()
                    if u.endswith(".m4a"):
                        dest = RAW_DIR / f"{key}.m4a"
                    break
                except Exception as exc:
                    print(f"  warn: {u} failed ({exc})")
            if not data or len(data) < 1024:
                raise RuntimeError(f"Download failed for {key}")
            dest.write_bytes(data)
        paths[key] = dest
    return paths


def decode_to_mono_f32(path: Path) -> np.ndarray:
    """Decode any WAV/OGG to 44.1kHz mono float32 in [-1, 1] using ffmpeg."""
    cmd = [
        "ffmpeg", "-v", "error", "-y", "-i", str(path),
        "-ac", "1", "-ar", str(SR), "-f", "f32le", "pipe:1",
    ]
    res = subprocess.run(cmd, capture_output=True, check=True)
    arr = np.frombuffer(res.stdout, dtype=np.float32).copy()
    # Remove DC offset
    if len(arr) > 0:
        arr -= np.mean(arr)
    return arr


def find_rising_zero_crossing(x: np.ndarray, idx: int, search_radius: int = 800) -> int:
    lo = max(1, idx - search_radius)
    hi = min(len(x) - 2, idx + search_radius)
    best = idx
    best_dist = 10**9
    for i in range(lo, hi):
        if x[i - 1] <= 0.0 and x[i] > 0.0:
            d = abs(i - idx)
            if d < best_dist:
                best_dist = d
                best = i
    return best


def rms_profile(x: np.ndarray, win: int = 4410, hop: int = 2205) -> np.ndarray:
    if len(x) < win:
        return np.array([float(np.sqrt(np.mean(x * x) + 1e-12))])
    n = (len(x) - win) // hop + 1
    out = np.empty(n, dtype=np.float32)
    for i in range(n):
        seg = x[i * hop : i * hop + win]
        out[i] = math.sqrt(float(np.mean(seg * seg)) + 1e-12)
    return out


def find_steadiest_window(
    x: np.ndarray,
    dur_sec: float,
    min_start_sec: float = 0.25,
    max_end_sec: float | None = None,
    prefer_loud: bool = False,
) -> tuple[int, int]:
    """Find the most tonally steady continuous window of dur_sec inside x."""
    total_sec = len(x) / SR
    max_end = min(total_sec - 0.15, max_end_sec if max_end_sec is not None else total_sec - 0.15)
    min_start = min(min_start_sec, max(0.0, max_end - dur_sec - 0.05))
    win_n = int(dur_sec * SR)
    if win_n >= len(x) - 200:
        return 0, len(x)

    hop = SR // 8  # 125ms step
    start_lo = int(min_start * SR)
    start_hi = max(start_lo + 1, int(max_end * SR) - win_n)

    best_score = -1e18
    best_s = start_lo
    sub_n = SR // 10  # 100ms chunks for flatness check

    for s in range(start_lo, start_hi, hop):
        seg = x[s : s + win_n]
        chunks = seg[: (len(seg) // sub_n) * sub_n].reshape(-1, sub_n)
        c_rms = np.sqrt(np.mean(chunks * chunks, axis=1) + 1e-12)
        mean_r = float(np.mean(c_rms))
        if mean_r < 0.015:
            continue
        std_rel = float(np.std(c_rms)) / (mean_r + 1e-9)
        # Prefer low variance (steady RPM) + good energy
        score = -std_rel * 2.5 + (math.log(mean_r + 1e-6) * (0.9 if prefer_loud else 0.35))
        if score > best_score:
            best_score = score
            best_s = s
    return best_s, best_s + win_n


def make_seamless_loop(
    x: np.ndarray,
    start_s: int,
    end_s: int,
    xfade_sec: float = 0.09,
    target_rms: float = 0.22,
    hp_hz: float = 28.0,
) -> tuple[np.ndarray, float, float]:
    """
    Create a mathematically click-free equal-power crossfaded zero-crossing loop
    wrapped with +-PAD_SEC from the cyclic loop so AAC encoding never introduces boundary pops.
    Returns (padded_signal, loopStartSec, loopEndSec).
    """
    xfade_n = int(xfade_sec * SR)
    raw = x[start_s:end_s].copy()
    if len(raw) < xfade_n * 4:
        # Repeat if very short
        reps = max(2, int((xfade_n * 5) // max(1, len(raw))) + 1)
        raw = np.tile(raw, reps)

    # Align start and loop period on rising zero-crossings
    s0 = find_rising_zero_crossing(raw, min(800, len(raw) // 10), 600)
    period_target = len(raw) - xfade_n - s0 - 400
    s1 = find_rising_zero_crossing(raw, s0 + max(int(0.45 * SR), period_target), 600)
    period = max(int(0.45 * SR), min(s1 - s0, len(raw) - xfade_n - s0))

    body = raw[s0 : s0 + period].copy()
    tail = raw[s0 + period : s0 + period + xfade_n].copy()
    if len(tail) < xfade_n:
        tail = np.pad(tail, (0, xfade_n - len(tail)))

    # Equal-power cosine crossfade of tail into start of body!
    t = np.linspace(0.0, math.pi * 0.5, xfade_n, dtype=np.float32)
    fade_in = np.sin(t)
    fade_out = np.cos(t)
    body[:xfade_n] = body[:xfade_n] * fade_in + tail * fade_out

    # Normalize to comfortable consistent RMS with soft peak ceiling at 0.88
    cur_rms = math.sqrt(float(np.mean(body * body)) + 1e-12)
    gain = target_rms / max(cur_rms, 1e-5)
    body *= gain
    peak = float(np.max(np.abs(body)))
    if peak > 0.88:
        body *= 0.88 / peak

    # Wrap with +-PAD_SEC cyclic copies so AAC codec edges lie OUTSIDE [loopStart, loopEnd]!
    pad_n = int(PAD_SEC * SR)
    pre = body[-pad_n:]
    post = body[:pad_n]
    padded = np.concatenate([pre, body, post]).astype(np.float32)
    loop_start = PAD_SEC
    loop_end = PAD_SEC + (len(body) / SR)
    return padded, round(loop_start, 4), round(loop_end, 4)


def make_3stage_horn(
    x: np.ndarray,
    active_thresh: float = 0.08,
    max_sustain_sec: float = 0.38,
    target_rms: float = 0.28,
) -> tuple[np.ndarray, float, float]:
    """
    Build a genuine 3-stage horn buffer:
      [0 .. loopStart]       = Real microphone Attack transient
      [loopStart .. loopEnd] = Zero-crossing equal-power crossfaded steady Sustain window
      [loopEnd .. end]       = Tail
    """
    # Find first strong horn blast in recording
    win = 441  # 10ms
    peak_global = float(np.max(np.abs(x)) + 1e-9)
    norm_x = x / peak_global

    # Locate contiguous high-energy horn honk regions
    env = np.convolve(np.abs(norm_x), np.ones(win, dtype=np.float32) / win, mode="same")
    above = env > active_thresh

    # Find longest clean honk segment (>= 0.18s)
    best_seg = (0, min(len(x), int(0.8 * SR)))
    best_len = 0
    i = 0
    n = len(above)
    while i < n:
        if above[i]:
            j = i
            while j < n and above[j]:
                j += 1
            if j - i > best_len:
                best_len = j - i
                best_seg = (i, j)
            i = j
        else:
            i += 1

    seg_s, seg_e = best_seg
    # Start 12ms before horn attack onset
    atk_s = max(0, seg_s - int(0.012 * SR))
    honk_dur = (seg_e - seg_s) / SR

    # Attack window: first ~65ms into steady tone
    atk_len = int(min(0.075, max(0.035, honk_dur * 0.22)) * SR)
    sus_start_raw = find_rising_zero_crossing(x, seg_s + atk_len, 400)
    sus_dur = min(max_sustain_sec, max(0.11, honk_dur * 0.55))
    sus_end_raw = find_rising_zero_crossing(x, min(seg_e - int(0.04 * SR), sus_start_raw + int(sus_dur * SR)), 400)

    if sus_end_raw - sus_start_raw < int(0.07 * SR):
        sus_end_raw = min(len(x) - 1, sus_start_raw + int(0.12 * SR))

    xfade_n = min(int(0.025 * SR), (sus_end_raw - sus_start_raw) // 3)
    attack_part = x[atk_s:sus_start_raw].copy()
    # Micro 4ms fade-in at very start of attack
    fi_n = min(int(0.004 * SR), len(attack_part))
    if fi_n > 1:
        attack_part[:fi_n] *= np.linspace(0.0, 1.0, fi_n, dtype=np.float32)

    sustain = x[sus_start_raw:sus_end_raw].copy()
    tail_src = x[sus_end_raw : min(len(x), sus_end_raw + xfade_n)].copy()
    if len(tail_src) < xfade_n:
        tail_src = np.pad(tail_src, (0, xfade_n - len(tail_src)))

    # Equal-power crossfade sustain loop seam so holding horn NEVER clicks!
    t = np.linspace(0.0, math.pi * 0.5, xfade_n, dtype=np.float32)
    sustain[:xfade_n] = sustain[:xfade_n] * np.sin(t) + tail_src * np.cos(t)

    # Append 60ms release tail
    rel_n = int(0.06 * SR)
    release = sustain[: min(rel_n, len(sustain))].copy()
    release *= np.linspace(1.0, 0.0, len(release), dtype=np.float32)

    out = np.concatenate([attack_part, sustain, release]).astype(np.float32)
    cur_rms = math.sqrt(float(np.mean(sustain * sustain)) + 1e-12)
    out *= target_rms / max(cur_rms, 1e-5)
    pk = float(np.max(np.abs(out)))
    if pk > 0.90:
        out *= 0.90 / pk

    loop_start = len(attack_part) / SR
    loop_end = (len(attack_part) + len(sustain)) / SR
    return out, round(loop_start, 4), round(loop_end, 4)


def trim_oneshot(
    x: np.ndarray,
    start_sec: float,
    dur_sec: float,
    target_peak: float = 0.85,
    fade_out_sec: float = 0.04,
) -> np.ndarray:
    s = max(0, int(start_sec * SR))
    e = min(len(x), s + int(dur_sec * SR))
    seg = x[s:e].copy()
    if len(seg) < 100:
        seg = x[: min(len(x), int(dur_sec * SR))].copy()
    fi = min(int(0.004 * SR), len(seg) // 4)
    fo = min(int(fade_out_sec * SR), len(seg) // 2)
    if fi > 1:
        seg[:fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)
    if fo > 1:
        seg[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)
    pk = float(np.max(np.abs(seg)) + 1e-9)
    seg *= target_peak / pk
    return seg.astype(np.float32)


def write_m4a(samples: np.ndarray, out_path: Path, bitrate: str = "80k", af: str | None = None) -> dict:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_wav = RAW_DIR / f"_tmp_{out_path.stem}.wav"
    pcm16 = np.clip(samples, -1.0, 1.0)
    pcm16 = (pcm16 * 32767.0).astype(np.int16)
    with wave.open(str(tmp_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm16.tobytes())

    cmd = ["ffmpeg", "-v", "error", "-y", "-i", str(tmp_wav)]
    if af:
        cmd += ["-af", af]
    cmd += [
        "-c:a", "aac",
        "-profile:a", "aac_low",
        "-ar", str(SR),
        "-ac", "1",
        "-b:a", bitrate,
        "-movflags", "+faststart",
        str(out_path),
    ]
    subprocess.run(cmd, check=True)
    tmp_wav.unlink(missing_ok=True)

    # Probe exact decoded duration
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(out_path)],
        capture_output=True, text=True, check=True,
    )
    dur = float(probe.stdout.strip() or (len(samples) / SR))
    size_kb = out_path.stat().st_size / 1024.0
    print(f"  [M4A] {out_path.relative_to(ROOT)} | {dur:.2f}s | {size_kb:.1f} KB")
    return {"durationSec": round(dur, 4), "bytes": out_path.stat().st_size}


def purge_old_audio() -> None:
    """Delete ALL legacy / synthetic / MP3 audio files while preserving public/audio/custom/."""
    OUT_ROOT.mkdir(parents=True, exist_ok=True)
    for item in list(OUT_ROOT.iterdir()):
        if item.name == "custom":
            continue
        if item.is_dir():
            shutil.rmtree(item)
        else:
            item.unlink()
    print("Purged ALL legacy/synthetic audio files from public/audio/ (preserved custom/).")


def build_all() -> None:
    raw_paths = download_all()
    purge_old_audio()

    manifest: dict[str, dict] = {}

    def register_loop(key: str, rel_path: str, sig: np.ndarray, ls: float, le: float, bitrate: str = "80k", af: str | None = None):
        info = write_m4a(sig, OUT_ROOT / rel_path, bitrate=bitrate, af=af)
        manifest[key] = {
            "url": f"./audio/{rel_path}",
            "loop": True,
            "loopStart": ls,
            "loopEnd": min(le, round(info["durationSec"] - 0.03, 4)),
            "durationSec": info["durationSec"],
            "bytes": info["bytes"],
        }

    def register_sfx(key: str, rel_path: str, sig: np.ndarray, bitrate: str = "96k", af: str | None = None):
        info = write_m4a(sig, OUT_ROOT / rel_path, bitrate=bitrate, af=af)
        manifest[key] = {
            "url": f"./audio/{rel_path}",
            "loop": False,
            "durationSec": info["durationSec"],
            "bytes": info["bytes"],
        }

    # =========================================================================
    # CLASS 1: diesel_pickup_truck (Iveco Daily 3.0 HPI Diesel — BigSoundBank)
    # =========================================================================
    print("\n--- Class 1: diesel_pickup_truck (Iveco Daily 3.0 HPI Diesel) ---")
    d_idle_raw = decode_to_mono_f32(raw_paths["bsb_1145"])
    s, e = find_steadiest_window(d_idle_raw, 2.8, min_start_sec=3.0, max_end_sec=26.0)
    sig, ls, le = make_seamless_loop(d_idle_raw, s, e, xfade_sec=0.10, target_rms=0.22)
    register_loop("diesel_pickup_idle", "engines/diesel_pickup_idle.m4a", sig, ls, le, "80k", "highpass=f=32")

    d_mid_raw = decode_to_mono_f32(raw_paths["bsb_1146"])
    s, e = find_steadiest_window(d_mid_raw, 2.4, min_start_sec=2.0, prefer_loud=True)
    sig, ls, le = make_seamless_loop(d_mid_raw, s, e, xfade_sec=0.09, target_rms=0.23)
    register_loop("diesel_pickup_mid", "engines/diesel_pickup_mid.m4a", sig, ls, le, "80k", "highpass=f=35")

    d_high_raw = decode_to_mono_f32(raw_paths["bsb_1147"])
    s, e = find_steadiest_window(d_high_raw, 2.0, min_start_sec=1.5, prefer_loud=True)
    sig, ls, le = make_seamless_loop(d_high_raw, s, e, xfade_sec=0.08, target_rms=0.24)
    register_loop("diesel_pickup_high", "engines/diesel_pickup_high.m4a", sig, ls, le, "80k", "highpass=f=38")

    # =========================================================================
    # CLASS 2: bus_van_diesel (Renault Master 2.8 dTi — coupled-carla)
    # =========================================================================
    print("\n--- Class 2: bus_van_diesel (Renault Master 2.8 dTi) ---")
    for name, src_key in [
        ("bus_van_idle", "cc_diesel_idle"),
        ("bus_van_mid",  "cc_diesel_2050"),
        ("bus_van_high", "cc_diesel_3050"),
    ]:
        arr = decode_to_mono_f32(raw_paths[src_key])
        dur = min(2.4, max(0.9, len(arr) / SR - 0.15))
        s, e = find_steadiest_window(arr, dur, min_start_sec=0.08)
        sig, ls, le = make_seamless_loop(arr, s, e, xfade_sec=0.08, target_rms=0.22)
        register_loop(name, f"engines/{name}.m4a", sig, ls, le, "80k", "highpass=f=32")

    # =========================================================================
    # CLASS 3: sedan_petrol_4cyl (Ford Ranger Petrol + Peugeot 107)
    # =========================================================================
    print("\n--- Class 3: sedan_petrol_4cyl (Ford Petrol + Peugeot 107) ---")
    for name, src_key in [
        ("sedan_petrol_idle", "cc_petrol_idle"),
        ("sedan_petrol_mid",  "cc_petrol_1950"),
        ("sedan_petrol_high", "cc_petrol_2900"),
    ]:
        arr = decode_to_mono_f32(raw_paths[src_key])
        dur = min(2.4, max(0.9, len(arr) / SR - 0.15))
        s, e = find_steadiest_window(arr, dur, min_start_sec=0.08)
        sig, ls, le = make_seamless_loop(arr, s, e, xfade_sec=0.08, target_rms=0.21)
        register_loop(name, f"engines/{name}.m4a", sig, ls, le, "80k", "highpass=f=35")

    # =========================================================================
    # CLASS 4: v8_luxury_sport (AC Cobra 427 V8 + Aston Martin — BigSoundBank)
    # =========================================================================
    print("\n--- Class 4: v8_luxury_sport (AC Cobra 427 V8 & Aston Martin) ---")
    v8_raw = decode_to_mono_f32(raw_paths["bsb_0534"])
    # Idle rumble from quieter steady section of Cobra V8
    v8_len_s = len(v8_raw) / SR
    s_i, e_i = find_steadiest_window(v8_raw, min(2.2, v8_len_s * 0.35), min_start_sec=1.0, max_end_sec=min(v8_len_s - 0.5, 10.0), prefer_loud=False)
    sig, ls, le = make_seamless_loop(v8_raw, s_i, e_i, xfade_sec=0.09, target_rms=0.22)
    register_loop("v8_sport_idle", "engines/v8_sport_idle.m4a", sig, ls, le, "80k", "highpass=f=30,lowpass=f=2200")

    # Mid growl from fuller rev section of Cobra V8
    s_m, e_m = find_steadiest_window(v8_raw, min(2.0, v8_len_s * 0.35), min_start_sec=min(2.0, v8_len_s * 0.25), prefer_loud=True)
    sig, ls, le = make_seamless_loop(v8_raw, s_m, e_m, xfade_sec=0.09, target_rms=0.23)
    register_loop("v8_sport_mid", "engines/v8_sport_mid.m4a", sig, ls, le, "80k", "highpass=f=34")

    # High roar from Aston Martin acceleration
    v8_hi_raw = decode_to_mono_f32(raw_paths["bsb_0600"])
    v8_hi_dur = min(1.8, max(0.85, len(v8_hi_raw) / SR * 0.42))
    s_h, e_h = find_steadiest_window(v8_hi_raw, v8_hi_dur, min_start_sec=0.4, prefer_loud=True)
    sig, ls, le = make_seamless_loop(v8_hi_raw, s_h, e_h, xfade_sec=0.08, target_rms=0.24)
    register_loop("v8_sport_high", "engines/v8_sport_high.m4a", sig, ls, le, "80k", "highpass=f=40")

    # =========================================================================
    # 3-STAGE HORNS (Real Attack + Zero-Crossing Sustain Loop + Release)
    # =========================================================================
    print("\n--- 3-Stage Horns (Attack + Zero-Crossing Sustain + Release) ---")
    for name, src_key, max_sus in [
        ("horn_car",   "bsb_0258",    0.34),
        ("horn_bus",   "cc_horn_bus", 0.48),
        ("horn_truck", "bsb_2721",    0.45),
    ]:
        arr = decode_to_mono_f32(raw_paths[src_key])
        sig, ls, le = make_3stage_horn(arr, active_thresh=0.09, max_sustain_sec=max_sus, target_rms=0.28)
        info = write_m4a(sig, OUT_ROOT / f"events/{name}.m4a", bitrate="96k", af="highpass=f=80")
        manifest[name] = {
            "url": f"./audio/events/{name}.m4a",
            "loop": True,
            "loopStart": ls,
            "loopEnd": min(le, round(info["durationSec"] - 0.04, 4)),
            "durationSec": info["durationSec"],
            "bytes": info["bytes"],
        }

    # =========================================================================
    # ROAD / GRAVEL / TIRE SCREECH CONTINUOUS LOOPS
    # =========================================================================
    print("\n--- Tire Screech & Off-Road Gravel Loops ---")
    tire_raw = decode_to_mono_f32(raw_paths["bsb_2368"])
    tire_dur = min(1.8, max(0.75, len(tire_raw) / SR * 0.48))
    s, e = find_steadiest_window(tire_raw, tire_dur, min_start_sec=0.15, prefer_loud=True)
    sig, ls, le = make_seamless_loop(tire_raw, s, e, xfade_sec=0.07, target_rms=0.20)
    register_loop("tire_screech", "loops/tire_screech.m4a", sig, ls, le, "80k", "highpass=f=320,lowpass=f=4800")

    gravel_raw = decode_to_mono_f32(raw_paths["bsb_1117"])
    s, e = find_steadiest_window(gravel_raw, 3.2, min_start_sec=3.0, prefer_loud=False)
    sig, ls, le = make_seamless_loop(gravel_raw, s, e, xfade_sec=0.12, target_rms=0.21)
    register_loop("gravel_offroad", "loops/gravel_offroad.m4a", sig, ls, le, "80k", "highpass=f=90,lowpass=f=4200")

    # =========================================================================
    # FOLEY & CRASH ONE-SHOTS (BigSoundBank CC0 1.0)
    # =========================================================================
    print("\n--- Foley & Multi-Tier Crash SFX ---")
    crash_raw = decode_to_mono_f32(raw_paths["bsb_0148"])
    # Find loudest impact transient
    impact_idx = int(np.argmax(np.abs(crash_raw)))
    imp_sec = max(0.0, impact_idx / SR - 0.015)
    # Tier 1 Light thud (short warm low-passed graze)
    register_sfx("crash_light", "events/crash_light.m4a", trim_oneshot(crash_raw, imp_sec, 0.28, 0.72, 0.08), "96k", "lowpass=f=1100")
    # Tier 2 Medium crunch
    register_sfx("crash_medium", "events/crash_medium.m4a", trim_oneshot(crash_raw, imp_sec, 0.55, 0.84, 0.12), "96k", "lowpass=f=2400")
    # Tier 3 Heavy impact + glass shatter
    register_sfx("crash_heavy", "events/crash_heavy.m4a", trim_oneshot(crash_raw, imp_sec, 0.95, 0.90, 0.18), "96k", "lowpass=f=3800")
    # Glass shatter tail layer
    register_sfx("crash_glass", "events/crash_glass.m4a", trim_oneshot(crash_raw, imp_sec + 0.12, 0.80, 0.78, 0.16), "96k", "highpass=f=1400")

    door_raw = decode_to_mono_f32(raw_paths["bsb_1524"])
    d_idx = int(np.argmax(np.abs(door_raw)))
    register_sfx("door_close", "events/door_close.m4a", trim_oneshot(door_raw, max(0.0, d_idx / SR - 0.04), 0.45, 0.82, 0.06), "96k")

    hb_raw = decode_to_mono_f32(raw_paths["bsb_3103"])
    h_idx = int(np.argmax(np.abs(hb_raw)))
    register_sfx("handbrake", "events/handbrake.m4a", trim_oneshot(hb_raw, max(0.0, h_idx / SR - 0.08), 0.52, 0.78, 0.06), "96k")

    blink_raw = decode_to_mono_f32(raw_paths["bsb_1021"])
    b_idx = int(np.argmax(np.abs(blink_raw)))
    register_sfx("blinker", "events/blinker.m4a", trim_oneshot(blink_raw, max(0.0, b_idx / SR - 0.015), 0.22, 0.70, 0.03), "80k")

    wiper_raw = decode_to_mono_f32(raw_paths["cc_wiper"])
    s, e = find_steadiest_window(wiper_raw, min(2.4, len(wiper_raw) / SR - 0.1), min_start_sec=0.05)
    sig, ls, le = make_seamless_loop(wiper_raw, s, e, xfade_sec=0.08, target_rms=0.18)
    register_loop("wiper", "events/wiper.m4a", sig, ls, le, "64k")

    # =========================================================================
    # LIVING WORLD AMBIENCE (coupled-carla)
    # =========================================================================
    print("\n--- Living World Ambience Loops ---")
    for name, src_key, dur_req in [
        ("rain_in_car", "cc_rain_in_car", 4.0),
        ("walla",       "cc_walla",       4.0),
        ("leaves",      "cc_leaves",      4.0),
        ("crickets",    "cc_crickets",    4.0),
    ]:
        arr = decode_to_mono_f32(raw_paths[src_key])
        dur = min(dur_req, max(1.5, len(arr) / SR - 0.2))
        s, e = find_steadiest_window(arr, dur, min_start_sec=0.2)
        sig, ls, le = make_seamless_loop(arr, s, e, xfade_sec=0.12, target_rms=0.18)
        register_loop(name, f"ambience/{name}.m4a", sig, ls, le, "64k")

    # Write manifest
    manifest_path = OUT_ROOT / "v96_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    total_kb = sum(v["bytes"] for v in manifest.values()) / 1024.0
    print(f"\nWrote {manifest_path.relative_to(ROOT)} ({len(manifest)} AAC-LC .m4a tracks, total {total_kb:.1f} KB)")

    # Write CREDITS.md
    credits_lines = [
        "# QimmaDrive Web v9.6 — Authentic Recorded Audio Credits & Licenses",
        "",
        "All audio assets in `public/audio/` are 100% genuine microphone-recorded sounds converted to",
        "zero-crossing AAC-LC `.m4a` (`44.1 kHz`, Mono, `64–96 kbps`). ZERO oscillators (`createOscillator = 0`)",
        "and ZERO synthetic/procedural waveforms are used anywhere in the project.",
        "",
        "## Primary Sources",
        "",
        "| ID | Description | License | Source URL |",
        "|---|---|---|---|",
    ]
    for k, (_url, desc, lic, page) in SOURCES.items():
        credits_lines.append(f"| `{k}` | {desc} | {lic} | {page} |")
    credits_lines += [
        "",
        "## Engine Class Mapping (Lazy-Loaded On Demand)",
        "",
        "1. `diesel_pickup_truck`: Iveco Daily 3.0 HPI Diesel (`BigSoundBank #1145 / #1146 / #1147` — CC0 1.0)",
        "2. `bus_van_diesel`: Renault Master 2.8 dTi Turbo Diesel (`coupled-carla` — CC BY 3.0 / CC0)",
        "3. `sedan_petrol_4cyl`: Ford Ranger 2000 Petrol (`coupled-carla` — CC BY 3.0 / CC0)",
        "4. `v8_luxury_sport`: AC Cobra 427 V8 & Aston Martin (`BigSoundBank #0534 / #0600` — CC0 1.0)",
        "",
        "## Custom User Audio Override",
        "",
        "Place any custom `.m4a`, `.ogg`, or `.wav` file inside `public/audio/custom/` and list its filename",
        "in `public/audio/custom/manifest.json` to override any track without modifying code.",
        "",
    ]
    (OUT_ROOT / "CREDITS.md").write_text("\n".join(credits_lines), encoding="utf-8")
    print("Wrote public/audio/CREDITS.md")


if __name__ == "__main__":
    build_all()
