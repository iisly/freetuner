import { ensureAudioContext } from './audioContext';

export type ToneWaveform = 'warm' | 'pure';
export type ToneMode = 'drone' | 'pluck';

const PLUCK_INTERVAL_MS = 1750;
const PLUCK_DURATION_SEC = 1.55;

function toOscType(waveform: ToneWaveform): OscillatorType {
  return waveform === 'warm' ? 'triangle' : 'sine';
}

function toCutoffHz(waveform: ToneWaveform): number {
  return waveform === 'warm' ? 1500 : 2400;
}

export class ToneEngine {
  private osc: OscillatorNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private gain: GainNode | null = null;
  private playing = false;
  private currentFreq = 440;
  private waveform: ToneWaveform = 'warm';
  private volume = 0.65;
  private mode: ToneMode = 'drone';
  private pluckInterval: number | null = null;
  private readonly onPlayingChange?: (playing: boolean) => void;
  private previewTimer: number | null = null;

  constructor(onPlayingChange?: (playing: boolean) => void) {
    this.onPlayingChange = onPlayingChange;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  private getTargetGain(): number {
    return Math.max(0, Math.min(1, this.volume)) * 0.42;
  }

  async start(
    frequency: number,
    waveform: ToneWaveform,
    volume: number,
    mode: ToneMode = this.mode,
  ): Promise<void> {
    this.currentFreq = frequency;
    this.waveform = waveform;
    this.volume = Math.max(0, Math.min(1, volume));
    this.mode = mode;

    const ctx = await ensureAudioContext();

    if (mode === 'pluck') {
      this.stopDroneNodes();
      this.clearPluckLoop();
      this.playing = true;
      this.onPlayingChange?.(true);
      this.triggerPluck(ctx, this.currentFreq, this.waveform, this.getTargetGain());
      this.pluckInterval = window.setInterval(() => {
        if (!this.playing || this.mode !== 'pluck') return;
        this.triggerPluck(ctx, this.currentFreq, this.waveform, this.getTargetGain());
      }, PLUCK_INTERVAL_MS);
      return;
    }

    // drone mode
    this.clearPluckLoop();
    if (this.playing && this.osc && this.gain && this.filter) {
      const now = ctx.currentTime;
      this.osc.type = toOscType(waveform);
      this.filter.frequency.setTargetAtTime(toCutoffHz(waveform), now, 0.02);
      this.osc.frequency.setTargetAtTime(frequency, now, 0.015);
      this.gain.gain.setTargetAtTime(Math.max(0.0001, this.getTargetGain()), now, 0.02);
      return;
    }

    const osc = ctx.createOscillator();
    osc.type = toOscType(waveform);
    osc.frequency.setValueAtTime(frequency, ctx.currentTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = toCutoffHz(waveform);
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0001, this.getTargetGain()), now + 0.025);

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
    if (!this.playing) return;
    if (this.mode === 'drone' && this.osc) {
      this.osc.frequency.setTargetAtTime(frequency, this.osc.context.currentTime, 0.015);
    } else if (this.mode === 'pluck') {
      // Restart pluck loop immediately on the new string note so the user hears it right away
      void this.start(frequency, this.waveform, this.volume, 'pluck');
    }
  }

  setWaveform(waveform: ToneWaveform): void {
    this.waveform = waveform;
    if (this.playing && this.mode === 'drone' && this.osc && this.filter) {
      this.osc.type = toOscType(waveform);
      this.filter.frequency.setTargetAtTime(
        toCutoffHz(waveform),
        this.osc.context.currentTime,
        0.02,
      );
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.playing && this.mode === 'drone' && this.gain) {
      this.gain.gain.setTargetAtTime(
        Math.max(0.0001, this.getTargetGain()),
        this.gain.context.currentTime,
        0.02,
      );
    }
  }

  setMode(mode: ToneMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (this.playing) {
      void this.start(this.currentFreq, this.waveform, this.volume, mode);
    }
  }

  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    this.clearPluckLoop();
    this.stopDroneNodes();
    this.onPlayingChange?.(false);
  }

  private clearPluckLoop(): void {
    if (this.pluckInterval !== null) {
      clearInterval(this.pluckInterval);
      this.pluckInterval = null;
    }
  }

  private stopDroneNodes(): void {
    const osc = this.osc;
    const filter = this.filter;
    const gain = this.gain;
    this.osc = null;
    this.filter = null;
    this.gain = null;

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

  private triggerPluck(
    ctx: AudioContext,
    frequency: number,
    waveform: ToneWaveform,
    targetGain: number,
  ): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = toOscType(waveform);
    osc.frequency.setValueAtTime(frequency, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const startCutoff = waveform === 'warm' ? Math.max(900, frequency * 6) : 2400;
    const endCutoff = waveform === 'warm' ? Math.max(380, frequency * 2.2) : 1400;
    filter.frequency.setValueAtTime(Math.min(2800, startCutoff), now);
    filter.frequency.exponentialRampToValueAtTime(endCutoff, now + PLUCK_DURATION_SEC * 0.7);
    filter.Q.value = 0.8;

    const gain = ctx.createGain();
    const peak = Math.max(0.0002, targetGain * 1.15);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + PLUCK_DURATION_SEC);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + PLUCK_DURATION_SEC + 0.04);

    window.setTimeout(() => {
      try {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    }, Math.ceil((PLUCK_DURATION_SEC + 0.15) * 1000));
  }

  async playPreview(frequency: number, durationMs = 1350): Promise<void> {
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
    filter.frequency.setValueAtTime(Math.min(2200, Math.max(900, frequency * 5)), now);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(400, frequency * 2),
      now + durSec * 0.75,
    );
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    const peak = Math.max(0.2, this.getTargetGain());
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.014);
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

  getState(): { frequency: number; waveform: ToneWaveform; volume: number; mode: ToneMode } {
    return {
      frequency: this.currentFreq,
      waveform: this.waveform,
      volume: this.volume,
      mode: this.mode,
    };
  }
}
