/**
 * QimmaDrive Web v8.5 — 10-Bank Real Automotive Audio Engine & Continuous Press-and-Hold Horns.
 *
 * Powered by 10 genuinely distinct open-licensed real-recorded engine sound banks
 * (coupled-carla + Speed Dreams 2 + Stunt Rally + Rigs of Rods) + 34 unique per-vehicle EQ/Pitch signatures:
 *   1. bank_v8_luxury          (V8 4.6L deep luxury roar — LC 300)
 *   2. bank_shas_classic       (Classic raw inline-6 — Shas 1985-2006, LC 80/90)
 *   3. bank_v6_modern          (Crisp modern V6 4.0L — Shas 2015+, Double-Cab, LC70 Short, Police)
 *   4. bank_old_4cyl_pickup    (Authentic vintage 4-cyl — Hilux 89-97, Corolla 95, Accent, Sunny)
 *   5. bank_modern_sedan       (3-layer Ford Petrol RPM — Corolla 08/19+, Elantra, Yaris, Hilux 2010, Vitara, SantaFe, Voxy)
 *   6. bank_v6_sedan           (Sporty deep V6 sedan — Camry V6)
 *   7. bank_dabab_3cyl         (4-layer high-revving compact 3-cyl — Dabab Suzuki, Damas, Changan)
 *   8. bank_van_diesel         (5-layer Renault 2.8 dTi Turbo Diesel — HiAce H100/H200, H1, Hilux 2020+, Ambulance)
 *   9. bank_bus_coaster        (Medium bus/cargo diesel — Coaster Bus, Dyna Cargo)
 *  10. bank_heavy_truck_diesel (3-layer Rigs of Rods heavy truck diesel + air brake — Water Tankers & Dump Truck)
 *
 * - True continuous Press-and-Hold Horns (loopStart/loopEnd steady-state sustain until finger release)
 * - ZERO oscillator synthesis anywhere in the entire project!
 */

import {
  EngineAudioBank,
  VehicleAudioSignature,
  VehicleHornType,
  VehicleSoundProfile,
} from './vehicleCatalog';

export type AudioTrackKey =
  // Coupled-Carla Petrol (3 layers -> bank_modern_sedan)
  | 'petrol_idle'
  | 'petrol_1950'
  | 'petrol_2900'
  // Coupled-Carla Turbo Diesel (5 layers -> bank_van_diesel)
  | 'diesel_idle'
  | 'diesel_1600'
  | 'diesel_2050'
  | 'diesel_2500'
  | 'diesel_3050'
  // Coupled-Carla Compact 3-cyl (4 layers -> bank_dabab_3cyl)
  | 'motorbike_idle'
  | 'motorbike_2700'
  | 'motorbike_3600'
  | 'motorbike_4600'
  // 7 Additional Genuine Open-Source Real-Recorded Engine Banks (v8.5-web!)
  | 'v8_luxury'
  | 'shas_classic'
  | 'v6_modern'
  | 'old_4cyl_pickup'
  | 'v6_sedan'
  | 'bus_coaster'
  | 'heavy_truck_idle'
  | 'heavy_truck_mid'
  | 'heavy_truck_high'
  // Horns & Mechanical Events
  | 'horn_car'
  | 'horn_bus'
  | 'horn_truck'
  | 'air_brake'
  | 'wiper'
  | 'crash'
  | 'crash_light'
  | 'crash_medium'
  | 'crash_heavy'
  | 'crash_glass'
  | 'brake'
  // Living World & Nature Ambience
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

interface LayerSpec {
  key: AudioTrackKey;
  baseRpm: number;
}

interface BankConfig {
  id: EngineAudioBank;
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
  v8_luxury: './audio/engines/v8_luxury.mp3',
  shas_classic: './audio/engines/shas_classic.mp3',
  v6_modern: './audio/engines/v6_modern.mp3',
  old_4cyl_pickup: './audio/engines/old_4cyl_pickup.mp3',
  v6_sedan: './audio/engines/v6_sedan.mp3',
  bus_coaster: './audio/engines/bus_coaster.mp3',
  heavy_truck_idle: './audio/engines/heavy_truck_idle.mp3',
  heavy_truck_mid: './audio/engines/heavy_truck_mid.mp3',
  heavy_truck_high: './audio/engines/heavy_truck_high.mp3',
  horn_car: './audio/events/horn_car.mp3',
  horn_bus: './audio/events/horn_bus.mp3',
  horn_truck: './audio/events/horn_truck.mp3',
  air_brake: './audio/events/air_brake.mp3',
  wiper: './audio/events/wiper.mp3',
  crash: './audio/crash.mp3',
  crash_light: './audio/events/crash_light.mp3',
  crash_medium: './audio/events/crash_medium.mp3',
  crash_heavy: './audio/events/crash_heavy.mp3',
  crash_glass: './audio/events/crash_glass.mp3',
  brake: './audio/brake.mp3',
  rain_in_car: './audio/ambience/rain_in_car.mp3',
  walla: './audio/ambience/walla.mp3',
  leaves: './audio/ambience/leaves.mp3',
  crickets: './audio/ambience/crickets.mp3',
};

const ALL_TRACK_KEYS = Object.keys(DEFAULT_AUDIO_URLS) as AudioTrackKey[];

export const ENGINE_BANKS: Record<EngineAudioBank, BankConfig> = {
  bank_v8_luxury: {
    id: 'bank_v8_luxury',
    labelAr: 'هدير V8 4.6L فاخر',
    layers: [{ key: 'v8_luxury', baseRpm: 2150 }],
    minRpm: 920,
    maxRpm: 3450,
    pitchMult: 0.88,
    lowShelfDb: 4.8,
    lowShelfHz: 110,
    cutoffIdleHz: 940,
    cutoffFullHz: 2800,
    gainScale: 0.84,
  },
  bank_shas_classic: {
    id: 'bank_shas_classic',
    labelAr: 'شاص 6 سلندر كلاسيكي خشن',
    layers: [{ key: 'shas_classic', baseRpm: 2050 }],
    minRpm: 900,
    maxRpm: 3300,
    pitchMult: 0.90,
    lowShelfDb: 4.5,
    lowShelfHz: 115,
    cutoffIdleHz: 960,
    cutoffFullHz: 2680,
    gainScale: 0.84,
  },
  bank_v6_modern: {
    id: 'bank_v6_modern',
    labelAr: 'V6 4.0L حديث نشيط',
    layers: [{ key: 'v6_modern', baseRpm: 2200 }],
    minRpm: 960,
    maxRpm: 3650,
    pitchMult: 0.94,
    lowShelfDb: 3.4,
    lowShelfHz: 115,
    cutoffIdleHz: 1020,
    cutoffFullHz: 2850,
    gainScale: 0.82,
  },
  bank_old_4cyl_pickup: {
    id: 'bank_old_4cyl_pickup',
    labelAr: '4 سلندر كلاسيكي قديم',
    layers: [{ key: 'old_4cyl_pickup', baseRpm: 2250 }],
    minRpm: 1000,
    maxRpm: 3750,
    pitchMult: 0.96,
    lowShelfDb: 1.5,
    lowShelfHz: 120,
    cutoffIdleHz: 1050,
    cutoffFullHz: 2700,
    gainScale: 0.80,
  },
  bank_modern_sedan: {
    id: 'bank_modern_sedan',
    labelAr: 'بنزين 4 سلندر حديث (3 طبقات)',
    layers: [
      { key: 'petrol_idle', baseRpm: 860 },
      { key: 'petrol_1950', baseRpm: 1950 },
      { key: 'petrol_2900', baseRpm: 2900 },
    ],
    minRpm: 880,
    maxRpm: 3500,
    pitchMult: 1.06,
    lowShelfDb: -0.5,
    lowShelfHz: 115,
    cutoffIdleHz: 1080,
    cutoffFullHz: 2820,
    gainScale: 0.88,
  },
  bank_v6_sedan: {
    id: 'bank_v6_sedan',
    labelAr: 'سيدان V6 رياضي عميق',
    layers: [{ key: 'v6_sedan', baseRpm: 2250 }],
    minRpm: 980,
    maxRpm: 3850,
    pitchMult: 0.96,
    lowShelfDb: 3.0,
    lowShelfHz: 118,
    cutoffIdleHz: 1080,
    cutoffFullHz: 2950,
    gainScale: 0.82,
  },
  bank_dabab_3cyl: {
    id: 'bank_dabab_3cyl',
    labelAr: 'دباب 3 سلندر خفيف (4 طبقات)',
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
    cutoffFullHz: 2280,
    gainScale: 0.84,
  },
  bank_van_diesel: {
    id: 'bank_van_diesel',
    labelAr: 'فان تيربو ديزل (5 طبقات)',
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
    lowShelfDb: 2.4,
    lowShelfHz: 108,
    cutoffIdleHz: 950,
    cutoffFullHz: 2550,
    gainScale: 0.90,
  },
  bank_bus_coaster: {
    id: 'bank_bus_coaster',
    labelAr: 'ديزل حافلات وشاحنات متوسطة',
    layers: [{ key: 'bus_coaster', baseRpm: 1900 }],
    minRpm: 850,
    maxRpm: 3050,
    pitchMult: 0.88,
    lowShelfDb: 4.2,
    lowShelfHz: 105,
    cutoffIdleHz: 880,
    cutoffFullHz: 2350,
    gainScale: 0.84,
  },
  bank_heavy_truck_diesel: {
    id: 'bank_heavy_truck_diesel',
    labelAr: 'ديزل شاحنات ثقيل (3 طبقات + فرامل هواء)',
    layers: [
      { key: 'heavy_truck_idle', baseRpm: 760 },
      { key: 'heavy_truck_mid', baseRpm: 1650 },
      { key: 'heavy_truck_high', baseRpm: 2650 },
    ],
    minRpm: 720,
    maxRpm: 2900,
    pitchMult: 0.95,
    lowShelfDb: 5.4,
    lowShelfHz: 96,
    cutoffIdleHz: 820,
    cutoffFullHz: 2300,
    gainScale: 0.92,
  },
};

export const ALL_ENGINE_BANK_IDS = Object.keys(ENGINE_BANKS) as EngineAudioBank[];

const MIXER_STORAGE_KEY = 'qimmadrive_audio_mixer_v8_5';

export class RealAudioEngine {
  private ctx: AudioContext | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private engineBusGain: GainNode | null = null;
  private sfxBusGain: GainNode | null = null;
  private weatherBusGain: GainNode | null = null;

  // Dynamic 34-Vehicle Unique Engine Tone Chain:
  // active layers -> engineLowShelf (exhaustBassDb) -> engineMidEq (midPresenceDb) -> engineTurboEq (turboWhine) -> cabinFilter -> engineBusGain
  private engineLowShelf: BiquadFilterNode | null = null;
  private engineMidEq: BiquadFilterNode | null = null;
  private engineTurboEq: BiquadFilterNode | null = null;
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

  // Intermittent Night Crickets Burst Scheduler (NEVER continuous!)
  private cricketsBurstSource: AudioBufferSourceNode | null = null;
  private cricketsBurstGain: GainNode | null = null;
  private cricketsNextBurstSec = 18;
  private cricketsBurstRemainingSec = 0;
  private cricketsBurstCount = 0;
  cricketsEnabled = true;

  // Continuous Press-and-Hold Horn & Emergency Siren Control
  private hornSource: AudioBufferSourceNode | null = null;
  private hornGain: GainNode | null = null;
  private hornActive = false;
  private hornLooping = false;
  private hornLoopWindow: [number, number] = [0.06, 0.21];
  private hornPressedAtMs = 0;
  private lastHornHoldMs = 0;
  private sirenActive = false;
  private sirenTimerSec = 0;
  private sirenToggle = false;
  private lastTrafficHornMs = 0;
  private lastAirBrakeMs = 0;

  private unlocked = false;
  private decodedReady = false;

  // Current vehicle bank, profile, horn type & unique per-model EQ/Pitch signature
  activeBank: EngineAudioBank = 'bank_v6_modern';
  activeProfile: VehicleSoundProfile = 'shas_4x4';
  activeHorn: VehicleHornType = 'horn_car';
  activeSignature: VehicleAudioSignature = {
    basePitch: 1.01,
    exhaustBassDb: 4.4,
    midPresenceDb: 1.2,
    turboWhine: 0.24,
    idleRumble: 0.78,
  };
  private lowRange4x4Active = false;
  private mountedBank: EngineAudioBank | null = null;

  // Ambience state
  private currentWeather: 'morning' | 'sunset' | 'night' | 'rain' = 'sunset';
  private currentZone = 'city_start';
  private currentSpeedKmh = 0;
  private cricketsCurrentGain = 0;
  private lastTireSlipGain = 0;

  // Gear-shift RPM smoothing & Crash cooldown
  private smoothedRpmNorm = 0.14;
  private lastGearIndex = 1;
  private shiftDipTimer = 0;
  private lastCrashAtMs = 0;
  private readonly CRASH_COOLDOWN_MS = 850;

  // Comfortable Master Volume through DynamicsCompressor
  private readonly MASTER_VOLUME = 0.36;

  mixer: AudioMixerSettings = {
    engine: 0.80,
    sfx: 0.88,
    weather: 0.74,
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

  getLoadedEngineBankCount(): number {
    let count = 0;
    for (const bankId of ALL_ENGINE_BANK_IDS) {
      const cfg = ENGINE_BANKS[bankId];
      if (cfg.layers.every((l) => this.rawBuffers.has(l.key))) {
        count++;
      }
    }
    return count;
  }

  getAudioAudit(): {
    version: string;
    distinctEngineAudioBanks: number;
    loadedEngineBanks: EngineAudioBank[];
    activeEngineBank: EngineAudioBank;
    activeBankLabelAr: string;
    activeProfile: VehicleSoundProfile;
    activeHorn: VehicleHornType;
    activeSignature: VehicleAudioSignature;
    hornActive: boolean;
    hornLooping: boolean;
    hornLoopWindow: [number, number];
    hornHoldMs: number;
    sirenActive: boolean;
    activeEngineLayerKeys: AudioTrackKey[];
    masterDefaultGain: number;
    mixer: AudioMixerSettings;
    crashCooldownMs: number;
    brakeThresholdKmh: number;
    currentZone: string;
    currentWeather: string;
    currentSpeedKmh: number;
    cricketsContinuousLoop: boolean;
    cricketsEnabled: boolean;
    cricketsDefaultGain: number;
    cricketsCurrentGain: number;
    cricketsBurstCount: number;
    cricketsBurstSlowGain: number;
    cricketsBurstMovingGain: number;
    tireSlipGain: number;
    tracks: AudioTrackStatus[];
  } {
    const bankCfg = ENGINE_BANKS[this.activeBank];
    const loadedBanks = ALL_ENGINE_BANK_IDS.filter((id) =>
      ENGINE_BANKS[id].layers.every((l) => this.rawBuffers.has(l.key))
    );
    const liveHoldMs = this.hornActive ? Math.round(performance.now() - this.hornPressedAtMs) : this.lastHornHoldMs;
    return {
      version: 'v8.5-web',
      distinctEngineAudioBanks: loadedBanks.length,
      loadedEngineBanks: loadedBanks,
      activeEngineBank: this.activeBank,
      activeBankLabelAr: bankCfg.labelAr,
      activeProfile: this.activeProfile,
      activeHorn: this.activeHorn,
      activeSignature: { ...this.activeSignature },
      hornActive: this.hornActive,
      hornLooping: this.hornLooping,
      hornLoopWindow: [...this.hornLoopWindow] as [number, number],
      hornHoldMs: liveHoldMs,
      sirenActive: this.sirenActive,
      activeEngineLayerKeys: bankCfg.layers.map((l) => l.key),
      masterDefaultGain: this.MASTER_VOLUME,
      mixer: { ...this.mixer },
      crashCooldownMs: this.CRASH_COOLDOWN_MS,
      brakeThresholdKmh: 65,
      currentZone: this.currentZone,
      currentWeather: this.currentWeather,
      currentSpeedKmh: Number(this.currentSpeedKmh.toFixed(1)),
      cricketsContinuousLoop: false,
      cricketsEnabled: this.cricketsEnabled,
      cricketsDefaultGain: 0,
      cricketsCurrentGain: Number(this.cricketsCurrentGain.toFixed(4)),
      cricketsBurstCount: this.cricketsBurstCount,
      cricketsBurstSlowGain: 0.05,
      cricketsBurstMovingGain: 0.008,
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
   * Immediately switches the active real-recorded engine bank (out of 10 banks),
   * horn type, and unique per-model 3-band EQ/Pitch signature!
   */
  setVehicleAudio(
    bank: EngineAudioBank,
    horn: VehicleHornType,
    signature?: VehicleAudioSignature,
    profile?: VehicleSoundProfile
  ): void {
    this.activeBank = ENGINE_BANKS[bank] ? bank : 'bank_v6_modern';
    if (profile) this.activeProfile = profile;
    this.activeHorn = horn;
    if (signature) {
      this.activeSignature = { ...signature };
    }
    this.lowRange4x4Active = false;
    this.sirenActive = false;
    if (this.decodedReady && this.ctx) {
      this.mountEngineBank(this.activeBank);
      this.applySignatureEq();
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
    const cfg = ENGINE_BANKS[this.activeBank];
    const bassBoost = cfg.lowShelfDb * 0.45 + sig.exhaustBassDb * 0.65 + (this.lowRange4x4Active ? 2.4 : 0);
    this.engineLowShelf.gain.setTargetAtTime(bassBoost, now, 0.06);
    this.engineMidEq.gain.setTargetAtTime(sig.midPresenceDb, now, 0.06);
    this.engineTurboEq.gain.setTargetAtTime(sig.turboWhine * 6.5 - 1.6, now, 0.06);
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

    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -18;
    this.limiter.knee.value = 22;
    this.limiter.ratio.value = 9;
    this.limiter.attack.value = 0.005;
    this.limiter.release.value = 0.16;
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

    this.engineLowShelf = this.ctx.createBiquadFilter();
    this.engineLowShelf.type = 'lowshelf';
    this.engineLowShelf.frequency.value = 115;
    this.engineLowShelf.gain.value = this.activeSignature.exhaustBassDb;

    this.engineMidEq = this.ctx.createBiquadFilter();
    this.engineMidEq.type = 'peaking';
    this.engineMidEq.frequency.value = 580;
    this.engineMidEq.Q.value = 1.1;
    this.engineMidEq.gain.value = this.activeSignature.midPresenceDb;

    this.engineTurboEq = this.ctx.createBiquadFilter();
    this.engineTurboEq.type = 'highshelf';
    this.engineTurboEq.frequency.value = 2100;
    this.engineTurboEq.gain.value = this.activeSignature.turboWhine * 6.5 - 1.6;

    this.cabinFilter = this.ctx.createBiquadFilter();
    this.cabinFilter.type = 'lowpass';
    this.cabinFilter.frequency.value = 980;
    this.cabinFilter.Q.value = 0.55;

    this.engineLowShelf.connect(this.engineMidEq);
    this.engineMidEq.connect(this.engineTurboEq);
    this.engineTurboEq.connect(this.cabinFilter);
    this.cabinFilter.connect(this.engineBusGain);

    this.decodeAndStartAll();
  }

  private createGaplessLoop(
    buf: AudioBuffer,
    initialGain: number,
    dest: AudioNode
  ): { source: AudioBufferSourceNode; gain: GainNode } {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = initialGain;
    gain.connect(dest);

    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    const pad = Math.min(0.055, buf.duration * 0.08);
    source.loopStart = pad;
    source.loopEnd = Math.max(pad + 0.18, buf.duration - pad);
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
    this.mountedBank = null;
  }

  private mountEngineBank(bankId: EngineAudioBank): void {
    if (!this.ctx || !this.engineLowShelf || !this.cabinFilter) return;
    if (this.mountedBank === bankId && this.activeLayers.length > 0) {
      this.applySignatureEq();
      return;
    }

    this.stopMountedEngineLayers();
    const cfg = ENGINE_BANKS[bankId];
    const now = this.ctx.currentTime;

    this.engineLowShelf.frequency.setTargetAtTime(cfg.lowShelfHz, now, 0.05);
    this.applySignatureEq();
    this.cabinFilter.frequency.setTargetAtTime(cfg.cutoffIdleHz, now, 0.06);

    for (let i = 0; i < cfg.layers.length; i++) {
      const spec = cfg.layers[i];
      const buf = this.decodedBuffers.get(spec.key);
      if (!buf) continue;
      const initGain = i === 0 ? 0.24 * cfg.gainScale : 0.0001;
      const node = this.createGaplessLoop(buf, initGain, this.engineLowShelf);
      this.activeLayers.push({ spec, source: node.source, gain: node.gain });
    }
    this.mountedBank = bankId;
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

    this.mountEngineBank(this.activeBank);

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
  // 10-BANK REAL ENGINE RPM CROSSFADE + 5-SPEED GEAR SHIFT + LIVELY CABIN FILTER
  // =========================================================================
  updateEngine(rpmNorm: number, throttle: number, speedKmh: number, gearLabel = 'D1'): void {
    if (!this.ctx || !this.cabinFilter || !this.decodedReady || this.activeLayers.length === 0) return;
    const now = this.ctx.currentTime;
    const cfg = ENGINE_BANKS[this.activeBank];

    const gearNum = gearLabel.startsWith('D') ? Number(gearLabel.slice(1)) || 1 : 1;
    if (gearNum > this.lastGearIndex && speedKmh > 18) {
      this.shiftDipTimer = 0.25;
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
    const wLo = Math.cos(t * Math.PI * 0.5);
    const wHi = Math.sin(t * Math.PI * 0.5);

    const sig = this.activeSignature;
    const speedNorm = Math.min(1, speedKmh / 125);
    const idleBody = 0.20 + sig.idleRumble * 0.06;
    const masterLayerLevel = (idleBody + throttle * 0.20 + speedNorm * 0.09) * cfg.gainScale;

    // Single-layer banks sweep cleanly across a musical 0.52..1.52 pitch ratio;
    // multi-layer banks crossfade adjacent RPM recordings inside 0.72..1.38!
    const minRate = count === 1 ? 0.52 : 0.72;
    const maxRate = count === 1 ? 1.54 : 1.38;

    for (let i = 0; i < count; i++) {
      const layer = layers[i];
      let weight = 0;
      if (i === loIdx && i === hiIdx) weight = 1;
      else if (i === loIdx) weight = wLo;
      else if (i === hiIdx) weight = wHi;

      const targetGain = Math.max(0.0001, weight * masterLayerLevel);
      const rawRate = (rpm / layer.spec.baseRpm) * cfg.pitchMult * sig.basePitch;
      const clampedRate = Math.max(minRate, Math.min(maxRate, rawRate));

      layer.gain.gain.setTargetAtTime(targetGain, now, 0.09);
      layer.source.playbackRate.setTargetAtTime(clampedRate, now, 0.09);
    }

    const energy = Math.min(1, throttle * 0.72 + speedNorm * 0.38);
    const idleCut = cfg.cutoffIdleHz * (0.86 + (1 - sig.idleRumble) * 0.26);
    const fullCut = cfg.cutoffFullHz * (0.94 + sig.turboWhine * 0.20);
    const cutoff = idleCut + energy * (fullCut - idleCut);
    this.cabinFilter.frequency.setTargetAtTime(cutoff, now, 0.10);

    this.tickAmbientAndSiren(0.016, speedKmh);
  }

  // =========================================================================
  // LIVING AMBIENCE + INTERMITTENT ULTRA-SOFT NIGHT CRICKETS (NEVER CONTINUOUS!)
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
    if (speedKmh <= 15) return 0.048;
    if (speedKmh >= 25) return 0.008;
    const t = (speedKmh - 15) / 10;
    return 0.048 + (0.008 - 0.048) * t;
  }

  private startCricketsBurst(speedKmh: number): void {
    if (!this.ctx || !this.weatherBusGain || !this.decodedReady || !this.cricketsEnabled) return;
    const buf = this.decodedBuffers.get('crickets');
    if (!buf) return;
    this.stopCricketsBurst();

    const durSec = 3.0 + Math.random() * 2.0;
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
    const startOff = Math.random() * Math.max(0.1, buf.duration - durSec - 0.2);
    src.connect(gain);
    src.start(now, startOff, durSec);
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
    this.cricketsNextBurstSec = 15 + Math.random() * 15;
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

    if (this.currentWeather === 'night' && this.cricketsEnabled && this.decodedReady) {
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

    if (this.sirenActive && this.ctx && this.sfxBusGain && this.decodedReady) {
      this.sirenTimerSec -= dt;
      if (this.sirenTimerSec <= 0) {
        this.sirenTimerSec = 0.56;
        this.sirenToggle = !this.sirenToggle;
        const buf = this.decodedBuffers.get('horn_car');
        if (buf) {
          const now = this.ctx.currentTime;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.28, now + 0.03);
          g.gain.setValueAtTime(0.28, now + 0.42);
          g.gain.linearRampToValueAtTime(0.001, now + 0.50);
          g.connect(this.sfxBusGain);

          const src = this.ctx.createBufferSource();
          src.buffer = buf;
          src.playbackRate.value = this.sirenToggle ? 1.38 : 1.06;
          src.connect(g);
          src.start(now, 0.06, 0.50);
          src.stop(now + 0.52);
        }
      }
    }
  }

  private applyAmbienceTargets(): void {
    const isRain = this.currentWeather === 'rain';
    const isNight = this.currentWeather === 'night';
    const isMountain = this.currentZone === 'badan_ascent' || this.currentZone === 'badan_mountain';
    const isCity = !isMountain;

    if (!this.ctx || !this.decodedReady) return;
    const now = this.ctx.currentTime;

    if (this.rainGain) {
      this.rainGain.gain.setTargetAtTime(isRain ? 0.30 : 0.0001, now, 0.45);
    }
    if (this.wiperGain) {
      this.wiperGain.gain.setTargetAtTime(isRain ? 0.13 : 0.0001, now, 0.45);
    }
    if (this.wallaGain) {
      const targetWalla = isCity && !isRain ? (isNight ? 0.032 : 0.12) : 0.0001;
      this.wallaGain.gain.setTargetAtTime(targetWalla, now, 0.8);
    }
    if (this.leavesGain) {
      const targetLeaves = !isRain ? (isMountain ? 0.17 : isNight ? 0.055 : 0.0001) : 0.0001;
      this.leavesGain.gain.setTargetAtTime(targetLeaves, now, 0.8);
    }
  }

  // =========================================================================
  // SFX: TIRE DRIFT/BRAKE SLIP, MULTI-INTENSITY CRASH, HEAVY AIR BRAKE & REPAIR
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

  /** Subtle pneumatic air-brake hiss for heavy water tankers & dump trucks! */
  playAirBrakeRelease(): void {
    if (this.activeBank !== 'bank_heavy_truck_diesel') return;
    if (!this.ctx || !this.sfxBusGain || !this.decodedReady) return;
    const nowMs = performance.now();
    if (nowMs - this.lastAirBrakeMs < 1800) return;
    const buf = this.decodedBuffers.get('air_brake');
    if (!buf) return;

    this.lastAirBrakeMs = nowMs;
    const now = this.ctx.currentTime;
    const dur = Math.min(0.65, buf.duration);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    gain.connect(this.sfxBusGain);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 1.05;
    src.connect(gain);
    src.start(now, 0.02, dur);
    src.stop(now + dur + 0.02);
  }

  /**
   * 3-Tier Real Recorded Crash Audio System (v9-web, >=850ms cooldown, ZERO oscillators!):
   * - Tier 1 Light (< 35 km/h): subtle muffled graze/tap (crash_light)
   * - Tier 2 Medium (35-85 km/h): warm metallic dent crunch (crash_medium)
   * - Tier 3 Heavy (> 85 km/h): deep heavy impact (crash_heavy) + real glass shatter layer (crash_glass)
   */
  lastCrashTier: 'none' | 'light' | 'medium' | 'heavy_glass' = 'none';

  playCrash(impactSpeedKmh: number): void {
    if (!this.ctx || !this.sfxBusGain || !this.decodedReady) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCrashAtMs < this.CRASH_COOLDOWN_MS) return;

    const tier: 'light' | 'medium' | 'heavy_glass' =
      impactSpeedKmh < 35 ? 'light' : impactSpeedKmh <= 85 ? 'medium' : 'heavy_glass';
    const primaryKey: AudioTrackKey =
      tier === 'light' ? 'crash_light' : tier === 'medium' ? 'crash_medium' : 'crash_heavy';
    const primaryBuf = this.decodedBuffers.get(primaryKey) ?? this.decodedBuffers.get('crash');
    if (!primaryBuf) return;

    this.lastCrashAtMs = nowMs;
    this.lastCrashTier = tier;
    const now = this.ctx.currentTime;
    const norm = Math.max(0.15, Math.min(1.0, impactSpeedKmh / 110));

    const bassPunch = this.ctx.createBiquadFilter();
    bassPunch.type = 'lowshelf';
    bassPunch.frequency.value = 105;
    bassPunch.gain.value = tier === 'light' ? 1.8 : tier === 'medium' ? 4.2 : 6.0;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.65;
    filter.frequency.value = tier === 'light' ? 1200 : tier === 'medium' ? 2100 : 3200;

    const dur = Math.min(tier === 'light' ? 0.24 : tier === 'medium' ? 0.48 : 0.72, primaryBuf.duration);
    const peakGain = tier === 'light' ? 0.16 + norm * 0.10 : tier === 'medium' ? 0.30 + norm * 0.18 : 0.44 + norm * 0.14;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.010);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    const src = this.ctx.createBufferSource();
    src.buffer = primaryBuf;
    src.playbackRate.value = tier === 'light' ? 0.92 + Math.random() * 0.10 : tier === 'medium' ? 0.88 + Math.random() * 0.08 : 0.84 + Math.random() * 0.08;
    src.connect(bassPunch);
    bassPunch.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBusGain);
    src.start(now);
    src.stop(now + dur + 0.03);

    // Tier 3 Heavy (> 85 km/h): layer genuine recorded glass shatter slightly delayed by 35ms!
    if (tier === 'heavy_glass') {
      const glassBuf = this.decodedBuffers.get('crash_glass');
      if (glassBuf) {
        const gDur = Math.min(0.65, glassBuf.duration);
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

  /** Reactive angry traffic horn when player hits or cuts off a smart traffic bot! */
  playTrafficAngryHorn(hornType: VehicleHornType): void {
    if (!this.ctx || !this.sfxBusGain || !this.decodedReady) return;
    const nowMs = performance.now();
    if (nowMs - this.lastTrafficHornMs < 1300) return;
    const buf = this.decodedBuffers.get(hornType) ?? this.decodedBuffers.get('horn_car');
    if (!buf) return;

    this.lastTrafficHornMs = nowMs;
    const now = this.ctx.currentTime;
    const dur = hornType === 'horn_truck' ? 0.52 : 0.46;
    const offset = hornType === 'horn_car' ? 0.94 : 0.04;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.015);
    gain.gain.setValueAtTime(0.32, now + dur - 0.05);
    gain.gain.linearRampToValueAtTime(0.001, now + dur);
    gain.connect(this.sfxBusGain);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;
    src.connect(gain);
    src.start(now, offset, dur);
    src.stop(now + dur + 0.02);
  }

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
   * TRUE CONTINUOUS PRESS-AND-HOLD HORN (v8.5-web):
   * - Quick tap -> crisp "Beep!"
   * - Continuous hold -> loops seamlessly inside the steady-state horn sustain window
   *   until finger/key release, then fades out cleanly in 35ms!
   */
  setHorn(active: boolean): void {
    if (active === this.hornActive) return;
    this.hornActive = active;

    if (active) {
      this.hornPressedAtMs = performance.now();
      this.lastHornHoldMs = 0;

      // Determine exact steady-state sustain loop window for each horn type
      let startSec = 0.02;
      let loopStart = 0.06;
      let loopEnd = 0.21;
      let hornVol = 0.62;
      let pitchRate = 1.0;

      if (this.activeHorn === 'horn_car') {
        if (this.activeProfile === 'shas_4x4') {
          startSec = 0.02;
          loopStart = 0.06;
          loopEnd = 0.21;
          hornVol = 0.64;
          pitchRate = 0.98;
        } else if (this.activeProfile === 'dabab_mini') {
          startSec = 0.92;
          loopStart = 0.96;
          loopEnd = 1.26;
          hornVol = 0.56;
          pitchRate = 1.12;
        } else {
          startSec = 0.92;
          loopStart = 0.96;
          loopEnd = 1.26;
          hornVol = 0.60;
          pitchRate = 1.0;
        }
      } else if (this.activeHorn === 'horn_bus') {
        startSec = 0.04;
        loopStart = 0.10;
        loopEnd = 0.96;
        hornVol = 0.64;
        pitchRate = 1.0;
      } else if (this.activeHorn === 'horn_truck') {
        startSec = 0.02;
        loopStart = 0.06;
        loopEnd = 0.24;
        hornVol = 0.68;
        pitchRate = 0.96;
      }

      this.hornLoopWindow = [loopStart, loopEnd];
      this.hornLooping = true;

      if (!this.ctx || !this.sfxBusGain) return;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      const hornBuf = this.decodedBuffers.get(this.activeHorn);
      if (!hornBuf) return;
      this.stopHornNode(false);

      const safeLoopEnd = Math.min(hornBuf.duration - 0.03, loopEnd);
      const safeLoopStart = Math.min(safeLoopEnd - 0.06, loopStart);
      const safeStart = Math.min(safeLoopStart, startSec);

      const now = this.ctx.currentTime;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0005, now);
      gain.gain.linearRampToValueAtTime(hornVol, now + 0.010);

      const src = this.ctx.createBufferSource();
      src.buffer = hornBuf;
      src.loop = true;
      src.loopStart = Math.max(0.01, safeLoopStart);
      src.loopEnd = Math.max(src.loopStart + 0.08, safeLoopEnd);
      src.playbackRate.value = pitchRate;
      src.connect(gain);
      gain.connect(this.sfxBusGain);
      src.start(now, Math.max(0, safeStart));

      this.hornSource = src;
      this.hornGain = gain;
    } else {
      if (this.hornPressedAtMs > 0) {
        this.lastHornHoldMs = Math.round(performance.now() - this.hornPressedAtMs);
      }
      this.hornLooping = false;
      this.stopHornNode(true);
    }
  }

  private stopHornNode(fadeOut = true): void {
    const oldSrc = this.hornSource;
    const oldGain = this.hornGain;
    this.hornSource = null;
    this.hornGain = null;

    if (oldGain && this.ctx) {
      try {
        const now = this.ctx.currentTime;
        oldGain.gain.cancelScheduledValues(now);
        oldGain.gain.setValueAtTime(Math.max(0.0005, oldGain.gain.value), now);
        oldGain.gain.linearRampToValueAtTime(0.0001, now + (fadeOut ? 0.035 : 0.012));
      } catch {
        // ignore
      }
    }
    if (oldSrc && this.ctx) {
      try {
        oldSrc.stop(this.ctx.currentTime + (fadeOut ? 0.042 : 0.018));
      } catch {
        // already ended
      }
    }
  }
}
