/**
 * QimmaDrive Web v6.5 — Multi-Profile Real Automotive Audio & Living Ambience Engine.
 *
 * Powered by open-licensed real-recorded multi-RPM libraries from bazilinskyy/coupled-carla (CC0 / CC BY):
 * - 4 distinct vehicle engine profiles mapped across all 34 Yemeni vehicles:
 *     1. shas_4x4     (Ford Ranger 2000 Petrol 3-layer RPM + warm +3.5dB @ 110Hz LowShelf + horn_car)
 *     2. diesel_heavy (Renault Master 2.8 dTi Turbo Diesel 5-layer RPM + horn_truck / horn_bus)
 *     3. sedan_taxi   (Petrol 3-layer RPM tuned brighter/smoother + horn_car)
 *     4. dabab_mini   (4-layer compact high-revving engine with warm 3-cyl filter + light horn_car)
 * - Lively cabin Low-Pass filter opening from 950Hz (idle) to 2650Hz (full throttle) — never muffled or gloomy!
 * - True 5-speed Gear-Shift RPM curve (D1..D5) with smooth adjacent-layer cosine crossfade
 * - 3 real horns (horn_car / horn_bus / horn_truck) + crash thud (>=750ms cooldown) + >=65km/h hard brake
 * - Living Yemeni street & mountain ambience: walla (city), leaves (Ba'dan climb), crickets (night), rain_in_car + wiper (rain)
 * - ZERO oscillator synthesis anywhere! Universal MP3 for Android Chrome + iOS Safari + Desktop!
 */

import { VehicleHornType, VehicleSoundProfile } from './vehicleCatalog';

export type AudioTrackKey =
  // Petrol (3 layers)
  | 'petrol_idle'
  | 'petrol_1950'
  | 'petrol_2900'
  // Turbo Diesel (5 layers)
  | 'diesel_idle'
  | 'diesel_1600'
  | 'diesel_2050'
  | 'diesel_2500'
  | 'diesel_3050'
  // Mini / Dabab (4 layers)
  | 'motorbike_idle'
  | 'motorbike_2700'
  | 'motorbike_3600'
  | 'motorbike_4600'
  // 3 Distinct Horns + Wiper + Crash + Brake
  | 'horn_car'
  | 'horn_bus'
  | 'horn_truck'
  | 'wiper'
  | 'crash'
  | 'brake'
  // Living World & Nature Ambience
  | 'rain_in_car'
  | 'walla'
  | 'leaves'
  | 'crickets';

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

interface LayerSpec {
  key: AudioTrackKey;
  baseRpm: number;
}

interface ProfileConfig {
  id: VehicleSoundProfile;
  labelAr: string;
  layers: LayerSpec[];
  minRpm: number;
  maxRpm: number;
  pitchMult: number;
  lowShelfDb: number;
  lowShelfHz: number;
  cutoffIdleHz: number;
  cutoffFullHz: number;
  gainScale: number;
}

interface ActiveEngineLayer {
  spec: LayerSpec;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

const DEFAULT_AUDIO_URLS: Record<AudioTrackKey, string> = {
  petrol_idle: './audio/engines/petrol_idle.mp3',
  petrol_1950: './audio/engines/petrol_1950.mp3',
  petrol_2900: './audio/engines/petrol_2900.mp3',
  diesel_idle: './audio/engines/diesel_idle.mp3',
  diesel_1600: './audio/engines/diesel_1600.mp3',
  diesel_2050: './audio/engines/diesel_2050.mp3',
  diesel_2500: './audio/engines/diesel_2500.mp3',
  diesel_3050: './audio/engines/diesel_3050.mp3',
  motorbike_idle: './audio/engines/motorbike_idle.mp3',
  motorbike_2700: './audio/engines/motorbike_2700.mp3',
  motorbike_3600: './audio/engines/motorbike_3600.mp3',
  motorbike_4600: './audio/engines/motorbike_4600.mp3',
  horn_car: './audio/events/horn_car.mp3',
  horn_bus: './audio/events/horn_bus.mp3',
  horn_truck: './audio/events/horn_truck.mp3',
  wiper: './audio/events/wiper.mp3',
  crash: './audio/crash.mp3',
  brake: './audio/brake.mp3',
  rain_in_car: './audio/ambience/rain_in_car.mp3',
  walla: './audio/ambience/walla.mp3',
  leaves: './audio/ambience/leaves.mp3',
  crickets: './audio/ambience/crickets.mp3',
};

const ALL_TRACK_KEYS = Object.keys(DEFAULT_AUDIO_URLS) as AudioTrackKey[];

const ENGINE_PROFILES: Record<VehicleSoundProfile, ProfileConfig> = {
  shas_4x4: {
    id: 'shas_4x4',
    labelAr: 'بنزين 4x4 شاص (3 طبقات + LowShelf دافئ)',
    layers: [
      { key: 'petrol_idle', baseRpm: 860 },
      { key: 'petrol_1950', baseRpm: 1950 },
      { key: 'petrol_2900', baseRpm: 2900 },
    ],
    minRpm: 850,
    maxRpm: 3350,
    pitchMult: 0.96,
    lowShelfDb: 3.5,
    lowShelfHz: 110,
    cutoffIdleHz: 980,
    cutoffFullHz: 2650,
    gainScale: 0.95,
  },
  diesel_heavy: {
    id: 'diesel_heavy',
    labelAr: 'تيربو ديزل ثقيل (5 طبقات RPM)',
    layers: [
      { key: 'diesel_idle', baseRpm: 800 },
      { key: 'diesel_1600', baseRpm: 1600 },
      { key: 'diesel_2050', baseRpm: 2050 },
      { key: 'diesel_2500', baseRpm: 2500 },
      { key: 'diesel_3050', baseRpm: 3050 },
    ],
    minRpm: 780,
    maxRpm: 3300,
    pitchMult: 0.98,
    lowShelfDb: 2.5,
    lowShelfHz: 105,
    cutoffIdleHz: 950,
    cutoffFullHz: 2550,
    gainScale: 0.92,
  },
  sedan_taxi: {
    id: 'sedan_taxi',
    labelAr: 'بنزين سيدان وتاكسي (3 طبقات ناعمة)',
    layers: [
      { key: 'petrol_idle', baseRpm: 860 },
      { key: 'petrol_1950', baseRpm: 1950 },
      { key: 'petrol_2900', baseRpm: 2900 },
    ],
    minRpm: 900,
    maxRpm: 3500,
    pitchMult: 1.09,
    lowShelfDb: -1.0,
    lowShelfHz: 110,
    cutoffIdleHz: 1060,
    cutoffFullHz: 2750,
    gainScale: 0.85,
  },
  dabab_mini: {
    id: 'dabab_mini',
    labelAr: 'محرك دباب خفيف (4 طبقات 3 سلندر)',
    layers: [
      { key: 'motorbike_idle', baseRpm: 1250 },
      { key: 'motorbike_2700', baseRpm: 2700 },
      { key: 'motorbike_3600', baseRpm: 3600 },
      { key: 'motorbike_4600', baseRpm: 4600 },
    ],
    minRpm: 1200,
    maxRpm: 4850,
    pitchMult: 0.96,
    lowShelfDb: 0.5,
    lowShelfHz: 130,
    cutoffIdleHz: 880,
    cutoffFullHz: 2250,
    gainScale: 0.84,
  },
};

const MIXER_STORAGE_KEY = 'qimmadrive_audio_mixer_v6_5';

export class RealAudioEngine {
  private ctx: AudioContext | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private engineBusGain: GainNode | null = null;
  private sfxBusGain: GainNode | null = null;
  private weatherBusGain: GainNode | null = null;

  // Dynamic Engine EQ chain: active layers -> engineLowShelf -> cabinFilter -> engineBusGain
  private engineLowShelf: BiquadFilterNode | null = null;
  private cabinFilter: BiquadFilterNode | null = null;
  private activeLayers: ActiveEngineLayer[] = [];

  private rawBuffers = new Map<AudioTrackKey, ArrayBuffer>();
  private decodedBuffers = new Map<AudioTrackKey, AudioBuffer>();
  private trackStats = new Map<AudioTrackKey, AudioTrackStatus>();
  private fetchPromise: Promise<void>;

  // Looping SFX & Living Ambience Nodes
  private brakeGain: GainNode | null = null;
  private brakeSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private wiperGain: GainNode | null = null;
  private wallaGain: GainNode | null = null;
  private leavesGain: GainNode | null = null;
  private cricketsGain: GainNode | null = null;

  // Horn Control
  private hornSource: AudioBufferSourceNode | null = null;
  private hornGain: GainNode | null = null;
  private hornToggleIdx = 0;

  private hornActive = false;
  private unlocked = false;
  private decodedReady = false;

  // Current vehicle sound profile & horn type
  activeProfile: VehicleSoundProfile = 'shas_4x4';
  activeHorn: VehicleHornType = 'horn_car';
  private mountedProfile: VehicleSoundProfile | null = null;

  // Ambience state (speed-gated night crickets!)
  private currentWeather: 'morning' | 'sunset' | 'night' | 'rain' = 'sunset';
  private currentZone = 'city_start';
  private currentSpeedKmh = 0;
  private cricketsTargetGain = 0.0001;
  private lastTireSlipGain = 0;

  // Gear-shift RPM smoothing & Crash cooldown
  private smoothedRpmNorm = 0.14;
  private lastGearIndex = 1;
  private shiftDipTimer = 0;
  private lastCrashAtMs = 0;
  private readonly CRASH_COOLDOWN_MS = 550;

  // Balanced Master Gain (0.34 through DynamicsCompressor — lively & clear without clipping!)
  private readonly MASTER_VOLUME = 0.34;

  mixer: AudioMixerSettings = {
    engine: 0.80,
    sfx: 0.84,
    weather: 0.78,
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
    version: string;
    activeProfile: VehicleSoundProfile;
    activeProfileLabelAr: string;
    activeHorn: VehicleHornType;
    hornActive: boolean;
    activeEngineLayerKeys: AudioTrackKey[];
    masterDefaultGain: number;
    mixer: AudioMixerSettings;
    crashCooldownMs: number;
    brakeThresholdKmh: number;
    currentZone: string;
    currentWeather: string;
    currentSpeedKmh: number;
    cricketsTargetGain: number;
    tireSlipGain: number;
    tracks: AudioTrackStatus[];
  } {
    const prof = ENGINE_PROFILES[this.activeProfile];
    return {
      version: 'v7-web',
      activeProfile: this.activeProfile,
      activeProfileLabelAr: prof.labelAr,
      activeHorn: this.activeHorn,
      hornActive: this.hornActive,
      activeEngineLayerKeys: prof.layers.map((l) => l.key),
      masterDefaultGain: this.MASTER_VOLUME,
      mixer: { ...this.mixer },
      crashCooldownMs: this.CRASH_COOLDOWN_MS,
      brakeThresholdKmh: 65,
      currentZone: this.currentZone,
      currentWeather: this.currentWeather,
      currentSpeedKmh: Number(this.currentSpeedKmh.toFixed(1)),
      cricketsTargetGain: Number(this.cricketsTargetGain.toFixed(4)),
      tireSlipGain: Number(this.lastTireSlipGain.toFixed(4)),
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

  /**
   * Immediately switches the active engine layer stack, LowShelf EQ & horn type when changing vehicles in Garage!
   */
  setVehicleAudio(profile: VehicleSoundProfile, horn: VehicleHornType): void {
    this.activeProfile = ENGINE_PROFILES[profile] ? profile : 'shas_4x4';
    this.activeHorn = horn;
    if (this.decodedReady && this.ctx) {
      this.mountEngineProfile(this.activeProfile);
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

    // 1. DynamicsCompressorNode Limiter (prevents clipping on mobile speakers)
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -18;
    this.limiter.knee.value = 22;
    this.limiter.ratio.value = 9;
    this.limiter.attack.value = 0.005;
    this.limiter.release.value = 0.16;
    this.limiter.connect(this.ctx.destination);

    // 2. Comfortable Master Gain
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.mixer.muted ? 0 : this.MASTER_VOLUME;
    this.masterGain.connect(this.limiter);

    // 3. Three Independent Mixer Buses (Engine / SFX / Weather & Nature)
    this.engineBusGain = this.ctx.createGain();
    this.engineBusGain.gain.value = this.mixer.engine;
    this.engineBusGain.connect(this.masterGain);

    this.sfxBusGain = this.ctx.createGain();
    this.sfxBusGain.gain.value = this.mixer.sfx;
    this.sfxBusGain.connect(this.masterGain);

    this.weatherBusGain = this.ctx.createGain();
    this.weatherBusGain.gain.value = this.mixer.weather;
    this.weatherBusGain.connect(this.masterGain);

    // 4. Lively Engine Tone Chain: LowShelf (warm 4x4/diesel depth) -> Open Cabin Low-Pass (950..2650 Hz!)
    this.engineLowShelf = this.ctx.createBiquadFilter();
    this.engineLowShelf.type = 'lowshelf';
    this.engineLowShelf.frequency.value = 110;
    this.engineLowShelf.gain.value = 3.5;

    this.cabinFilter = this.ctx.createBiquadFilter();
    this.cabinFilter.type = 'lowpass';
    this.cabinFilter.frequency.value = 980;
    this.cabinFilter.Q.value = 0.55;

    this.engineLowShelf.connect(this.cabinFilter);
    this.cabinFilter.connect(this.engineBusGain);

    this.decodeAndStartAll();
  }

  private createGaplessLoop(buf: AudioBuffer, initialGain: number, dest: AudioNode): { source: AudioBufferSourceNode; gain: GainNode } {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = initialGain;
    gain.connect(dest);

    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    // Skip MP3 ~26ms frame padding so loops are 100% seamless & click-free!
    const pad = Math.min(0.045, buf.duration * 0.08);
    source.loopStart = pad;
    source.loopEnd = Math.max(pad + 0.15, buf.duration - pad);
    source.playbackRate.value = 1.0;
    source.connect(gain);
    source.start(0, pad);

    return { source, gain };
  }

  private stopMountedEngineLayers(): void {
    const now = this.ctx?.currentTime ?? 0;
    for (const layer of this.activeLayers) {
      try {
        layer.gain.gain.setTargetAtTime(0.0001, now, 0.03);
        layer.source.stop(now + 0.08);
      } catch {
        // ignore
      }
    }
    this.activeLayers = [];
    this.mountedProfile = null;
  }

  private mountEngineProfile(profileId: VehicleSoundProfile): void {
    if (!this.ctx || !this.engineLowShelf || !this.cabinFilter) return;
    if (this.mountedProfile === profileId && this.activeLayers.length > 0) return;

    this.stopMountedEngineLayers();
    const cfg = ENGINE_PROFILES[profileId];
    const now = this.ctx.currentTime;

    this.engineLowShelf.frequency.setTargetAtTime(cfg.lowShelfHz, now, 0.05);
    this.engineLowShelf.gain.setTargetAtTime(cfg.lowShelfDb, now, 0.05);
    this.cabinFilter.frequency.setTargetAtTime(cfg.cutoffIdleHz, now, 0.06);

    for (let i = 0; i < cfg.layers.length; i++) {
      const spec = cfg.layers[i];
      const buf = this.decodedBuffers.get(spec.key);
      if (!buf) continue;
      const initGain = i === 0 ? 0.24 * cfg.gainScale : 0.0001;
      const node = this.createGaplessLoop(buf, initGain, this.engineLowShelf);
      this.activeLayers.push({ spec, source: node.source, gain: node.gain });
    }
    this.mountedProfile = profileId;
  }

  private async decodeAndStartAll(): Promise<void> {
    await this.fetchPromise;
    if (!this.ctx || !this.sfxBusGain || !this.weatherBusGain) return;

    await Promise.all(
      [...this.rawBuffers.entries()].map(async ([key, raw]) => {
        try {
          const decoded = await this.ctx!.decodeAudioData(raw.slice(0));
          this.decodedBuffers.set(key, decoded);
          const st = this.trackStats.get(key);
          if (st) {
            st.durationSec = Number(decoded.duration.toFixed(3));
            st.sampleRate = decoded.sampleRate;
          }
        } catch {
          // Ignore decode failure on restricted headless devices
        }
      })
    );
    this.decodedReady = true;

    // 1. Mount current vehicle's multi-layer RPM engine profile!
    this.mountEngineProfile(this.activeProfile);

    // 2. Real Tire Drift & Hard-Brake Scrub Loop (strictly silent 0.0 during normal driving!)
    const brkBuf = this.decodedBuffers.get('brake');
    if (brkBuf) {
      const brkFilter = this.ctx.createBiquadFilter();
      brkFilter.type = 'lowpass';
      brkFilter.frequency.value = 1150;
      brkFilter.connect(this.sfxBusGain);
      const brkLoop = this.createGaplessLoop(brkBuf, 0.0001, brkFilter);
      this.brakeGain = brkLoop.gain;
      this.brakeSource = brkLoop.source;
    }

    // 3. Living World & Nature Ambience Loops (all seamlessly crossfaded by zone & weather!)
    const rainBuf = this.decodedBuffers.get('rain_in_car');
    if (rainBuf) {
      this.rainGain = this.createGaplessLoop(rainBuf, 0.0001, this.weatherBusGain).gain;
    }
    const wiperBuf = this.decodedBuffers.get('wiper');
    if (wiperBuf) {
      const wiperFilter = this.ctx.createBiquadFilter();
      wiperFilter.type = 'lowpass';
      wiperFilter.frequency.value = 1450;
      wiperFilter.connect(this.weatherBusGain);
      this.wiperGain = this.createGaplessLoop(wiperBuf, 0.0001, wiperFilter).gain;
    }
    const wallaBuf = this.decodedBuffers.get('walla');
    if (wallaBuf) {
      const wallaFilter = this.ctx.createBiquadFilter();
      wallaFilter.type = 'lowpass';
      wallaFilter.frequency.value = 1650;
      wallaFilter.connect(this.weatherBusGain);
      this.wallaGain = this.createGaplessLoop(wallaBuf, 0.0001, wallaFilter).gain;
    }
    const leavesBuf = this.decodedBuffers.get('leaves');
    if (leavesBuf) {
      this.leavesGain = this.createGaplessLoop(leavesBuf, 0.0001, this.weatherBusGain).gain;
    }
    const cricketsBuf = this.decodedBuffers.get('crickets');
    if (cricketsBuf) {
      this.cricketsGain = this.createGaplessLoop(cricketsBuf, 0.0001, this.weatherBusGain).gain;
    }

    this.applyAmbienceTargets();
  }

  // =========================================================================
  // MIXER CONTROLS (Engine / SFX / Weather & Nature / Mute All)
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
  // MULTI-LAYER ADJACENT RPM CROSSFADE + 5-SPEED GEAR SHIFT + LIVELY CABIN FILTER
  // =========================================================================
  updateEngine(rpmNorm: number, throttle: number, speedKmh: number, gearLabel = 'D1'): void {
    if (!this.ctx || !this.cabinFilter || !this.decodedReady || this.activeLayers.length === 0) return;
    const now = this.ctx.currentTime;
    const cfg = ENGINE_PROFILES[this.activeProfile];

    // Enjoyable natural RPM dip when upshifting D1 -> D2 -> D3 -> D4 -> D5!
    const gearNum = gearLabel.startsWith('D') ? Number(gearLabel.slice(1)) || 1 : 1;
    if (gearNum > this.lastGearIndex && speedKmh > 18) {
      this.shiftDipTimer = 0.26;
    }
    this.lastGearIndex = gearNum;
    if (this.shiftDipTimer > 0) {
      this.shiftDipTimer = Math.max(0, this.shiftDipTimer - 0.016);
    }

    const rawRpmNorm = Math.max(0.08, Math.min(1.0, rpmNorm));
    const shiftFactor = this.shiftDipTimer > 0 ? 0.68 : 1.0;
    const targetNorm = Math.max(0.08, rawRpmNorm * shiftFactor);
    const lerpSpeed = targetNorm < this.smoothedRpmNorm ? 0.11 : 0.16;
    this.smoothedRpmNorm += (targetNorm - this.smoothedRpmNorm) * lerpSpeed;

    // Map normalized RPM (0.08..1.0) onto the vehicle profile's actual engine RPM band!
    const rpm = cfg.minRpm + ((this.smoothedRpmNorm - 0.08) / 0.92) * (cfg.maxRpm - cfg.minRpm);
    const layers = this.activeLayers;
    const count = layers.length;

    // Find bracketing adjacent RPM layers [loIdx, hiIdx] for seamless cosine equal-power crossfade
    let loIdx = 0;
    let hiIdx = Math.min(1, count - 1);
    for (let i = 0; i < count - 1; i++) {
      if (rpm >= layers[i].spec.baseRpm) {
        loIdx = i;
        hiIdx = i + 1;
      }
    }

    const loRpm = layers[loIdx].spec.baseRpm;
    const hiRpm = layers[hiIdx].spec.baseRpm;
    const t = hiIdx === loIdx ? 0 : Math.max(0, Math.min(1, (rpm - loRpm) / Math.max(100, hiRpm - loRpm)));
    const wLo = Math.cos(t * Math.PI * 0.5);
    const wHi = Math.sin(t * Math.PI * 0.5);

    // Lively volume response on throttle & speed (clear & present, never gloomy or overwhelming)
    const speedNorm = Math.min(1, speedKmh / 120);
    const masterLayerLevel = (0.24 + throttle * 0.18 + speedNorm * 0.09) * cfg.gainScale;

    for (let i = 0; i < count; i++) {
      const layer = layers[i];
      let weight = 0;
      if (i === loIdx && i === hiIdx) weight = 1;
      else if (i === loIdx) weight = wLo;
      else if (i === hiIdx) weight = wHi;

      const targetGain = Math.max(0.0001, weight * masterLayerLevel);
      // Harmonically matched playbackRate clamped cleanly to prevent unnatural artifacts!
      const rawRate = (rpm / layer.spec.baseRpm) * cfg.pitchMult;
      const clampedRate = Math.max(0.80, Math.min(1.30, rawRate));

      layer.gain.gain.setTargetAtTime(targetGain, now, 0.09);
      layer.source.playbackRate.setTargetAtTime(clampedRate, now, 0.09);
    }

    // Lively open cabin Low-Pass Filter: 950Hz at idle -> up to 2650Hz under full throttle!
    const energy = Math.min(1, throttle * 0.72 + speedNorm * 0.38);
    const cutoff = cfg.cutoffIdleHz + energy * (cfg.cutoffFullHz - cfg.cutoffIdleHz);
    this.cabinFilter.frequency.setTargetAtTime(cutoff, now, 0.10);

    // Keep speed-gated night crickets updated continuously!
    this.updateAmbienceSpeed(speedKmh);
  }

  // =========================================================================
  // LIVING YEMENI STREET, MOUNTAIN, NIGHT (SPEED-GATED CRICKETS) & RAIN AMBIENCE
  // =========================================================================
  setWeather(weatherId: 'morning' | 'sunset' | 'night' | 'rain'): void {
    this.currentWeather = weatherId;
    this.applyAmbienceTargets();
  }

  setRain(active: boolean): void {
    if (active) this.currentWeather = 'rain';
    else if (this.currentWeather === 'rain') this.currentWeather = 'sunset';
    this.applyAmbienceTargets();
  }

  updateZoneAmbience(zone: string): void {
    if (zone === this.currentZone) return;
    this.currentZone = zone;
    this.applyAmbienceTargets();
  }

  updateAmbienceSpeed(speedKmh: number): void {
    this.currentSpeedKmh = Math.max(0, speedKmh);
    const target = this.computeNightCricketsGain(this.currentSpeedKmh);
    this.cricketsTargetGain = target;
    if (this.cricketsGain && this.ctx && this.decodedReady) {
      this.cricketsGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.35);
    }
  }

  /**
   * Strict v7-web Night Crickets Speed-Gating:
   * - Moving (> 20 km/h): virtually silent (<= 0.02, specifically 0.012)
   * - Stopped / slow at night (< 10 km/h): gentle calm background (0.108 urban .. 0.125 mountain)
   * - Between 10 and 20 km/h: smooth fade
   */
  private computeNightCricketsGain(speedKmh: number): number {
    if (this.currentWeather !== 'night') return 0.0001;
    const isMountain = this.currentZone === 'badan_ascent' || this.currentZone === 'badan_mountain';
    const stoppedGain = isMountain ? 0.125 : 0.108;
    const movingGain = 0.012;
    if (speedKmh <= 10) return stoppedGain;
    if (speedKmh >= 20) return movingGain;
    const t = (speedKmh - 10) / 10;
    return stoppedGain + (movingGain - stoppedGain) * t;
  }

  private applyAmbienceTargets(): void {
    const isRain = this.currentWeather === 'rain';
    const isNight = this.currentWeather === 'night';
    const isMountain = this.currentZone === 'badan_ascent' || this.currentZone === 'badan_mountain';
    const isCity = !isMountain;

    // Always update logical crickets target immediately (even before WebAudio decode finishes)
    this.cricketsTargetGain = this.computeNightCricketsGain(this.currentSpeedKmh);

    if (!this.ctx || !this.decodedReady) return;
    const now = this.ctx.currentTime;

    // 1. Inside-car rain + gentle windshield wipers ONLY in Rain weather!
    if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(isRain ? 0.30 : 0.0001, now, 0.45);
    }
    if (this.wiperGain) {
      this.wiperGain.gain.setTargetAtTime(isRain ? 0.13 : 0.0001, now, 0.45);
    }

    // 2. Soft low city street life (walla) in Al-Thalathin, Al-Majd & Al-Maydan (quieter at night/rain)
    if (this.wallaGain) {
      const targetWalla = isCity && !isRain ? (isNight ? 0.042 : 0.13) : 0.0001;
      this.wallaGain.gain.setTargetAtTime(targetWalla, now, 0.8);
    }

    // 3. Soft mountain breeze & highland trees (leaves) on Ba'dan climb & mountain!
    if (this.leavesGain) {
      const targetLeaves = isMountain && !isRain ? 0.17 : 0.0001;
      this.leavesGain.gain.setTargetAtTime(targetLeaves, now, 0.8);
    }

    // 4. Speed-gated night crickets ONLY during Night weather!
    if (this.cricketsGain) {
      this.cricketsGain.gain.setTargetAtTime(this.cricketsTargetGain, now, 0.45);
    }
  }

  // =========================================================================
  // AUTHENTIC SFX: TIRE DRIFT/BRAKE SLIP, DYNAMIC CRASH (0.55s CD), REPAIR & 0ms HORNS
  // =========================================================================
  updateTireSlip(slipIntensity: number, speedKmh: number): void {
    const active = speedKmh >= 18 && slipIntensity >= 0.14 ? Math.min(1, slipIntensity) : 0;
    const target = active > 0 ? Math.min(0.24, active * 0.24) : 0.0001;
    this.lastTireSlipGain = active > 0 ? target : 0;
    if (!this.ctx || !this.brakeGain) return;
    const now = this.ctx.currentTime;
    this.brakeGain.gain.setTargetAtTime(target, now, active > 0 ? 0.045 : 0.07);
    if (this.brakeSource) {
      const rate = 0.88 + Math.min(0.26, active * 0.18 + (speedKmh / 140) * 0.10);
      this.brakeSource.playbackRate.setTargetAtTime(rate, now, 0.06);
    }
  }

  updateBrake(intensity: number, speedKmh: number): void {
    this.updateTireSlip(speedKmh >= 65 && intensity > 0.5 ? intensity : 0, speedKmh);
  }

  playCrash(impactSpeedKmh: number): void {
    if (!this.ctx || !this.sfxBusGain || !this.decodedReady) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCrashAtMs < this.CRASH_COOLDOWN_MS) return;
    const crashBuf = this.decodedBuffers.get('crash');
    if (!crashBuf) return;

    this.lastCrashAtMs = nowMs;
    const now = this.ctx.currentTime;
    // Scale volume & brightness realistically from light wall scrape to heavy traffic hit!
    const norm = Math.max(0.15, Math.min(1.0, impactSpeedKmh / 85));

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 650 + norm * 1450;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18 + norm * 0.44, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + Math.min(0.55, crashBuf.duration));

    const src = this.ctx.createBufferSource();
    src.buffer = crashBuf;
    src.playbackRate.value = 0.86 + norm * 0.24 + (Math.random() - 0.5) * 0.06;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBusGain);
    src.start(now);
    src.stop(now + Math.min(0.60, crashBuf.duration));
  }

  /** Clean mechanical wrench/ratchet confirmation from recorded wiper clip (ZERO oscillators!) */
  playRepair(): void {
    if (!this.ctx || !this.sfxBusGain || !this.decodedReady) return;
    const buf = this.decodedBuffers.get('wiper');
    if (!buf) return;
    const now = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 1.48;
    src.connect(gain);
    gain.connect(this.sfxBusGain);
    src.start(now, 0.04, 0.36);
    src.stop(now + 0.30);
  }

  /**
   * 0ms Responsive Authentic Horn (horn_car / horn_bus / horn_truck):
   * Instant attack on pointerdown & clean instant cutoff on pointerup with ZERO echo or stuttering!
   */
  setHorn(active: boolean): void {
    if (active === this.hornActive) return;
    this.hornActive = active;
    if (!this.ctx || !this.sfxBusGain) return;

    if (active) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      const hornBuf = this.decodedBuffers.get(this.activeHorn);
      if (!hornBuf) return;
      this.stopHornNode();

      // Exact clean slot slice from coupled-carla multi-shot horn files (see CREDITS.md!)
      let offsetSec = 0.03;
      let durSec = Math.min(0.70, hornBuf.duration - 0.04);
      let hornVol = 0.44;

      if (this.activeHorn === 'horn_car') {
        // 5 one-shots at 0.9s slots: Shas warm slot 0, Sedan slots 1/4, Dabab crisp slot 3
        if (this.activeProfile === 'shas_4x4') {
          offsetSec = 0.04;
          durSec = 0.56;
        } else if (this.activeProfile === 'dabab_mini') {
          offsetSec = 2.74;
          durSec = 0.62;
          hornVol = 0.38;
        } else {
          const slots = [0.94, 3.64];
          offsetSec = slots[this.hornToggleIdx % slots.length];
          this.hornToggleIdx++;
          durSec = 0.54;
        }
      } else if (this.activeHorn === 'horn_bus') {
        // Clean bus horn in slot 0
        offsetSec = 0.04;
        durSec = 1.22;
        hornVol = 0.46;
      } else if (this.activeHorn === 'horn_truck') {
        // Real pneumatic truck air horn
        offsetSec = 0.03;
        durSec = Math.min(0.64, hornBuf.duration - 0.04);
        hornVol = 0.50;
      }

      const now = this.ctx.currentTime;
      const gain = this.ctx.createGain();
      // 6ms click-free instant attack, clean sustain, zero tail echo
      gain.gain.setValueAtTime(0.0005, now);
      gain.gain.linearRampToValueAtTime(hornVol, now + 0.006);
      gain.gain.setValueAtTime(hornVol, now + Math.max(0.04, durSec - 0.03));
      gain.gain.linearRampToValueAtTime(0.0005, now + durSec);

      const src = this.ctx.createBufferSource();
      src.buffer = hornBuf;
      src.loop = false;
      src.connect(gain);
      gain.connect(this.sfxBusGain);
      src.start(now, offsetSec, durSec);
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
        oldGain.gain.setValueAtTime(Math.max(0.0005, oldGain.gain.value), now);
        // Immediate 22ms smooth anti-click cut (ZERO lingering echo!)
        oldGain.gain.linearRampToValueAtTime(0.0001, now + 0.022);
      } catch {
        // ignore
      }
    }
    if (oldSrc && this.ctx) {
      try {
        oldSrc.stop(this.ctx.currentTime + 0.028);
      } catch {
        // already ended
      }
    }
  }
}
