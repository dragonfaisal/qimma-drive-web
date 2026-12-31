/**
 * Rule 2 — ZERO Audio Noise:
 * - ONE calm, smooth, low-volume engine hum filtered softly + hard Limiter (DynamicsCompressorNode)
 * - ONE clean Yemeni dual-tone horn ONLY when pressed
 * - Instant Mute toggle (🔊/🔇)
 */

export class CalmAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private hornOscA: OscillatorNode | null = null;
  private hornOscB: OscillatorNode | null = null;
  private hornGain: GainNode | null = null;

  muted = false;
  private unlocked = false;

  unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      // Master Limiter prevents ANY clipping or harsh peaks
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.knee.value = 12;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.004;
      limiter.release.value = 0.12;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.72;
      this.masterGain.connect(limiter);
      limiter.connect(this.ctx.destination);

      // Single calm smooth engine hum (soft low-passed triangle wave)
      this.engineOsc = this.ctx.createOscillator();
      this.engineOsc.type = 'triangle';
      this.engineOsc.frequency.value = 62;

      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 210;
      this.engineFilter.Q.value = 0.8;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.032;

      this.engineOsc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      this.engineOsc.start();

      // Crisp clean Yemeni dual-tone car horn (silent until pressed)
      const hornFilter = this.ctx.createBiquadFilter();
      hornFilter.type = 'lowpass';
      hornFilter.frequency.value = 1250;

      this.hornGain = this.ctx.createGain();
      this.hornGain.gain.value = 0.0001;

      this.hornOscA = this.ctx.createOscillator();
      this.hornOscA.type = 'sawtooth';
      this.hornOscA.frequency.value = 392;

      this.hornOscB = this.ctx.createOscillator();
      this.hornOscB.type = 'triangle';
      this.hornOscB.frequency.value = 494;

      this.hornOscA.connect(hornFilter);
      this.hornOscB.connect(hornFilter);
      hornFilter.connect(this.hornGain);
      this.hornGain.connect(this.masterGain);
      this.hornOscA.start();
      this.hornOscB.start();

      this.unlocked = true;
    } catch {
      // Silently ignore audio unavailability in restricted headless environments
    }
  }

  setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.72, this.ctx.currentTime, 0.03);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  updateEngine(rpmNorm: number, throttle: number): void {
    if (!this.ctx || !this.engineOsc || !this.engineFilter || !this.engineGain) return;
    const now = this.ctx.currentTime;
    const freq = 58 + rpmNorm * 92 + throttle * 16;
    const cutoff = 180 + rpmNorm * 340;
    const gain = 0.026 + rpmNorm * 0.024 + throttle * 0.014; // strictly calm & low-volume!
    this.engineOsc.frequency.setTargetAtTime(freq, now, 0.06);
    this.engineFilter.frequency.setTargetAtTime(cutoff, now, 0.06);
    this.engineGain.gain.setTargetAtTime(gain, now, 0.08);
  }

  setHorn(active: boolean): void {
    if (!this.ctx || !this.hornGain) return;
    const now = this.ctx.currentTime;
    this.hornGain.gain.setTargetAtTime(active ? 0.09 : 0.0001, now, 0.02);
  }
}
