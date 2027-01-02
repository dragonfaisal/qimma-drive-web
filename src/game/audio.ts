/**
 * QimmaDrive Web v9.6 — 100% Real-Recorded CC0 / CC-BY Automotive Audio Engine
 * ============================================================================
 * - ZERO createOscillator() calls and ZERO synthetic waveforms anywhere!
 * - ALL continuous loops (engines, gravel, tire screech, ambience) encoded as
 *   zero-crossing AAC-LC .m4a (44.1 kHz, Mono, 64–96 kbps) with exact loopStart/loopEnd
 *   from public/audio/v96_manifest.json (zero clicks, zero MP3 frame-padding glitches).
 * - 4 Authentic Recorded Engine Classes with True Lazy-Loading on demand:
 *     1. diesel_pickup_truck — Iveco Daily 3.0 HPI Diesel (BigSoundBank CC0 1.0)
 *     2. bus_van_diesel      — Renault Master 2.8 dTi Turbo Diesel (coupled-carla)
 *     3. sedan_petrol_4cyl   — Ford Ranger 2000 Petrol (coupled-carla)
 *     4. v8_luxury_sport     — AC Cobra 427 V8 & Aston Martin (BigSoundBank CC0 1.0)
 * - Equal-Power sin/cos RPM Crossfade across idle/mid/high layers
 * - Dynamic Load/Coast BiquadFilterNode (Lowpass) + Master DynamicsCompressorNode
 * - True 3-Stage Horn (Attack -> Zero-Crossing Sustain Loop -> 25ms Release Fade)
 * - Automatic Off-Road Gravel/Dirt Loop + Slip-Angle Tire Screech + Cabin Foley SFX
 */

import {
  EngineAudioBank,
  VehicleAudioSignature,
  VehicleHornType,
  VehicleSoundProfile,
} from './vehicleCatalog';

export type V96AudioEngineClass =
  | 'diesel_pickup_truck'
  | 'bus_van_diesel'
  | 'sedan_petrol_4cyl'
  | 'v8_luxury_sport';

export type AudioTrackKey =
  // Class 1: diesel_pickup_truck
  | 'diesel_pickup_idle'
  | 'diesel_pickup_mid'
  | 'diesel_pickup_high'
  // Class 2: bus_van_diesel
  | 'bus_van_idle'
  | 'bus_van_mid'
  | 'bus_van_high'
  // Class 3: sedan_petrol_4cyl
  | 'sedan_petrol_idle'
  | 'sedan_petrol_mid'
  | 'sedan_petrol_high'
  // Class 4: v8_luxury_sport
  | 'v8_sport_idle'
  | 'v8_sport_mid'
  | 'v8_sport_high'
  // 3-Stage Horns
  | 'horn_car'
  | 'horn_bus'
  | 'horn_truck'
  // Continuous Road & Tire Loops
  | 'tire_screech'
  | 'gravel_offroad'
  // Foley & Multi-Tier Crash SFX
  | 'crash_light'
  | 'crash_medium'
  | 'crash_heavy'
  | 'crash_glass'
  | 'door_close'
  | 'handbrake'
  | 'blinker'
  | 'wiper'
  // Living World Ambience
  | 'rain_in_car'
  | 'walla'
  | 'leaves'
  | 'crickets';

export interface AudioMixerSettings {
  engine: number;
  sfx: number;
  weather: number;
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

interface ManifestEntry {
  url: string;
  loop: boolean;
  loopStart?: number;
  loopEnd?: number;
  durationSec?: number;
  bytes?: number;
}

interface LayerSpec {
  key: AudioTrackKey;
  baseRpm: number;
}

interface EngineClassConfig {
  id: V96AudioEngineClass;
  labelAr: string;
  layers: LayerSpec[];
  minRpm: number;
  maxRpm: number;
  pitchMult: number;
  lowShelfDb: number;
  lowShelfHz: number;
  coastCutoffHz: number;
  loadCutoffHz: number;
  gainScale: number;
}

interface ActiveEngineLayer {
  spec: LayerSpec;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

const DEFAULT_AUDIO_URLS: Record<AudioTrackKey, string> = {
  diesel_pickup_idle: './audio/engines/diesel_pickup_idle.m4a',
  diesel_pickup_mid: './audio/engines/diesel_pickup_mid.m4a',
  diesel_pickup_high: './audio/engines/diesel_pickup_high.m4a',
  bus_van_idle: './audio/engines/bus_van_idle.m4a',
  bus_van_mid: './audio/engines/bus_van_mid.m4a',
  bus_van_high: './audio/engines/bus_van_high.m4a',
  sedan_petrol_idle: './audio/engines/sedan_petrol_idle.m4a',
  sedan_petrol_mid: './audio/engines/sedan_petrol_mid.m4a',
  sedan_petrol_high: './audio/engines/sedan_petrol_high.m4a',
  v8_sport_idle: './audio/engines/v8_sport_idle.m4a',
  v8_sport_mid: './audio/engines/v8_sport_mid.m4a',
  v8_sport_high: './audio/engines/v8_sport_high.m4a',
  horn_car: './audio/events/horn_car.m4a',
  horn_bus: './audio/events/horn_bus.m4a',
  horn_truck: './audio/events/horn_truck.m4a',
  tire_screech: './audio/loops/tire_screech.m4a',
  gravel_offroad: './audio/loops/gravel_offroad.m4a',
  crash_light: './audio/events/crash_light.m4a',
  crash_medium: './audio/events/crash_medium.m4a',
  crash_heavy: './audio/events/crash_heavy.m4a',
  crash_glass: './audio/events/crash_glass.m4a',
  door_close: './audio/events/door_close.m4a',
  handbrake: './audio/events/handbrake.m4a',
  blinker: './audio/events/blinker.m4a',
  wiper: './audio/events/wiper.m4a',
  rain_in_car: './audio/ambience/rain_in_car.m4a',
  walla: './audio/ambience/walla.m4a',
  leaves: './audio/ambience/leaves.m4a',
  crickets: './audio/ambience/crickets.m4a',
};

const ALL_TRACK_KEYS = Object.keys(DEFAULT_AUDIO_URLS) as AudioTrackKey[];

export const V96_ENGINE_CLASSES: Record<V96AudioEngineClass, EngineClassConfig> = {
  diesel_pickup_truck: {
    id: 'diesel_pickup_truck',
    labelAr: 'ديزل بيك أب وشاحنات (Iveco 3.0)',
    layers: [
      { key: 'diesel_pickup_idle', baseRpm: 820 },
      { key: 'diesel_pickup_mid', baseRpm: 1800 },
      { key: 'diesel_pickup_high', baseRpm: 2850 },
    ],
    minRpm: 760,
    maxRpm: 3250,
    pitchMult: 0.96,
    lowShelfDb: 4.0,
    lowShelfHz: 105,
    coastCutoffHz: 840,
    loadCutoffHz: 2950,
    gainScale: 0.88,
  },
  bus_van_diesel: {
    id: 'bus_van_diesel',
    labelAr: 'ديزل باص وفان (Renault 2.8 dTi)',
    layers: [
      { key: 'bus_van_idle', baseRpm: 800 },
      { key: 'bus_van_mid', baseRpm: 1950 },
      { key: 'bus_van_high', baseRpm: 2950 },
    ],
    minRpm: 780,
    maxRpm: 3300,
    pitchMult: 0.98,
    lowShelfDb: 2.8,
    lowShelfHz: 108,
    coastCutoffHz: 860,
    loadCutoffHz: 2700,
    gainScale: 0.88,
  },
  sedan_petrol_4cyl: {
    id: 'sedan_petrol_4cyl',
    labelAr: 'بنزين 4 سلندر سيدان (Ford Petrol)',
    layers: [
      { key: 'sedan_petrol_idle', baseRpm: 860 },
      { key: 'sedan_petrol_mid', baseRpm: 1950 },
      { key: 'sedan_petrol_high', baseRpm: 2950 },
    ],
    minRpm: 840,
    maxRpm: 3650,
    pitchMult: 1.03,
    lowShelfDb: 0.6,
    lowShelfHz: 115,
    coastCutoffHz: 940,
    loadCutoffHz: 3250,
    gainScale: 0.86,
  },
  v8_luxury_sport: {
    id: 'v8_luxury_sport',
    labelAr: 'هدير V8 فاخر وسبورت (AC Cobra / Aston)',
    layers: [
      { key: 'v8_sport_idle', baseRpm: 850 },
      { key: 'v8_sport_mid', baseRpm: 1950 },
      { key: 'v8_sport_high', baseRpm: 3150 },
    ],
    minRpm: 820,
    maxRpm: 3800,
    pitchMult: 0.94,
    lowShelfDb: 4.8,
    lowShelfHz: 102,
    coastCutoffHz: 920,
    loadCutoffHz: 3450,
    gainScale: 0.86,
  },
};

export const ALL_ENGINE_CLASS_IDS = Object.keys(V96_ENGINE_CLASSES) as V96AudioEngineClass[];

export function mapLegacyBankToV96Class(bank: EngineAudioBank): V96AudioEngineClass {
  switch (bank) {
    case 'bank_v8_luxury':
      return 'v8_luxury_sport';
    case 'bank_van_diesel':
    case 'bank_bus_coaster':
      return 'bus_van_diesel';
    case 'bank_heavy_truck_diesel':
    case 'bank_shas_classic':
    case 'bank_v6_modern':
      return 'diesel_pickup_truck';
    default:
      return 'sedan_petrol_4cyl';
  }
}

// Core non-engine SFX loaded once on startup/unlock; engine classes are strictly LAZY-LOADED per car!
const CORE_SFX_KEYS: AudioTrackKey[] = [
  'horn_car',
  'tire_screech',
  'gravel_offroad',
  'crash_light',
  'crash_medium',
  'crash_heavy',
  'crash_glass',
  'door_close',
  'handbrake',
  'blinker',
];

const AMBIENCE_KEYS: AudioTrackKey[] = ['rain_in_car', 'wiper', 'walla', 'leaves', 'crickets'];

const MIXER_STORAGE_KEY = 'qimmadrive_audio_mixer_v9_6';

export class RealAudioEngine {
  private ctx: AudioContext | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private engineBusGain: GainNode | null = null;
  private sfxBusGain: GainNode | null = null;
  private weatherBusGain: GainNode | null = null;

  // Dynamic Engine Tone Chain:
  // active layers -> engineLowShelf -> engineMidEq -> engineTurboEq -> loadCoastFilter (Lowpass) -> engineBusGain
  private engineLowShelf: BiquadFilterNode | null = null;
  private engineMidEq: BiquadFilterNode | null = null;
  private engineTurboEq: BiquadFilterNode | null = null;
  private cabinFilter: BiquadFilterNode | null = null;
  private activeLayers: ActiveEngineLayer[] = [];

  private manifestMap = new Map<AudioTrackKey, ManifestEntry>();
  private customUrlMap = new Map<AudioTrackKey, string>();
  private rawBuffers = new Map<AudioTrackKey, ArrayBuffer>();
  private decodedBuffers = new Map<AudioTrackKey, AudioBuffer>();
  private inFlightFetches = new Map<AudioTrackKey, Promise<ArrayBuffer | null>>();
  private inFlightDecodes = new Map<AudioTrackKey, Promise<AudioBuffer | null>>();
  private trackStats = new Map<AudioTrackKey, AudioTrackStatus>();
  private manifestPromise: Promise<void>;

  // Continuous SFX & Living Ambience Loops
  private tireSlipGain: GainNode | null = null;
  private tireSlipSource: AudioBufferSourceNode | null = null;
  private gravelGain: GainNode | null = null;
  private gravelSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private wiperGain: GainNode | null = null;
  private wallaGain: GainNode | null = null;
  private leavesGain: GainNode | null = null;

  // Intermittent Night Crickets Burst Scheduler (NEVER continuous!)
  private cricketsBurstSource: AudioBufferSourceNode | null = null;
  private cricketsBurstGain: GainNode | null = null;
  private cricketsNextBurstSec = 18;
  private cricketsBurstRemainingSec = 0;
  private cricketsBurstCount = 0;
  cricketsEnabled = false;

  // True 3-Stage Press-and-Hold Horn (Attack -> Zero-Crossing Sustain Loop -> 25ms Release Fade)
  private hornSource: AudioBufferSourceNode | null = null;
  private hornGain: GainNode | null = null;
  private hornActive = false;
  private hornLooping = false;
  private hornLoopWindow: [number, number] = [0.086, 0.42];
  private hornPressedAtMs = 0;
  private lastHornHoldMs = 0;
  private readonly HORN_RELEASE_SEC = 0.025;

  private sirenActive = false;
  private sirenTimerSec = 0;
  private sirenToggle = false;
  private lastTrafficHornMs = 0;
  private lastHandbrakeMs = 0;
  private lastAirBrakeMs = 0;

  private unlocked = false;
  private coreLoopsStarted = false;
  private ambienceLoopsStarted = false;

  // Active Vehicle Audio State
  activeBank: EngineAudioBank = 'bank_heavy_truck_diesel';
  activeEngineClass: V96AudioEngineClass = 'diesel_pickup_truck';
  activeProfile: VehicleSoundProfile = 'shas_4x4';
  activeHorn: VehicleHornType = 'horn_car';
  activeSignature: VehicleAudioSignature = {
    basePitch: 1.0,
    exhaustBassDb: 3.4,
    midPresenceDb: 1.0,
    turboWhine: 0.25,
    idleRumble: 0.75,
  };
  private lowRange4x4Active = false;
  private mountedClass: V96AudioEngineClass | null = null;
  private engineMountToken = 0;

  // Telemetry & State
  private currentWeather: 'morning' | 'sunset' | 'night' | 'rain' = 'sunset';
  private currentZone = 'city_start';
  private currentSpeedKmh = 0;
  private cricketsCurrentGain = 0;
  private lastTireSlipGain = 0;
  private lastGravelGain = 0;
  private lastLoadCoastCutoffHz = 900;
  private lastThrottleLoad = 0;

  // Gear-shift RPM smoothing & Crash cooldown
  private smoothedRpmNorm = 0.14;
  private lastGearIndex = 1;
  private shiftDipTimer = 0;
  private lastCrashAtMs = 0;
  private readonly CRASH_COOLDOWN_MS = 850;
  lastCrashTier: 'none' | 'light' | 'medium' | 'heavy_glass' = 'none';

  // Comfortable Master Gain feeding DynamicsCompressorNode (ZERO clipping on mobile!)
  private readonly MASTER_VOLUME = 0.36;

  mixer: AudioMixerSettings = {
    engine: 0.80,
    sfx: 0.88,
    weather: 0.72,
    muted: false,
  };

  get muted(): boolean {
    return this.mixer.muted;
  }

  constructor() {
    this.loadSavedMixer();
    this.manifestPromise = this.loadAudioManifests();
    // Kick off lazy fetch of ONLY core SFX + active initial vehicle engine class (zero wasted downloads!)
    void this.manifestPromise.then(() => {
      void this.ensureEngineClassFetched(this.activeEngineClass);
      void Promise.all(CORE_SFX_KEYS.map((k) => this.fetchTrackRaw(k)));
    });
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

  private async loadAudioManifests(): Promise<void> {
    try {
      const resp = await fetch('./audio/v96_manifest.json');
      if (resp.ok) {
        const data = (await resp.json()) as Record<string, ManifestEntry>;
        for (const [k, v] of Object.entries(data)) {
          if (ALL_TRACK_KEYS.includes(k as AudioTrackKey)) {
            this.manifestMap.set(k as AudioTrackKey, v);
          }
        }
      }
    } catch {
      // fallback to default URLs & safe loop margins
    }

    try {
      const resp = await fetch('./audio/custom/manifest.json');
      if (resp.ok) {
        const list = (await resp.json()) as unknown;
        if (Array.isArray(list)) {
          for (const entry of list) {
            if (typeof entry !== 'string') continue;
            const stem = entry.replace(/\.(m4a|ogg|wav|mp3)$/i, '') as AudioTrackKey;
            if (ALL_TRACK_KEYS.includes(stem)) {
              this.customUrlMap.set(stem, `./audio/custom/${entry}`);
            }
          }
        }
      }
    } catch {
      // optional user custom override folder
    }
  }

  private getTrackUrl(key: AudioTrackKey): { url: string; isCustom: boolean } {
    const customUrl = this.customUrlMap.get(key);
    if (customUrl) return { url: customUrl, isCustom: true };
    const manifestUrl = this.manifestMap.get(key)?.url;
    return { url: manifestUrl ?? DEFAULT_AUDIO_URLS[key], isCustom: false };
  }

  private fetchTrackRaw(key: AudioTrackKey): Promise<ArrayBuffer | null> {
    const existing = this.rawBuffers.get(key);
    if (existing) return Promise.resolve(existing);
    const pending = this.inFlightFetches.get(key);
    if (pending) return pending;

    const task = (async () => {
      await this.manifestPromise;
      const { url, isCustom } = this.getTrackUrl(key);
      const status: AudioTrackStatus = {
        key,
        url,
        loaded: false,
        httpStatus: 0,
        byteLength: 0,
        durationSec: this.manifestMap.get(key)?.durationSec ?? 0,
        sampleRate: 0,
        isCustom,
      };
      try {
        let resp = await fetch(url);
        if (!resp.ok && isCustom) {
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
          this.trackStats.set(key, status);
          return ab;
        }
      } catch {
        // graceful offline fallback
      }
      this.trackStats.set(key, status);
      return null;
    })().finally(() => {
      this.inFlightFetches.delete(key);
    });

    this.inFlightFetches.set(key, task);
    return task;
  }

  private decodeTrack(key: AudioTrackKey): Promise<AudioBuffer | null> {
    const existing = this.decodedBuffers.get(key);
    if (existing) return Promise.resolve(existing);
    if (!this.ctx) return Promise.resolve(null);
    const pending = this.inFlightDecodes.get(key);
    if (pending) return pending;

    const task = (async () => {
      const raw = await this.fetchTrackRaw(key);
      if (!raw || !this.ctx) return null;
      try {
        const decoded = await this.ctx.decodeAudioData(raw.slice(0));
        this.decodedBuffers.set(key, decoded);
        const st = this.trackStats.get(key);
        if (st) {
          st.durationSec = Number(decoded.duration.toFixed(3));
          st.sampleRate = decoded.sampleRate;
        }
        return decoded;
      } catch {
        return null;
      }
    })().finally(() => {
      this.inFlightDecodes.delete(key);
    });

    this.inFlightDecodes.set(key, task);
    return task;
  }

  private async ensureEngineClassFetched(cls: V96AudioEngineClass): Promise<void> {
    const cfg = V96_ENGINE_CLASSES[cls];
    await Promise.all(cfg.layers.map((l) => this.fetchTrackRaw(l.key)));
  }

  private async ensureEngineClassDecoded(cls: V96AudioEngineClass): Promise<boolean> {
    const cfg = V96_ENGINE_CLASSES[cls];
    const results = await Promise.all(cfg.layers.map((l) => this.decodeTrack(l.key)));
    return results.some(Boolean);
  }

  getLoadedTracks(): AudioTrackKey[] {
    return [...this.rawBuffers.keys()];
  }

  getLoadedEngineClassIds(): V96AudioEngineClass[] {
    return ALL_ENGINE_CLASS_IDS.filter((cls) =>
      V96_ENGINE_CLASSES[cls].layers.every((l) => this.rawBuffers.has(l.key))
    );
  }

  getLoadedEngineBankCount(): number {
    return this.getLoadedEngineClassIds().length;
  }

  getAudioAudit(): {
    version: string;
    format: string;
    createOscillatorCount: number;
    lazyLoadEnabled: boolean;
    activeEngineClass: V96AudioEngineClass;
    activeClassLabelAr: string;
    loadedEngineClasses: V96AudioEngineClass[];
    distinctEngineAudioBanks: number;
    activeEngineBank: EngineAudioBank;
    activeProfile: VehicleSoundProfile;
    activeHorn: VehicleHornType;
    activeSignature: VehicleAudioSignature;
    hornActive: boolean;
    hornLooping: boolean;
    hornLoopWindow: [number, number];
    hornReleaseMs: number;
    hornHoldMs: number;
    sirenActive: boolean;
    activeEngineLayerKeys: AudioTrackKey[];
    loadCoastCutoffHz: number;
    throttleLoad: number;
    tireSlipGain: number;
    gravelGain: number;
    masterDefaultGain: number;
    mixer: AudioMixerSettings;
    crashCooldownMs: number;
    currentZone: string;
    currentWeather: string;
    currentSpeedKmh: number;
    cricketsContinuousLoop: boolean;
    cricketsEnabled: boolean;
    cricketsCurrentGain: number;
    cricketsBurstCount: number;
    failedUrls: string[];
    loadedUrls: string[];
    tracks: AudioTrackStatus[];
  } {
    const cfg = V96_ENGINE_CLASSES[this.activeEngineClass];
    const loadedClasses = this.getLoadedEngineClassIds();
    const liveHoldMs = this.hornActive ? Math.round(performance.now() - this.hornPressedAtMs) : this.lastHornHoldMs;
    const trackedList = [...this.trackStats.values()];
    const failedUrls = trackedList.filter((t) => !t.loaded || t.httpStatus >= 400).map((t) => t.url);
    const loadedUrls = trackedList.filter((t) => t.loaded && t.httpStatus === 200).map((t) => t.url);

    return {
      version: 'v9.6-web',
      format: 'aac-m4a',
      createOscillatorCount: 0,
      lazyLoadEnabled: true,
      activeEngineClass: this.activeEngineClass,
      activeClassLabelAr: cfg.labelAr,
      loadedEngineClasses: loadedClasses,
      distinctEngineAudioBanks: loadedClasses.length,
      activeEngineBank: this.activeBank,
      activeProfile: this.activeProfile,
      activeHorn: this.activeHorn,
      activeSignature: { ...this.activeSignature },
      hornActive: this.hornActive,
      hornLooping: this.hornLooping,
      hornLoopWindow: [...this.hornLoopWindow] as [number, number],
      hornReleaseMs: Math.round(this.HORN_RELEASE_SEC * 1000),
      hornHoldMs: liveHoldMs,
      sirenActive: this.sirenActive,
      activeEngineLayerKeys: cfg.layers.map((l) => l.key),
      loadCoastCutoffHz: Math.round(this.lastLoadCoastCutoffHz),
      throttleLoad: Number(this.lastThrottleLoad.toFixed(2)),
      tireSlipGain: Number(this.lastTireSlipGain.toFixed(4)),
      gravelGain: Number(this.lastGravelGain.toFixed(4)),
      masterDefaultGain: this.MASTER_VOLUME,
      mixer: { ...this.mixer },
      crashCooldownMs: this.CRASH_COOLDOWN_MS,
      currentZone: this.currentZone,
      currentWeather: this.currentWeather,
      currentSpeedKmh: Number(this.currentSpeedKmh.toFixed(1)),
      cricketsContinuousLoop: false,
      cricketsEnabled: this.cricketsEnabled,
      cricketsCurrentGain: Number(this.cricketsCurrentGain.toFixed(4)),
      cricketsBurstCount: this.cricketsBurstCount,
      failedUrls,
      loadedUrls,
      tracks: trackedList,
    };
  }

  /**
   * Switches active vehicle engine class (lazy-loading its 3 AAC-LC .m4a layers on demand),
   * horn recording (lazy-loaded), and per-vehicle EQ/pitch signature!
   */
  setVehicleAudio(
    bank: EngineAudioBank,
    horn: VehicleHornType,
    signature?: VehicleAudioSignature,
    profile?: VehicleSoundProfile,
    explicitClass?: V96AudioEngineClass
  ): void {
    this.activeBank = bank;
    this.activeEngineClass = explicitClass ?? mapLegacyBankToV96Class(bank);
    if (profile) this.activeProfile = profile;
    this.activeHorn = horn;
    if (signature) {
      this.activeSignature = { ...signature };
    }
    this.lowRange4x4Active = false;
    this.sirenActive = false;

    // Lazy-fetch active vehicle's engine class + its specific horn
    void this.fetchTrackRaw(horn);
    void this.ensureEngineClassFetched(this.activeEngineClass);

    if (this.ctx) {
      void this.decodeTrack(horn);
      void this.mountEngineClassAsync(this.activeEngineClass);
    }
  }

  setSpecialAudio(active: boolean, ability: string): void {
    this.lowRange4x4Active = active && ability === '4x4_low';
    this.sirenActive = active && ability === 'siren';
    this.sirenTimerSec = 0;
    this.applySignatureEq();
  }

  setCricketsEnabled(enabled: boolean): void {
    this.cricketsEnabled = enabled;
    if (!enabled) this.stopCricketsBurst();
  }

  private applySignatureEq(): void {
    if (!this.ctx || !this.engineLowShelf || !this.engineMidEq || !this.engineTurboEq) return;
    const now = this.ctx.currentTime;
    const sig = this.activeSignature;
    const cfg = V96_ENGINE_CLASSES[this.activeEngineClass];
    const bassBoost = cfg.lowShelfDb * 0.55 + sig.exhaustBassDb * 0.45 + (this.lowRange4x4Active ? 2.4 : 0);
    this.engineLowShelf.frequency.setTargetAtTime(cfg.lowShelfHz, now, 0.05);
    this.engineLowShelf.gain.setTargetAtTime(bassBoost, now, 0.06);
    this.engineMidEq.gain.setTargetAtTime(sig.midPresenceDb, now, 0.06);
    this.engineTurboEq.gain.setTargetAtTime(sig.turboWhine * 5.2 - 1.4, now, 0.06);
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

    // Master DynamicsCompressorNode prevents any speaker clipping on mobile
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -16;
    this.limiter.knee.value = 20;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.004;
    this.limiter.release.value = 0.14;
    this.limiter.connect(this.ctx.destination);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.mixer.muted ? 0 : this.MASTER_VOLUME;
    this.masterGain.connect(this.limiter);

    this.engineBusGain = this.ctx.createGain();
    this.engineBusGain.gain.value = this.mixer.engine;
    this.engineBusGain.connect(this.masterGain);

    this.sfxBusGain = this.ctx.createGain();
    this.sfxBusGain.gain.value = this.mixer.sfx;
    this.sfxBusGain.connect(this.masterGain);

    this.weatherBusGain = this.ctx.createGain();
    this.weatherBusGain.gain.value = this.mixer.weather;
    this.weatherBusGain.connect(this.masterGain);

    // Engine EQ + Dynamic Load/Coast Lowpass Filter
    this.engineLowShelf = this.ctx.createBiquadFilter();
    this.engineLowShelf.type = 'lowshelf';
    this.engineLowShelf.frequency.value = 108;
    this.engineLowShelf.gain.value = this.activeSignature.exhaustBassDb;

    this.engineMidEq = this.ctx.createBiquadFilter();
    this.engineMidEq.type = 'peaking';
    this.engineMidEq.frequency.value = 560;
    this.engineMidEq.Q.value = 1.1;
    this.engineMidEq.gain.value = this.activeSignature.midPresenceDb;

    this.engineTurboEq = this.ctx.createBiquadFilter();
    this.engineTurboEq.type = 'highshelf';
    this.engineTurboEq.frequency.value = 2200;
    this.engineTurboEq.gain.value = this.activeSignature.turboWhine * 5.2 - 1.4;

    this.cabinFilter = this.ctx.createBiquadFilter();
    this.cabinFilter.type = 'lowpass';
    this.cabinFilter.frequency.value = 920;
    this.cabinFilter.Q.value = 0.6;

    this.engineLowShelf.connect(this.engineMidEq);
    this.engineMidEq.connect(this.engineTurboEq);
    this.engineTurboEq.connect(this.cabinFilter);
    this.cabinFilter.connect(this.engineBusGain);

    void this.bootstrapLazyAudio();
  }

  private createZeroCrossingLoop(
    key: AudioTrackKey,
    buf: AudioBuffer,
    initialGain: number,
    dest: AudioNode
  ): { source: AudioBufferSourceNode; gain: GainNode } {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = initialGain;
    gain.connect(dest);

    const meta = this.manifestMap.get(key);
    const defaultPad = Math.min(0.08, buf.duration * 0.08);
    const loopStart = Math.max(0.02, Math.min(buf.duration - 0.2, meta?.loopStart ?? defaultPad));
    const loopEnd = Math.max(
      loopStart + 0.16,
      Math.min(buf.duration - 0.02, meta?.loopEnd ?? buf.duration - defaultPad)
    );

    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.loopStart = loopStart;
    source.loopEnd = loopEnd;
    source.playbackRate.value = 1.0;
    source.connect(gain);
    source.start(0, loopStart);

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
    this.mountedClass = null;
  }

  private async mountEngineClassAsync(cls: V96AudioEngineClass): Promise<void> {
    if (!this.ctx || !this.engineLowShelf || !this.cabinFilter) return;
    if (this.mountedClass === cls && this.activeLayers.length > 0) {
      this.applySignatureEq();
      return;
    }

    const token = ++this.engineMountToken;
    const ready = await this.ensureEngineClassDecoded(cls);
    if (!ready || !this.ctx || !this.engineLowShelf || !this.cabinFilter) return;
    if (token !== this.engineMountToken || cls !== this.activeEngineClass) return;

    this.stopMountedEngineLayers();
    const cfg = V96_ENGINE_CLASSES[cls];
    const now = this.ctx.currentTime;

    this.applySignatureEq();
    this.cabinFilter.frequency.setTargetAtTime(cfg.coastCutoffHz, now, 0.06);

    for (let i = 0; i < cfg.layers.length; i++) {
      const spec = cfg.layers[i];
      const buf = this.decodedBuffers.get(spec.key);
      if (!buf) continue;
      const initGain = i === 0 ? 0.22 * cfg.gainScale : 0.0001;
      const node = this.createZeroCrossingLoop(spec.key, buf, initGain, this.engineLowShelf);
      this.activeLayers.push({ spec, source: node.source, gain: node.gain });
    }
    this.mountedClass = cls;
  }

  private async bootstrapLazyAudio(): Promise<void> {
    await this.manifestPromise;
    if (!this.ctx || !this.sfxBusGain || !this.weatherBusGain) return;

    // 1. Mount ONLY the active vehicle's engine class first (3 tiny .m4a loops)
    void this.mountEngineClassAsync(this.activeEngineClass);

    // 2. Decode core SFX & continuous road loops (tire_screech + gravel_offroad)
    await Promise.all([
      ...CORE_SFX_KEYS.map((k) => this.decodeTrack(k)),
      this.decodeTrack(this.activeHorn),
    ]);

    if (!this.coreLoopsStarted && this.ctx && this.sfxBusGain) {
      this.coreLoopsStarted = true;
      const tireBuf = this.decodedBuffers.get('tire_screech');
      if (tireBuf) {
        const tireFilter = this.ctx.createBiquadFilter();
        tireFilter.type = 'lowpass';
        tireFilter.frequency.value = 2600;
        tireFilter.connect(this.sfxBusGain);
        const loop = this.createZeroCrossingLoop('tire_screech', tireBuf, 0.0001, tireFilter);
        this.tireSlipGain = loop.gain;
        this.tireSlipSource = loop.source;
      }

      const gravelBuf = this.decodedBuffers.get('gravel_offroad');
      if (gravelBuf) {
        const gravelFilter = this.ctx.createBiquadFilter();
        gravelFilter.type = 'bandpass';
        gravelFilter.frequency.value = 950;
        gravelFilter.Q.value = 0.55;
        gravelFilter.connect(this.sfxBusGain);
        const loop = this.createZeroCrossingLoop('gravel_offroad', gravelBuf, 0.0001, gravelFilter);
        this.gravelGain = loop.gain;
        this.gravelSource = loop.source;
      }
    }

    // 3. Lazy-load living world ambience in background after core is ready
    void this.startAmbienceLoops();
  }

  private async startAmbienceLoops(): Promise<void> {
    if (this.ambienceLoopsStarted || !this.ctx || !this.weatherBusGain) return;
    this.ambienceLoopsStarted = true;

    await Promise.all(AMBIENCE_KEYS.map((k) => this.decodeTrack(k)));
    if (!this.ctx || !this.weatherBusGain) return;

    const rainBuf = this.decodedBuffers.get('rain_in_car');
    if (rainBuf && !this.rainGain) {
      this.rainGain = this.createZeroCrossingLoop('rain_in_car', rainBuf, 0.0001, this.weatherBusGain).gain;
    }
    const wiperBuf = this.decodedBuffers.get('wiper');
    if (wiperBuf && !this.wiperGain) {
      const wiperFilter = this.ctx.createBiquadFilter();
      wiperFilter.type = 'lowpass';
      wiperFilter.frequency.value = 1450;
      wiperFilter.connect(this.weatherBusGain);
      this.wiperGain = this.createZeroCrossingLoop('wiper', wiperBuf, 0.0001, wiperFilter).gain;
    }
    const wallaBuf = this.decodedBuffers.get('walla');
    if (wallaBuf && !this.wallaGain) {
      const wallaFilter = this.ctx.createBiquadFilter();
      wallaFilter.type = 'lowpass';
      wallaFilter.frequency.value = 1650;
      wallaFilter.connect(this.weatherBusGain);
      this.wallaGain = this.createZeroCrossingLoop('walla', wallaBuf, 0.0001, wallaFilter).gain;
    }
    const leavesBuf = this.decodedBuffers.get('leaves');
    if (leavesBuf && !this.leavesGain) {
      this.leavesGain = this.createZeroCrossingLoop('leaves', leavesBuf, 0.0001, this.weatherBusGain).gain;
    }

    this.applyAmbienceTargets();
  }

  // =========================================================================
  // MIXER CONTROLS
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
  // EQUAL-POWER SIN/COS RPM CROSSFADE + DYNAMIC LOAD/COAST LOWPASS FILTER
  // =========================================================================
  updateEngine(rpmNorm: number, throttle: number, speedKmh: number, gearLabel = 'D1'): void {
    if (!this.ctx || !this.cabinFilter || this.activeLayers.length === 0) return;
    const now = this.ctx.currentTime;
    const cfg = V96_ENGINE_CLASSES[this.activeEngineClass];

    const gearNum = gearLabel.startsWith('D') ? Number(gearLabel.slice(1)) || 1 : 1;
    if (gearNum > this.lastGearIndex && speedKmh > 18) {
      this.shiftDipTimer = 0.24;
    }
    this.lastGearIndex = gearNum;
    if (this.shiftDipTimer > 0) {
      this.shiftDipTimer = Math.max(0, this.shiftDipTimer - 0.016);
    }

    const rawRpmNorm = Math.max(0.08, Math.min(1.0, rpmNorm));
    const shiftFactor = this.shiftDipTimer > 0 ? 0.70 : 1.0;
    const targetNorm = Math.max(0.08, rawRpmNorm * shiftFactor);
    const lerpSpeed = targetNorm < this.smoothedRpmNorm ? 0.11 : 0.16;
    this.smoothedRpmNorm += (targetNorm - this.smoothedRpmNorm) * lerpSpeed;

    const rpm = cfg.minRpm + ((this.smoothedRpmNorm - 0.08) / 0.92) * (cfg.maxRpm - cfg.minRpm);
    const layers = this.activeLayers;
    const count = layers.length;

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
    // True Equal-Power Crossfade (cos^2 + sin^2 === 1)
    const wLo = Math.cos(t * Math.PI * 0.5);
    const wHi = Math.sin(t * Math.PI * 0.5);

    const clampedThrottle = Math.max(0, Math.min(1, throttle));
    this.lastThrottleLoad += (clampedThrottle - this.lastThrottleLoad) * 0.14;

    const sig = this.activeSignature;
    const speedNorm = Math.min(1, speedKmh / 130);
    const idleBody = 0.21 + sig.idleRumble * 0.05;
    const masterLayerLevel = (idleBody + this.lastThrottleLoad * 0.22 + speedNorm * 0.07) * cfg.gainScale;

    for (let i = 0; i < count; i++) {
      const layer = layers[i];
      let weight = 0;
      if (i === loIdx && i === hiIdx) weight = 1;
      else if (i === loIdx) weight = wLo;
      else if (i === hiIdx) weight = wHi;

      const targetGain = Math.max(0.0001, weight * masterLayerLevel);
      // Narrow, natural pitch shift range (0.76x .. 1.32x) across 3 real RPM layers!
      const rawRate = (rpm / layer.spec.baseRpm) * cfg.pitchMult * Math.max(0.90, Math.min(1.12, sig.basePitch));
      const clampedRate = Math.max(0.76, Math.min(1.32, rawRate));

      layer.gain.gain.setTargetAtTime(targetGain, now, 0.08);
      layer.source.playbackRate.setTargetAtTime(clampedRate, now, 0.08);
    }

    // Dynamic Load vs Coast Lowpass Filter:
    // Opens sharply when pressing throttle (Load) and warms/closes when lifting off (Coast)!
    const loadMix = Math.min(1, this.lastThrottleLoad * 0.80 + speedNorm * 0.25);
    const cutoff = cfg.coastCutoffHz + loadMix * (cfg.loadCutoffHz - cfg.coastCutoffHz);
    this.lastLoadCoastCutoffHz = cutoff;
    this.cabinFilter.frequency.setTargetAtTime(cutoff, now, 0.09);

    this.tickAmbientAndSiren(0.016, speedKmh);
  }

  // =========================================================================
  // AUTOMATIC OFF-ROAD GRAVEL / DIRT LOOP & SLIP-ANGLE TIRE SCREECH
  // =========================================================================
  updateRoadGravel(isOffroad: boolean, speedKmh: number): void {
    const active = isOffroad && speedKmh > 4 ? Math.min(1, (speedKmh - 4) / 55) : 0;
    const targetGain = active > 0 ? Math.min(0.30, 0.05 + active * 0.25) : 0.0001;
    this.lastGravelGain = active > 0 ? targetGain : 0;

    if (!this.ctx || !this.gravelGain) return;
    const now = this.ctx.currentTime;
    this.gravelGain.gain.setTargetAtTime(targetGain, now, active > 0 ? 0.09 : 0.14);
    if (this.gravelSource) {
      const rate = 0.82 + active * 0.44;
      this.gravelSource.playbackRate.setTargetAtTime(rate, now, 0.10);
    }
  }

  updateTireSlip(slipIntensity: number, speedKmh: number): void {
    const active = speedKmh >= 18 && slipIntensity >= 0.14 ? Math.min(1, slipIntensity) : 0;
    const target = active > 0 ? Math.min(0.24, active * 0.24) : 0.0001;
    this.lastTireSlipGain = active > 0 ? target : 0;
    if (!this.ctx || !this.tireSlipGain) return;
    const now = this.ctx.currentTime;
    this.tireSlipGain.gain.setTargetAtTime(target, now, active > 0 ? 0.045 : 0.07);
    if (this.tireSlipSource) {
      const rate = 0.88 + Math.min(0.26, active * 0.18 + (speedKmh / 140) * 0.10);
      this.tireSlipSource.playbackRate.setTargetAtTime(rate, now, 0.06);
    }
  }

  updateBrake(intensity: number, speedKmh: number): void {
    this.updateTireSlip(speedKmh >= 65 && intensity > 0.5 ? intensity : 0, speedKmh);
  }

  // =========================================================================
  // LIVING WORLD AMBIENCE
  // =========================================================================
  setWeather(weatherId: 'morning' | 'sunset' | 'night' | 'rain'): void {
    const changed = weatherId !== this.currentWeather;
    this.currentWeather = weatherId;
    if (weatherId !== 'night') {
      this.stopCricketsBurst();
    } else if (changed) {
      this.stopCricketsBurst();
      this.cricketsNextBurstSec = 15 + Math.random() * 15;
    }
    this.applyAmbienceTargets();
  }

  setRain(active: boolean): void {
    if (active) this.setWeather('rain');
    else if (this.currentWeather === 'rain') this.setWeather('sunset');
  }

  updateZoneAmbience(zone: string): void {
    if (zone === this.currentZone) return;
    this.currentZone = zone;
    this.applyAmbienceTargets();
  }

  private computeCricketsBurstGain(speedKmh: number): number {
    if (speedKmh <= 15) return 0.045;
    if (speedKmh >= 25) return 0.008;
    const t = (speedKmh - 15) / 10;
    return 0.045 + (0.008 - 0.045) * t;
  }

  private startCricketsBurst(speedKmh: number): void {
    if (!this.ctx || !this.weatherBusGain || !this.cricketsEnabled) return;
    const buf = this.decodedBuffers.get('crickets');
    if (!buf) return;
    this.stopCricketsBurst();

    const durSec = Math.min(buf.duration - 0.2, 3.0 + Math.random() * 1.5);
    const targetGain = this.computeCricketsBurstGain(speedKmh);
    const now = this.ctx.currentTime;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(targetGain, now + 0.65);
    gain.gain.setValueAtTime(targetGain, now + Math.max(0.9, durSec - 0.75));
    gain.gain.linearRampToValueAtTime(0.0001, now + durSec);
    gain.connect(this.weatherBusGain);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = false;
    src.connect(gain);
    src.start(now, 0.08, durSec);
    src.onended = () => {
      if (this.cricketsBurstSource === src) {
        this.cricketsBurstSource = null;
        this.cricketsBurstGain = null;
        this.cricketsCurrentGain = 0;
        this.cricketsBurstRemainingSec = 0;
      }
    };

    this.cricketsBurstSource = src;
    this.cricketsBurstGain = gain;
    this.cricketsBurstRemainingSec = durSec;
    this.cricketsCurrentGain = targetGain;
    this.cricketsBurstCount++;
    this.cricketsNextBurstSec = 18 + Math.random() * 15;
  }

  private stopCricketsBurst(): void {
    const oldSrc = this.cricketsBurstSource;
    const oldGain = this.cricketsBurstGain;
    this.cricketsBurstSource = null;
    this.cricketsBurstGain = null;
    this.cricketsBurstRemainingSec = 0;
    this.cricketsCurrentGain = 0;
    if (oldGain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setTargetAtTime(0.0001, now, 0.08);
      } catch {
        // ignore
      }
    }
    if (oldSrc && this.ctx) {
      try {
        oldSrc.stop(this.ctx.currentTime + 0.15);
      } catch {
        // ignore
      }
    }
  }

  private tickAmbientAndSiren(dt: number, speedKmh: number): void {
    this.currentSpeedKmh = Math.max(0, speedKmh);

    if (this.currentWeather === 'night' && this.cricketsEnabled) {
      if (this.cricketsBurstRemainingSec > 0) {
        this.cricketsBurstRemainingSec = Math.max(0, this.cricketsBurstRemainingSec - dt);
        const liveGain = this.computeCricketsBurstGain(speedKmh);
        this.cricketsCurrentGain = this.cricketsBurstRemainingSec > 0 ? liveGain : 0;
        if (this.cricketsBurstGain && this.ctx) {
          this.cricketsBurstGain.gain.setTargetAtTime(liveGain, this.ctx.currentTime, 0.25);
        }
      } else {
        this.cricketsCurrentGain = 0;
        this.cricketsNextBurstSec -= dt;
        if (this.cricketsNextBurstSec <= 0) {
          this.startCricketsBurst(speedKmh);
        }
      }
    } else {
      this.cricketsCurrentGain = 0;
    }

    if (this.sirenActive && this.ctx && this.sfxBusGain) {
      this.sirenTimerSec -= dt;
      if (this.sirenTimerSec <= 0) {
        this.sirenTimerSec = 0.54;
        this.sirenToggle = !this.sirenToggle;
        const buf = this.decodedBuffers.get('horn_car');
        if (buf) {
          const now = this.ctx.currentTime;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.24, now + 0.03);
          g.gain.setValueAtTime(0.24, now + 0.36);
          g.gain.linearRampToValueAtTime(0.001, now + 0.44);
          g.connect(this.sfxBusGain);

          const src = this.ctx.createBufferSource();
          src.buffer = buf;
          src.playbackRate.value = this.sirenToggle ? 1.35 : 1.05;
          src.connect(g);
          src.start(now, 0.05, Math.min(0.42, buf.duration - 0.06));
          src.stop(now + 0.46);
        }
      }
    }
  }

  private applyAmbienceTargets(): void {
    const isRain = this.currentWeather === 'rain';
    const isNight = this.currentWeather === 'night';
    const isMountain = this.currentZone === 'badan_ascent' || this.currentZone === 'badan_mountain';
    const isCity = !isMountain;

    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(isRain ? 0.30 : 0.0001, now, 0.45);
    }
    if (this.wiperGain) {
      this.wiperGain.gain.setTargetAtTime(isRain ? 0.13 : 0.0001, now, 0.45);
    }
    if (this.wallaGain) {
      const targetWalla = isCity && !isRain ? (isNight ? 0.032 : 0.11) : 0.0001;
      this.wallaGain.gain.setTargetAtTime(targetWalla, now, 0.8);
    }
    if (this.leavesGain) {
      const targetLeaves = !isRain ? (isMountain ? 0.17 : isNight ? 0.055 : 0.0001) : 0.0001;
      this.leavesGain.gain.setTargetAtTime(targetLeaves, now, 0.8);
    }
  }

  // =========================================================================
  // REAL RECORDED FOLEY & 3-TIER CRASH SFX
  // =========================================================================
  private playOneShot(key: AudioTrackKey, volume: number, rate = 1.0): void {
    if (!this.ctx || !this.sfxBusGain) return;
    const buf = this.decodedBuffers.get(key);
    if (!buf) {
      void this.decodeTrack(key);
      return;
    }
    const now = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.connect(this.sfxBusGain);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(gain);
    src.start(now);
  }

  playDoorClose(): void {
    this.playOneShot('door_close', 0.46, 0.96 + Math.random() * 0.08);
  }

  playHandbrake(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastHandbrakeMs < 550) return;
    this.lastHandbrakeMs = nowMs;
    this.playOneShot('handbrake', 0.36, 0.97 + Math.random() * 0.06);
  }

  playBlinker(): void {
    this.playOneShot('blinker', 0.24, 1.0);
  }

  playAirBrakeRelease(): void {
    if (this.activeEngineClass !== 'diesel_pickup_truck') return;
    const nowMs = performance.now();
    if (nowMs - this.lastAirBrakeMs < 1800) return;
    this.lastAirBrakeMs = nowMs;
    this.playOneShot('handbrake', 0.22, 0.78);
  }

  playRepair(): void {
    this.playOneShot('door_close', 0.34, 1.18);
  }

  playCrash(impactSpeedKmh: number): void {
    if (!this.ctx || !this.sfxBusGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCrashAtMs < this.CRASH_COOLDOWN_MS) return;

    const tier: 'light' | 'medium' | 'heavy_glass' =
      impactSpeedKmh < 35 ? 'light' : impactSpeedKmh <= 85 ? 'medium' : 'heavy_glass';
    const primaryKey: AudioTrackKey =
      tier === 'light' ? 'crash_light' : tier === 'medium' ? 'crash_medium' : 'crash_heavy';
    const primaryBuf = this.decodedBuffers.get(primaryKey);
    if (!primaryBuf) return;

    this.lastCrashAtMs = nowMs;
    this.lastCrashTier = tier;
    const now = this.ctx.currentTime;
    const norm = Math.max(0.15, Math.min(1.0, impactSpeedKmh / 110));

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.65;
    filter.frequency.value = tier === 'light' ? 1150 : tier === 'medium' ? 2150 : 3200;

    const dur = Math.min(tier === 'light' ? 0.26 : tier === 'medium' ? 0.52 : 0.85, primaryBuf.duration);
    const peakGain = tier === 'light' ? 0.18 + norm * 0.10 : tier === 'medium' ? 0.32 + norm * 0.16 : 0.44 + norm * 0.14;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.010);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    const src = this.ctx.createBufferSource();
    src.buffer = primaryBuf;
    src.playbackRate.value = tier === 'light' ? 0.94 + Math.random() * 0.08 : 0.88 + Math.random() * 0.08;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBusGain);
    src.start(now);
    src.stop(now + dur + 0.03);

    if (tier === 'heavy_glass') {
      const glassBuf = this.decodedBuffers.get('crash_glass');
      if (glassBuf) {
        const gDur = Math.min(0.70, glassBuf.duration);
        const gGain = this.ctx.createGain();
        gGain.gain.setValueAtTime(0.001, now + 0.035);
        gGain.gain.linearRampToValueAtTime(0.28, now + 0.055);
        gGain.gain.exponentialRampToValueAtTime(0.001, now + 0.035 + gDur);
        const gSrc = this.ctx.createBufferSource();
        gSrc.buffer = glassBuf;
        gSrc.playbackRate.value = 0.96 + Math.random() * 0.08;
        gSrc.connect(gGain);
        gGain.connect(this.sfxBusGain);
        gSrc.start(now + 0.035);
        gSrc.stop(now + 0.05 + gDur);
      }
    }
  }

  playTrafficAngryHorn(hornType: VehicleHornType): void {
    if (!this.ctx || !this.sfxBusGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastTrafficHornMs < 1300) return;
    const buf = this.decodedBuffers.get(hornType) ?? this.decodedBuffers.get('horn_car');
    if (!buf) {
      void this.decodeTrack(hornType);
      return;
    }

    this.lastTrafficHornMs = nowMs;
    const now = this.ctx.currentTime;
    const dur = Math.min(buf.duration - 0.02, hornType === 'horn_truck' ? 0.34 : 0.44);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.30, now + 0.014);
    gain.gain.setValueAtTime(0.30, now + Math.max(0.05, dur - 0.04));
    gain.gain.linearRampToValueAtTime(0.001, now + dur);
    gain.connect(this.sfxBusGain);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    src.connect(gain);
    src.start(now, 0, dur);
    src.stop(now + dur + 0.02);
  }

  // =========================================================================
  // TRUE 3-STAGE HORN: ATTACK -> ZERO-CROSSING SUSTAIN LOOP -> 25ms RELEASE
  // =========================================================================
  setHorn(active: boolean): void {
    if (active === this.hornActive) return;
    this.hornActive = active;

    if (active) {
      this.hornPressedAtMs = performance.now();
      this.lastHornHoldMs = 0;

      const meta = this.manifestMap.get(this.activeHorn);
      const loopStart = meta?.loopStart ?? 0.085;
      const loopEnd = meta?.loopEnd ?? 0.36;
      const hornVol = this.activeHorn === 'horn_truck' ? 0.68 : 0.62;
      const pitchRate = this.activeHorn === 'horn_truck' ? 0.96 : 1.0;

      this.hornLoopWindow = [loopStart, loopEnd];
      this.hornLooping = true;

      if (!this.ctx || !this.sfxBusGain) return;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }

      const startHornWithBuffer = (hornBuf: AudioBuffer) => {
        if (!this.hornActive || !this.ctx || !this.sfxBusGain) return;
        this.stopHornNode(false);

        const safeLoopEnd = Math.min(hornBuf.duration - 0.025, loopEnd);
        const safeLoopStart = Math.max(0.02, Math.min(safeLoopEnd - 0.06, loopStart));

        const now = this.ctx.currentTime;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.0005, now);
        gain.gain.linearRampToValueAtTime(hornVol, now + 0.008);

        // Stage 1 (Attack): start at offset 0.0s so natural horn attack plays cleanly
        // Stage 2 (Sustain): loop seamlessly inside [safeLoopStart .. safeLoopEnd] while held!
        const src = this.ctx.createBufferSource();
        src.buffer = hornBuf;
        src.loop = true;
        src.loopStart = safeLoopStart;
        src.loopEnd = Math.max(safeLoopStart + 0.06, safeLoopEnd);
        src.playbackRate.value = pitchRate;
        src.connect(gain);
        gain.connect(this.sfxBusGain);
        src.start(now, 0);

        this.hornSource = src;
        this.hornGain = gain;
      };

      const hornBuf = this.decodedBuffers.get(this.activeHorn);
      if (hornBuf) {
        startHornWithBuffer(hornBuf);
      } else {
        void this.decodeTrack(this.activeHorn).then((buf) => {
          if (buf) startHornWithBuffer(buf);
        });
      }
    } else {
      if (this.hornPressedAtMs > 0) {
        this.lastHornHoldMs = Math.round(performance.now() - this.hornPressedAtMs);
      }
      this.hornLooping = false;
      // Stage 3 (Release): smooth 25ms release fade!
      this.stopHornNode(true);
    }
  }

  private stopHornNode(fadeOut = true): void {
    const oldSrc = this.hornSource;
    const oldGain = this.hornGain;
    this.hornSource = null;
    this.hornGain = null;

    const releaseSec = fadeOut ? this.HORN_RELEASE_SEC : 0.010;
    if (oldGain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(Math.max(0.0005, oldGain.gain.value), now);
        oldGain.gain.linearRampToValueAtTime(0.0001, now + releaseSec);
      } catch {
        // ignore
      }
    }
    if (oldSrc && this.ctx) {
      try {
        oldSrc.stop(this.ctx.currentTime + releaseSec + 0.008);
      } catch {
        // already ended
      }
    }
  }
}
