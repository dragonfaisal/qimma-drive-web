/**
 * Calm, Warm, Professional Real CC0 Audio Engine (v3-web Sprint A).
 * - ZERO OscillatorNode synthesis and ZERO electric buzz!
 * - Uses gapless 4s low-passed WAV for warm diesel/4x4 purr + live BiquadFilterNode lowpass!
 * - Soft warm vehicle horn.
 * - Muffled tire brake sound ONLY on hard braking above 50 km/h (ZERO city brake screech!).
 * - Gentle mountain rain loop ONLY during rain weather.
 * - Instant mute toggle + DynamicsCompressorNode Limiter.
 */
export class RealAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;

  private rawBuffers = new Map<string, ArrayBuffer>();
  private decodedBuffers = new Map<string, AudioBuffer>();
  private fetchPromise: Promise<void>;

  private engineSource: AudioBufferSourceNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private brakeSource: AudioBufferSourceNode | null = null;
  private brakeGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainGain: GainNode | null = null;
  private hornSource: AudioBufferSourceNode | null = null;
  private hornGain: GainNode | null = null;

  private hornActive = false;
  private rainWanted = false;
  private unlocked = false;
  private decodedReady = false;
  muted = false;

  constructor() {
    this.fetchPromise = this.prefetchAudioFiles();
  }

  private async prefetchAudioFiles(): Promise<void> {
    const files: [string, string][] = [
      ['engine', './audio/engine_loop.wav'], // Gapless warm low-frequency PCM WAV -> zero MP3 loop-click buzz!
      ['horn', './audio/horn.mp3'],
      ['brake', './audio/brake.mp3'],
      ['rain', './audio/rain_soft.mp3'],
    ];
    await Promise.all(
      files.map(async ([key, url]) => {
        try {
          const resp = await fetch(url);
          if (!resp.ok) return;
          const ab = await resp.arrayBuffer();
          this.rawBuffers.set(key, ab);
        } catch {
          // Graceful offline fallback
        }
      })
    );
  }

  getLoadedTracks(): string[] {
    return [...this.rawBuffers.keys()];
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
    this.limiter.threshold.value = -16;
    this.limiter.knee.value = 20;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.005;
    this.limiter.release.value = 0.16;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.65;
    this.masterGain.connect(this.limiter);
    this.limiter.connect(this.ctx.destination);

    this.decodeAndStartLoops();
  }

  private async decodeAndStartLoops(): Promise<void> {
    await this.fetchPromise;
    if (!this.ctx || !this.masterGain) return;

    for (const [key, raw] of this.rawBuffers.entries()) {
      try {
        const decoded = await this.ctx.decodeAudioData(raw.slice(0));
        this.decodedBuffers.set(key, decoded);
      } catch {
        // Ignore decode failure on restricted headless audio devices
      }
    }
    this.decodedReady = true;

    // 1. Warm Low-Frequency 4x4 Engine Loop (routed through live natural low-pass filter!)
    const engBuf = this.decodedBuffers.get('engine');
    if (engBuf) {
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 260;
      this.engineFilter.Q.value = 0.7;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.11;

      this.engineSource = this.ctx.createBufferSource();
      this.engineSource.buffer = engBuf;
      this.engineSource.loop = true;
      this.engineSource.playbackRate.value = 0.88;

      this.engineSource.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      this.engineSource.start();
    }

    // 2. Soft Muffled Tire Brake Loop (strictly silent unless hard braking >= 50 km/h!)
    const brkBuf = this.decodedBuffers.get('brake');
    if (brkBuf) {
      const brkFilter = this.ctx.createBiquadFilter();
      brkFilter.type = 'lowpass';
      brkFilter.frequency.value = 820;

      this.brakeGain = this.ctx.createGain();
      this.brakeGain.gain.value = 0.0001;

      this.brakeSource = this.ctx.createBufferSource();
      this.brakeSource.buffer = brkBuf;
      this.brakeSource.loop = true;
      this.brakeSource.connect(brkFilter);
      brkFilter.connect(this.brakeGain);
      this.brakeGain.connect(this.masterGain);
      this.brakeSource.start();
    }

    // 3. Soft Mountain Rain Loop (silent unless Rain weather active!)
    const rainBuf = this.decodedBuffers.get('rain');
    if (rainBuf) {
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = this.rainWanted ? 0.15 : 0.0001;
      this.rainGain.connect(this.masterGain);

      this.rainSource = this.ctx.createBufferSource();
      this.rainSource.buffer = rainBuf;
      this.rainSource.loop = true;
      this.rainSource.connect(this.rainGain);
      this.rainSource.start();
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.65, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  updateEngine(rpmNorm: number, throttle: number, speedKmh: number): void {
    if (!this.ctx || !this.engineSource || !this.engineGain || !this.engineFilter || !this.decodedReady) return;
    const now = this.ctx.currentTime;
    const clampedRpm = Math.max(0.08, Math.min(1, rpmNorm));
    const speedFactor = Math.min(1, speedKmh / 120);

    // Narrow, warm natural frequency range (0.86 idle -> 1.26 cruising) -> ZERO electric whine!
    const rate = 0.86 + clampedRpm * 0.24 + speedFactor * 0.16;
    // Live warm low-pass filter opens smoothly under throttle (230Hz idle -> 420Hz acceleration)
    const cutoff = 230 + throttle * 110 + speedFactor * 85;
    const vol = 0.095 + throttle * 0.075 + clampedRpm * 0.03;

    this.engineSource.playbackRate.setTargetAtTime(rate, now, 0.12);
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.12);
    this.engineGain.gain.setTargetAtTime(vol, now, 0.12);
  }

  /** Soft muffled brake sound ONLY when hard braking above 50 km/h! */
  updateBrake(intensity: number, speedKmh: number): void {
    if (!this.ctx || !this.brakeGain) return;
    const active = speedKmh >= 50 && intensity > 0.45 ? intensity : 0;
    const target = Math.max(0.0001, Math.min(0.075, active * 0.075));
    this.brakeGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.1);
  }

  setRain(active: boolean): void {
    this.rainWanted = active;
    if (!this.ctx || !this.rainGain) return;
    this.rainGain.gain.setTargetAtTime(active ? 0.15 : 0.0001, this.ctx.currentTime, 0.35);
  }

  setHorn(active: boolean): void {
    if (active === this.hornActive) return;
    this.hornActive = active;
    if (!this.ctx || !this.masterGain) return;

    if (active) {
      const hornBuf = this.decodedBuffers.get('horn');
      if (!hornBuf) return;
      this.stopHornNode();

      const hornFilter = this.ctx.createBiquadFilter();
      hornFilter.type = 'lowpass';
      hornFilter.frequency.value = 1300;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.005, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.22, this.ctx.currentTime + 0.045);

      const src = this.ctx.createBufferSource();
      src.buffer = hornBuf;
      src.loop = true;
      src.connect(hornFilter);
      hornFilter.connect(gain);
      gain.connect(this.masterGain);
      src.start();
      this.hornSource = src;
      this.hornGain = gain;
    } else {
      this.stopHornNode();
    }
  }

  private stopHornNode(): void {
    if (this.hornGain && this.ctx) {
      try {
        this.hornGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.035);
      } catch {
        // ignore
      }
    }
    const oldSrc = this.hornSource;
    this.hornSource = null;
    this.hornGain = null;
    if (oldSrc) {
      setTimeout(() => {
        try {
          oldSrc.stop();
          oldSrc.disconnect();
        } catch {
          // ignore
        }
      }, 95);
    }
  }
}
