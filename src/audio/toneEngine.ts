import { ensureAudioContext } from './audioContext';

export type ToneWaveform = 'triangle' | 'sine';

export class ToneEngine {
  private osc: OscillatorNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private gain: GainNode | null = null;
  private playing = false;
  private currentFreq = 440;
  private waveform: ToneWaveform = 'triangle';
  private volume = 0.65;
  private readonly onPlayingChange?: (playing: boolean) => void;
  private previewTimer: number | null = null;

  constructor(onPlayingChange?: (playing: boolean) => void) {
    this.onPlayingChange = onPlayingChange;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  private getTargetGain(): number {
    return Math.max(0, Math.min(1, this.volume)) * 0.38;
  }

  async start(frequency: number, waveform: ToneWaveform, volume: number): Promise<void> {
    this.currentFreq = frequency;
    this.waveform = waveform;
    this.volume = volume;

    const ctx = await ensureAudioContext();

    if (this.playing && this.osc && this.gain) {
      const now = ctx.currentTime;
      this.osc.type = waveform;
      this.osc.frequency.setTargetAtTime(frequency, now, 0.015);
      this.gain.gain.setTargetAtTime(this.getTargetGain(), now, 0.02);
      return;
    }

    const osc = ctx.createOscillator();
    osc.type = waveform;
    osc.frequency.setValueAtTime(frequency, ctx.currentTime);

    // Subtle lowpass softens triangle harmonics for pleasant guitar reference tone
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1800;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(this.getTargetGain(), now + 0.025);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);

    this.osc = osc;
    this.filter = filter;
    this.gain = gain;
    this.playing = true;
    this.onPlayingChange?.(true);
  }

  setFrequency(frequency: number): void {
    this.currentFreq = frequency;
    if (this.playing && this.osc) {
      const ctx = this.osc.context;
      this.osc.frequency.setTargetAtTime(frequency, ctx.currentTime, 0.015);
    }
  }

  setWaveform(waveform: ToneWaveform): void {
    this.waveform = waveform;
    if (this.playing && this.osc) {
      this.osc.type = waveform;
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.playing && this.gain) {
      const ctx = this.gain.context;
      this.gain.gain.setTargetAtTime(this.getTargetGain(), ctx.currentTime, 0.02);
    }
  }

  stop(): void {
    if (!this.playing) return;
    const osc = this.osc;
    const filter = this.filter;
    const gain = this.gain;
    this.osc = null;
    this.filter = null;
    this.gain = null;
    this.playing = false;
    this.onPlayingChange?.(false);

    if (osc && gain) {
      const now = gain.context.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.linearRampToValueAtTime(0.0001, now + 0.03);
      try {
        osc.stop(now + 0.04);
      } catch {
        // already stopped
      }
      window.setTimeout(() => {
        try {
          osc.disconnect();
          filter?.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      }, 80);
    }
  }

  async playPreview(frequency: number, durationMs = 1300): Promise<void> {
    if (this.previewTimer !== null) {
      clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
    const ctx = await ensureAudioContext();
    const now = ctx.currentTime;
    const durSec = durationMs / 1000;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(frequency, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1600;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    const peak = Math.max(0.18, this.getTargetGain());
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durSec + 0.03);

    this.previewTimer = window.setTimeout(() => {
      try {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
      this.previewTimer = null;
    }, durationMs + 100);
  }

  getState(): { frequency: number; waveform: ToneWaveform; volume: number } {
    return {
      frequency: this.currentFreq,
      waveform: this.waveform,
      volume: this.volume,
    };
  }
}
