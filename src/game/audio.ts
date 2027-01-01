/**
 * QimmaDrive Web v6 (Sprint D) — Authentic Multi-Layer Real-Recorded Audio Engine.
 *
 * STRICT RULES:
 * - ZERO oscillator synthesis (NO Web Audio oscillators, NO generated waveforms or noise!)
 * - 100% genuine real-recorded open-source automotive recordings (Rigs of Rods, Speed Dreams, Freesound CC0)
 * - 3-Layer Crossfaded RPM Engine (engine_idle + engine_mid + engine_high) with warm Cabin Low-Pass Filter
 * - Realistic 5-Speed Gear-Shift RPM Curve (smooth dip on D1->D2->D3->D4->D5 upshifts, narrow 0.88x..1.25x pitch)
 * - Vehicle-class timbre adaptation (deeper Shas/Tankers, lighter Dababs)
 * - DynamicsCompressorNode + Calm Master Gain (0.30) + 3-Bus Mixer (Engine / SFX / Weather)
 * - Crash thud with >= 0.75s cooldown, Brake strictly silent under 65 km/h, Custom override slot in public/audio/custom/
 */

export type AudioTrackKey =
  | 'engine_idle'
  | 'engine_mid'
  | 'engine_high'
  | 'horn'
  | 'crash'
  | 'brake'
  | 'rain';

export interface AudioMixerSettings {
  engine: number; // 0..1
  sfx: number;    // 0..1
  weather: number; // 0..1
  muted: boolean;
}

export interface AudioTrackStatus {
  key: AudioTrackKey;
  url: string;
  loaded: boolean;
  httpStatus: number;
  byteLength: number;
  durationSec: number;
  sampleRate: number;
  isCustom: boolean;
}

interface EngineLayerNodes {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

const DEFAULT_AUDIO_URLS: Record<AudioTrackKey, string> = {
  engine_idle: './audio/engine_idle.mp3',
  engine_mid: './audio/engine_mid.mp3',
  engine_high: './audio/engine_high.mp3',
  horn: './audio/horn.mp3',
  crash: './audio/crash.mp3',
  brake: './audio/brake.mp3',
  rain: './audio/rain.mp3',
};

const ALL_TRACK_KEYS: AudioTrackKey[] = [
  'engine_idle',
  'engine_mid',
  'engine_high',
  'horn',
  'crash',
  'brake',
  'rain',
];

const MIXER_STORAGE_KEY = 'qimmadrive_audio_mixer_v6';

export class RealAudioEngine {
  private ctx: AudioContext | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private engineBusGain: GainNode | null = null;
  private sfxBusGain: GainNode | null = null;
  private weatherBusGain: GainNode | null = null;
  private cabinFilter: BiquadFilterNode | null = null;

  private rawBuffers = new Map<AudioTrackKey, ArrayBuffer>();
  private decodedBuffers = new Map<AudioTrackKey, AudioBuffer>();
  private trackStats = new Map<AudioTrackKey, AudioTrackStatus>();
  private fetchPromise: Promise<void>;

  // 3-Layer Engine Nodes
  private idleLayer: EngineLayerNodes | null = null;
  private midLayer: EngineLayerNodes | null = null;
  private highLayer: EngineLayerNodes | null = null;

  // Looping SFX & Ambient
  private brakeSource: AudioBufferSourceNode | null = null;
  private brakeGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;

  // Horn One-Shot / Hold Control
  private hornSource: AudioBufferSourceNode | null = null;
  private hornGain: GainNode | null = null;

  private hornActive = false;
  private rainWanted = false;
  private unlocked = false;
  private decodedReady = false;

  // Gear-shift RPM smoothing & Crash cooldown
  private smoothedRpm = 0.16;
  private lastGearIndex = 1;
  private shiftDipTimer = 0;
  private lastCrashAtMs = 0;
  private readonly CRASH_COOLDOWN_MS = 750; // Strict >= 0.7s anti-spam cooldown!

  // Vehicle class tonal character (subtle, natural)
  private vehiclePitchBias = 0.94; // Default Shas 79: slightly deeper, calmer tone
  private vehicleCutoffBias = -90;

  // Calm, comfortable default Master Gain (0.30) preventing mobile speaker clipping
  private readonly MASTER_VOLUME = 0.30;

  mixer: AudioMixerSettings = {
    engine: 0.78,
    sfx: 0.82,
    weather: 0.75,
    muted: false,
  };

  get muted(): boolean {
    return this.mixer.muted;
  }

  constructor() {
    this.loadSavedMixer();
    this.fetchPromise = this.prefetchAllAudioFiles();
  }

  private loadSavedMixer(): void {
    try {
      const raw = localStorage.getItem(MIXER_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<AudioMixerSettings>;
      if (typeof parsed.engine === 'number') this.mixer.engine = Math.max(0, Math.min(1, parsed.engine));
      if (typeof parsed.sfx === 'number') this.mixer.sfx = Math.max(0, Math.min(1, parsed.sfx));
      if (typeof parsed.weather === 'number') this.mixer.weather = Math.max(0, Math.min(1, parsed.weather));
      if (typeof parsed.muted === 'boolean') this.mixer.muted = parsed.muted;
    } catch {
      // ignore storage errors
    }
  }

  private saveMixer(): void {
    try {
      localStorage.setItem(MIXER_STORAGE_KEY, JSON.stringify(this.mixer));
    } catch {
      // ignore
    }
  }

  /**
   * Prefetches optional custom overrides from public/audio/custom/manifest.json,
   * then fetches all 7 genuine recorded audio tracks cleanly!
   */
  private async prefetchAllAudioFiles(): Promise<void> {
    const customMap = new Map<AudioTrackKey, string>();
    try {
      const resp = await fetch('./audio/custom/manifest.json');
      if (resp.ok) {
        const list = (await resp.json()) as unknown;
        if (Array.isArray(list)) {
          for (const entry of list) {
            if (typeof entry !== 'string') continue;
            const stem = entry.replace(/\.(mp3|ogg|wav)$/i, '') as AudioTrackKey;
            if (ALL_TRACK_KEYS.includes(stem)) {
              customMap.set(stem, `./audio/custom/${entry}`);
            }
          }
        }
      }
    } catch {
      // Optional custom override manifest
    }

    await Promise.all(
      ALL_TRACK_KEYS.map(async (key) => {
        const customUrl = customMap.get(key);
        const url = customUrl ?? DEFAULT_AUDIO_URLS[key];
        const status: AudioTrackStatus = {
          key,
          url,
          loaded: false,
          httpStatus: 0,
          byteLength: 0,
          durationSec: 0,
          sampleRate: 0,
          isCustom: Boolean(customUrl),
        };
        try {
          let resp = await fetch(url);
          if (!resp.ok && customUrl) {
            // Fallback to built-in track if custom file missing
            resp = await fetch(DEFAULT_AUDIO_URLS[key]);
            status.url = DEFAULT_AUDIO_URLS[key];
            status.isCustom = false;
          }
          status.httpStatus = resp.status;
          if (resp.ok) {
            const ab = await resp.arrayBuffer();
            status.byteLength = ab.byteLength;
            status.loaded = ab.byteLength > 0;
            this.rawBuffers.set(key, ab);
          }
        } catch {
          // Graceful offline fallback
        }
        this.trackStats.set(key, status);
      })
    );
  }

  getLoadedTracks(): AudioTrackKey[] {
    return [...this.rawBuffers.keys()];
  }

  getAudioAudit(): {
    masterDefaultGain: number;
    mixer: AudioMixerSettings;
    crashCooldownMs: number;
    brakeThresholdKmh: number;
    tracks: AudioTrackStatus[];
  } {
    return {
      masterDefaultGain: this.MASTER_VOLUME,
      mixer: { ...this.mixer },
      crashCooldownMs: this.CRASH_COOLDOWN_MS,
      brakeThresholdKmh: 65,
      tracks: ALL_TRACK_KEYS.map(
        (k) =>
          this.trackStats.get(k) ?? {
            key: k,
            url: DEFAULT_AUDIO_URLS[k],
            loaded: false,
            httpStatus: 0,
            byteLength: 0,
            durationSec: 0,
            sampleRate: 0,
            isCustom: false,
          }
      ),
    };
  }

  /** Adapts subtle pitch/warmth naturally to vehicle weight & category (Shas/Tanker deeper, Dabab lighter) */
  setVehicleProfile(category: number, massKg: number): void {
    if (category === 4 || massKg >= 2800) {
      this.vehiclePitchBias = 0.89; // Heavy Water Tankers / Trucks / Coaster: deep calm diesel tone
      this.vehicleCutoffBias = -140;
    } else if (massKg >= 1950) {
      this.vehiclePitchBias = 0.94; // Shas / Land Cruiser / HiAce: warm sturdy tone
      this.vehicleCutoffBias = -85;
    } else if (massKg <= 1150) {
      this.vehiclePitchBias = 1.05; // Dabab / Yaris / Accent: lighter compact tone
      this.vehicleCutoffBias = 70;
    } else {
      this.vehiclePitchBias = 1.0; // Sedans / Hilux: balanced tone
      this.vehicleCutoffBias = 0;
    }
  }

  unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.unlocked = true;

    // 1. DynamicsCompressorNode Limiter (prevents any distortion/clipping on mobile speakers!)
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -20;
    this.limiter.knee.value = 24;
    this.limiter.ratio.value = 10;
    this.limiter.attack.value = 0.005;
    this.limiter.release.value = 0.16;
    this.limiter.connect(this.ctx.destination);

    // 2. Calm Master Gain (0.30 default)
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.mixer.muted ? 0 : this.MASTER_VOLUME;
    this.masterGain.connect(this.limiter);

    // 3. Three Independent Mixer Buses (Engine / SFX / Weather)
    this.engineBusGain = this.ctx.createGain();
    this.engineBusGain.gain.value = this.mixer.engine;
    this.engineBusGain.connect(this.masterGain);

    this.sfxBusGain = this.ctx.createGain();
    this.sfxBusGain.gain.value = this.mixer.sfx;
    this.sfxBusGain.connect(this.masterGain);

    this.weatherBusGain = this.ctx.createGain();
    this.weatherBusGain.gain.value = this.mixer.weather;
    this.weatherBusGain.connect(this.masterGain);

    // 4. Warm Interior Cabin Low-Pass Filter for Engine Layers (removes harsh buzz, simulates cabin acoustics!)
    this.cabinFilter = this.ctx.createBiquadFilter();
    this.cabinFilter.type = 'lowpass';
    this.cabinFilter.frequency.value = 460;
    this.cabinFilter.Q.value = 0.55;
    this.cabinFilter.connect(this.engineBusGain);

    this.decodeAndStartLoops();
  }

  private createGaplessLoop(buf: AudioBuffer, initialGain: number, dest: AudioNode): EngineLayerNodes {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = initialGain;
    gain.connect(dest);

    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    // Trim MP3 26ms encoder frame padding cleanly for 100% click-free seamless looping!
    const pad = Math.min(0.045, buf.duration * 0.08);
    source.loopStart = pad;
    source.loopEnd = Math.max(pad + 0.15, buf.duration - pad);
    source.playbackRate.value = 0.94;
    source.connect(gain);
    source.start(0, pad);

    return { source, gain };
  }

  private async decodeAndStartLoops(): Promise<void> {
    await this.fetchPromise;
    if (!this.ctx || !this.cabinFilter || !this.sfxBusGain || !this.weatherBusGain) return;

    for (const [key, raw] of this.rawBuffers.entries()) {
      try {
        const decoded = await this.ctx.decodeAudioData(raw.slice(0));
        this.decodedBuffers.set(key, decoded);
        const st = this.trackStats.get(key);
        if (st) {
          st.durationSec = Number(decoded.duration.toFixed(3));
          st.sampleRate = decoded.sampleRate;
        }
      } catch {
        // Ignore decode failure on restricted headless audio devices
      }
    }
    this.decodedReady = true;

    // Start 3-Layer Multi-RPM Real Engine Stack (Idle + Mid + High -> Warm Cabin Low-Pass)
    const idleBuf = this.decodedBuffers.get('engine_idle');
    const midBuf = this.decodedBuffers.get('engine_mid');
    const highBuf = this.decodedBuffers.get('engine_high');

    if (idleBuf) this.idleLayer = this.createGaplessLoop(idleBuf, 0.22, this.cabinFilter);
    if (midBuf) this.midLayer = this.createGaplessLoop(midBuf, 0.0001, this.cabinFilter);
    if (highBuf) this.highLayer = this.createGaplessLoop(highBuf, 0.0001, this.cabinFilter);

    // Soft Real Tire Scrub Brake Loop (strictly silent under 65 km/h!)
    const brkBuf = this.decodedBuffers.get('brake');
    if (brkBuf) {
      const brkFilter = this.ctx.createBiquadFilter();
      brkFilter.type = 'lowpass';
      brkFilter.frequency.value = 680;
      brkFilter.Q.value = 0.5;
      brkFilter.connect(this.sfxBusGain);

      const brkNode = this.createGaplessLoop(brkBuf, 0.0001, brkFilter);
      this.brakeSource = brkNode.source;
      this.brakeGain = brkNode.gain;
    }

    // Soft Real Rainfall Loop (strictly active ONLY in Rain weather!)
    const rainBuf = this.decodedBuffers.get('rain');
    if (rainBuf) {
      const rainFilter = this.ctx.createBiquadFilter();
      rainFilter.type = 'lowpass';
      rainFilter.frequency.value = 1850;
      rainFilter.Q.value = 0.45;
      rainFilter.connect(this.weatherBusGain);

      const rainNode = this.createGaplessLoop(rainBuf, this.rainWanted ? 0.20 : 0.0001, rainFilter);
      this.rainSource = rainNode.source;
      this.rainGain = rainNode.gain;
    }
  }

  // =========================================================================
  // MIXER CONTROLS (Engine / SFX / Weather / Mute All)
  // =========================================================================
  setChannelVolume(channel: 'engine' | 'sfx' | 'weather', value: number): void {
    const v = Math.max(0, Math.min(1, value));
    this.mixer[channel] = v;
    this.saveMixer();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (channel === 'engine' && this.engineBusGain) {
      this.engineBusGain.gain.setTargetAtTime(v, now, 0.05);
    } else if (channel === 'sfx' && this.sfxBusGain) {
      this.sfxBusGain.gain.setTargetAtTime(v, now, 0.05);
    } else if (channel === 'weather' && this.weatherBusGain) {
      this.weatherBusGain.gain.setTargetAtTime(v, now, 0.05);
    }
  }

  setMuted(muted: boolean): boolean {
    this.mixer.muted = muted;
    this.saveMixer();
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.MASTER_VOLUME, this.ctx.currentTime, 0.04);
    }
    return this.mixer.muted;
  }

  toggleMute(): boolean {
    return this.setMuted(!this.mixer.muted);
  }

  // =========================================================================
  // MULTI-LAYER 3-TRACK RPM CROSSFADE + REAL 5-SPEED GEAR-SHIFT CURVE
  // =========================================================================
  updateEngine(rpmNorm: number, throttle: number, speedKmh: number, gearLabel = 'D1'): void {
    if (!this.ctx || !this.cabinFilter || !this.decodedReady) return;
    const now = this.ctx.currentTime;

    // Detect upshift (D1->D2->D3->D4->D5) to trigger realistic gentle RPM drop on gear shift!
    const gearNum = gearLabel.startsWith('D') ? Number(gearLabel.slice(1)) || 1 : 1;
    if (gearNum > this.lastGearIndex && speedKmh > 18) {
      this.shiftDipTimer = 0.24; // brief 240ms smooth RPM drop on upshift
    }
    this.lastGearIndex = gearNum;
    if (this.shiftDipTimer > 0) {
      this.shiftDipTimer = Math.max(0, this.shiftDipTimer - 0.016);
    }

    // Target in-gear RPM (dips naturally during gear shift instead of continuous rising whine!)
    const rawRpm = Math.max(0.10, Math.min(1.0, rpmNorm));
    const shiftFactor = this.shiftDipTimer > 0 ? 0.72 : 1.0;
    const targetRpm = Math.max(0.10, rawRpm * shiftFactor);
    const lerpRate = targetRpm < this.smoothedRpm ? 0.09 : 0.14;
    this.smoothedRpm += (targetRpm - this.smoothedRpm) * lerpRate;

    const kmh = Math.max(0, speedKmh);
    const rpm = this.smoothedRpm;

    // Smooth 3-Layer Crossfade Weights based on speed & load:
    //   Idle: 0..28 km/h (fades smoothly out by 42 km/h)
    //   Mid:  14..85 km/h (peaks naturally in 25..75 km/h cruising zone)
    //   High: 60+ km/h or heavy throttle climb (peaks above 75 km/h)
    const wIdle = Math.max(0, Math.min(1, 1 - (kmh - 8) / 34));
    const midIn = Math.max(0, Math.min(1, (kmh - 6) / 22));
    const midOut = Math.max(0, Math.min(1, 1 - (kmh - 72) / 36));
    const wMid = midIn * midOut;
    const wHighSpeed = Math.max(0, Math.min(1, (kmh - 58) / 32));
    const wHighLoad = throttle > 0.7 && kmh > 38 ? 0.28 : 0;
    const wHigh = Math.min(1, Math.max(wHighSpeed, wHighLoad));

    // Equal-power normalization so total volume stays silky steady across transitions!
    const norm = Math.sqrt(wIdle * wIdle + wMid * wMid + wHigh * wHigh) || 1;
    const baseLevel = 0.20 + throttle * 0.13 + Math.min(0.08, (kmh / 130) * 0.08);

    // Strictly bounded natural pitch range per layer: 0.88x .. 1.25x!
    const clampPitch = (v: number) => Math.max(0.88, Math.min(1.25, v * this.vehiclePitchBias));

    if (this.idleLayer) {
      const idleGain = Math.max(0.0001, (wIdle / norm) * baseLevel * 0.85);
      const idleRate = clampPitch(0.90 + rpm * 0.22 + throttle * 0.05);
      this.idleLayer.gain.gain.setTargetAtTime(idleGain, now, 0.12);
      this.idleLayer.source.playbackRate.setTargetAtTime(idleRate, now, 0.12);
    }

    if (this.midLayer) {
      const midGain = Math.max(0.0001, (wMid / norm) * baseLevel * 0.92);
      const midRate = clampPitch(0.90 + rpm * 0.30);
      this.midLayer.gain.gain.setTargetAtTime(midGain, now, 0.12);
      this.midLayer.source.playbackRate.setTargetAtTime(midRate, now, 0.12);
    }

    if (this.highLayer) {
      const highGain = Math.max(0.0001, (wHigh / norm) * baseLevel * 0.95);
      const highRate = clampPitch(0.92 + rpm * 0.32);
      this.highLayer.gain.gain.setTargetAtTime(highGain, now, 0.14);
      this.highLayer.source.playbackRate.setTargetAtTime(highRate, now, 0.14);
    }

    // Warm interior cabin Low-Pass Filter opens gently with throttle & speed (zero harsh high buzz!)
    const cutoff = Math.max(
      340,
      Math.min(1250, 440 + throttle * 320 + Math.min(1, kmh / 120) * 340 + this.vehicleCutoffBias)
    );
    this.cabinFilter.frequency.setTargetAtTime(cutoff, now, 0.14);
  }

  /**
   * STRICT RULE: Completely silent below 65 km/h!
   * Very gentle real tire scrub ONLY on hard sudden braking >= 65 km/h.
   */
  updateBrake(intensity: number, speedKmh: number): void {
    if (!this.ctx || !this.brakeGain) return;
    const active = speedKmh >= 65 && intensity > 0.5 ? intensity : 0;
    const target = active > 0 ? Math.min(0.14, active * 0.14) : 0.0001;
    this.brakeGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
  }

  /**
   * Genuine short dull crash thud with strict >= 0.75s cooldown so wall grazing NEVER spams!
   */
  playCrash(impactSpeedKmh: number): void {
    if (!this.ctx || !this.sfxBusGain || !this.decodedReady) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCrashAtMs < this.CRASH_COOLDOWN_MS) return;
    const crashBuf = this.decodedBuffers.get('crash');
    if (!crashBuf) return;

    this.lastCrashAtMs = nowMs;
    const now = this.ctx.currentTime;
    const strength = Math.max(0.28, Math.min(0.85, impactSpeedKmh / 75));

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 920; // Warm muffled cabin thud, never harsh metal screech

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(strength * 0.42, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + Math.min(0.55, crashBuf.duration));

    const src = this.ctx.createBufferSource();
    src.buffer = crashBuf;
    src.playbackRate.value = 0.92 + Math.random() * 0.14;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBusGain);
    src.start(now);
    src.stop(now + Math.min(0.62, crashBuf.duration));
  }

  /** Soft real rainfall ONLY active when Rain weather is selected! */
  setRain(active: boolean): void {
    this.rainWanted = active;
    if (!this.ctx || !this.rainGain) return;
    this.rainGain.gain.setTargetAtTime(active ? 0.20 : 0.0001, this.ctx.currentTime, 0.35);
  }

  /**
   * Genuine warm dual-tone car horn (Freesound CC0 #732545).
   * Plays ONLY while button is pressed and stops cleanly on release with ZERO lingering echo!
   */
  setHorn(active: boolean): void {
    if (active === this.hornActive) return;
    this.hornActive = active;
    if (!this.ctx || !this.sfxBusGain) return;

    if (active) {
      const hornBuf = this.decodedBuffers.get('horn');
      if (!hornBuf) return;
      this.stopHornNode();

      const now = this.ctx.currentTime;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.36, now + 0.02);

      const src = this.ctx.createBufferSource();
      src.buffer = hornBuf;
      src.loop = false;
      src.connect(gain);
      gain.connect(this.sfxBusGain);
      src.start(now);
      src.onended = () => {
        if (this.hornSource === src) {
          this.hornSource = null;
          this.hornGain = null;
        }
      };
      this.hornSource = src;
      this.hornGain = gain;
    } else {
      this.stopHornNode();
    }
  }

  private stopHornNode(): void {
    const oldSrc = this.hornSource;
    const oldGain = this.hornGain;
    this.hornSource = null;
    this.hornGain = null;

    if (oldGain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(Math.max(0.001, oldGain.gain.value), now);
        oldGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.045);
      } catch {
        // ignore
      }
    }
    if (oldSrc && this.ctx) {
      try {
        oldSrc.stop(this.ctx.currentTime + 0.055);
      } catch {
        // already ended
      }
    }
  }
}
