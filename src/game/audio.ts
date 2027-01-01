/**
 * Real Licensed CC0 Audio Engine (ZERO OscillatorNode synthesis!).
 * Uses real MP3 recordings (engine_loop.mp3, horn.mp3, brake.mp3, rain_soft.mp3)
 * routed through a smooth DynamicsCompressorNode Limiter for comfortable, noise-free listening.
 */
export class RealAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;

  // Raw ArrayBuffers fetched eagerly at startup (cached forever by PWA SW!)
  private rawBuffers = new Map<string, ArrayBuffer>();
  private decodedBuffers = new Map<string, AudioBuffer>();
  private fetchPromise: Promise<void>;

  private engineSource: AudioBufferSourceNode | null = null;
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
      ['engine', './audio/engine_loop.mp3'],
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
          // Graceful offline fallback if network interrupted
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

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.unlocked = true;

    // Gentle Limiter prevents clipping or harsh mobile speaker distortion
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -14;
    this.limiter.knee.value = 18;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.004;
    this.limiter.release.value = 0.14;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;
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

    // 1. Real Engine Loop (smooth pitch modulation by speed/RPM!)
    const engBuf = this.decodedBuffers.get('engine');
    if (engBuf) {
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.16;
      this.engineGain.connect(this.masterGain);

      this.engineSource = this.ctx.createBufferSource();
      this.engineSource.buffer = engBuf;
      this.engineSource.loop = true;
      this.engineSource.playbackRate.value = 0.82;
      this.engineSource.connect(this.engineGain);
      this.engineSource.start();
    }

    // 2. Real Brake / Tire Loop (silent unless hard braking)
    const brkBuf = this.decodedBuffers.get('brake');
    if (brkBuf) {
      this.brakeGain = this.ctx.createGain();
      this.brakeGain.gain.value = 0.0001;
      this.brakeGain.connect(this.masterGain);

      this.brakeSource = this.ctx.createBufferSource();
      this.brakeSource.buffer = brkBuf;
      this.brakeSource.loop = true;
      this.brakeSource.connect(this.brakeGain);
      this.brakeSource.start();
    }

    // 3. Real Soft Rain Loop (silent unless Rain weather active!)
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
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  updateEngine(rpmNorm: number, throttle: number, speedKmh: number): void {
    if (!this.ctx || !this.engineSource || !this.engineGain || !this.decodedReady) return;
    const now = this.ctx.currentTime;
    const clampedRpm = Math.max(0.08, Math.min(1, rpmNorm));
    const speedFactor = Math.min(1, speedKmh / 110);
    // Natural warm 4x4 pitch curve (0.76 idle -> 1.62 high revs)
    const rate = 0.76 + clampedRpm * 0.56 + speedFactor * 0.3;
    const vol = 0.14 + throttle * 0.11 + clampedRpm * 0.06;
    this.engineSource.playbackRate.setTargetAtTime(rate, now, 0.08);
    this.engineGain.gain.setTargetAtTime(vol, now, 0.09);
  }

  updateBrake(intensity: number): void {
    if (!this.ctx || !this.brakeGain) return;
    const target = Math.max(0.0001, Math.min(0.18, intensity * 0.16));
    this.brakeGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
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
      gain.gain.linearRampToValueAtTime(0.32, this.ctx.currentTime + 0.03);
      gain.connect(this.masterGain);

      const src = this.ctx.createBufferSource();
      src.buffer = hornBuf;
      src.loop = true;
      src.connect(gain);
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
        this.hornGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.03);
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
      }, 90);
    }
  }
}
