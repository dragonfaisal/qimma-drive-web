/**
 * Calm, Natural Real-Car Recorded CC0 Audio Engine (v4-web Sprint B).
 * - Genuine contact-mic real car recording (Freesound CC0 #669618, circular equal-power crossfade loop)
 * - Genuine real recorded car horn (Freesound CC0 #182474, horn.wav)
 * - Low, gentle, ear-friendly Master Gain (0.38) through DynamicsCompressorNode Limiter
 * - Smooth natural pitch curve strictly capped within 0.85x .. 1.45x (ZERO buzz or whine!)
 * - Soft brake sound strictly gated to hard braking >= 50 km/h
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

  private readonly MASTER_VOLUME = 0.38; // Soft, comfortable default volume for mobile speakers!

  constructor() {
    this.fetchPromise = this.prefetchAudioFiles();
  }

  private async prefetchAudioFiles(): Promise<void> {
    const files: [string, string][] = [
      ['engine', './audio/engine_loop.wav'], // Genuine Freesound CC0 real car recording (4.0s seamless loop)
      ['horn', './audio/horn.wav'], // Genuine Freesound CC0 real car horn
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
    this.limiter.threshold.value = -18;
    this.limiter.knee.value = 22;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.006;
    this.limiter.release.value = 0.18;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.MASTER_VOLUME;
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

    // 1. Genuine Real Car Engine Loop (routed through warm low-pass filter!)
    const engBuf = this.decodedBuffers.get('engine');
    if (engBuf) {
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 320;
      this.engineFilter.Q.value = 0.65;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.22;

      this.engineSource = this.ctx.createBufferSource();
      this.engineSource.buffer = engBuf;
      this.engineSource.loop = true;
      this.engineSource.playbackRate.value = 0.85;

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
      brkFilter.frequency.value = 780;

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

    // 3. Soft Mountain Rain Loop (only active in Rain weather!)
    const rainBuf = this.decodedBuffers.get('rain');
    if (rainBuf) {
      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = this.rainWanted ? 0.18 : 0.0001;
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
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.MASTER_VOLUME, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  updateEngine(rpmNorm: number, throttle: number, speedKmh: number): void {
    if (!this.ctx || !this.engineSource || !this.engineGain || !this.engineFilter || !this.decodedReady) return;
    const now = this.ctx.currentTime;
    const clampedRpm = Math.max(0.08, Math.min(1, rpmNorm));
    const speedFactor = Math.min(1, speedKmh / 120);

    // Strictly bounded natural pitch range: 0.85x idle -> 1.45x max!
    const rate = Math.max(0.85, Math.min(1.45, 0.85 + clampedRpm * 0.34 + speedFactor * 0.26));
    const cutoff = 280 + throttle * 160 + speedFactor * 120;
    const vol = 0.18 + throttle * 0.12 + clampedRpm * 0.05;

    this.engineSource.playbackRate.setTargetAtTime(rate, now, 0.14);
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.14);
    this.engineGain.gain.setTargetAtTime(vol, now, 0.14);
  }

  /** Soft muffled brake sound ONLY when hard braking above 50 km/h! */
  updateBrake(intensity: number, speedKmh: number): void {
    if (!this.ctx || !this.brakeGain) return;
    const active = speedKmh >= 50 && intensity > 0.45 ? intensity : 0;
    const target = Math.max(0.0001, Math.min(0.08, active * 0.08));
    this.brakeGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.1);
  }

  setRain(active: boolean): void {
    this.rainWanted = active;
    if (!this.ctx || !this.rainGain) return;
    this.rainGain.gain.setTargetAtTime(active ? 0.18 : 0.0001, this.ctx.currentTime, 0.35);
  }

  setHorn(active: boolean): void {
    if (active === this.hornActive) return;
    this.hornActive = active;
    if (!this.ctx || !this.masterGain) return;

    if (active) {
      const hornBuf = this.decodedBuffers.get('horn');
      if (!hornBuf) return;
      this.stopHornNode();

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.01, this.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.32, this.ctx.currentTime + 0.035);

      const src = this.ctx.createBufferSource();
      src.buffer = hornBuf;
      src.loop = false; // Natural real single car honk!
      src.connect(gain);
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
        this.hornGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.04);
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
