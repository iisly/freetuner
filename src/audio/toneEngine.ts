import { ensureAudioContext, getMasterOutput } from './audioContext';

export type ToneWaveform = 'warm' | 'pure';
export type ToneMode = 'drone' | 'pluck';

interface ActiveVoice {
  osc: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

const PLUCK_INTERVAL_MS = 1750;
const PLUCK_DURATION_SEC = 1.55;

function toOscType(waveform: ToneWaveform): OscillatorType {
  return waveform === 'warm' ? 'triangle' : 'sine';
}

function toCutoffHz(waveform: ToneWaveform): number {
  return waveform === 'warm' ? 1500 : 2400;
}

function disconnectVoice(voice: ActiveVoice): void {
  try {
    voice.osc.disconnect();
    voice.filter.disconnect();
    voice.gain.disconnect();
  } catch {
    // ignore
  }
}

function fadeAndStopVoice(voice: ActiveVoice, fadeSec = 0.015): void {
  const now = voice.gain.context.currentTime;
  try {
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(Math.max(0.0001, voice.gain.gain.value), now);
    voice.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
    voice.osc.stop(now + fadeSec + 0.005);
  } catch {
    disconnectVoice(voice);
  }
}

export class ToneEngine {
  private drone: ActiveVoice | null = null;
  private playing = false;
  private startToken = 0;
  private currentFreq = 440;
  private waveform: ToneWaveform = 'warm';
  private volume = 0.65;
  private mode: ToneMode = 'drone';
  private pluckInterval: number | null = null;
  private readonly activePlucks = new Set<ActiveVoice>();
  private activePreview: ActiveVoice | null = null;
  private previewToken = 0;
  private readonly onPlayingChange?: (playing: boolean) => void;
  private readonly onActivityChange?: () => void;

  constructor(
    onPlayingChange?: (playing: boolean) => void,
    onActivityChange?: () => void,
  ) {
    this.onPlayingChange = onPlayingChange;
    this.onActivityChange = onActivityChange;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  isActive(): boolean {
    return this.playing || this.activePlucks.size > 0 || this.activePreview !== null;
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

    const token = ++this.startToken;
    const ctx = await ensureAudioContext();
    if (token !== this.startToken) return;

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
    this.stopAllPlucks();
    if (this.playing && this.drone) {
      const now = ctx.currentTime;
      this.drone.osc.type = toOscType(waveform);
      this.drone.filter.frequency.setTargetAtTime(toCutoffHz(waveform), now, 0.02);
      this.drone.osc.frequency.setTargetAtTime(frequency, now, 0.015);
      this.drone.gain.gain.setTargetAtTime(
        Math.max(0.0001, this.getTargetGain()),
        now,
        0.02,
      );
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

    const voice: ActiveVoice = { osc, filter, gain };
    osc.onended = () => {
      disconnectVoice(voice);
      this.onActivityChange?.();
    };

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getMasterOutput(ctx));
    osc.start(now);

    this.drone = voice;
    this.playing = true;
    this.onPlayingChange?.(true);
  }

  setFrequency(frequency: number): void {
    this.currentFreq = frequency;
    if (!this.playing) return;
    if (this.mode === 'drone' && this.drone) {
      this.drone.osc.frequency.setTargetAtTime(
        frequency,
        this.drone.osc.context.currentTime,
        0.015,
      );
    } else if (this.mode === 'pluck') {
      // Restart pluck loop immediately on the new string note so the user hears it right away
      void this.start(frequency, this.waveform, this.volume, 'pluck');
    }
  }

  setWaveform(waveform: ToneWaveform): void {
    this.waveform = waveform;
    if (this.playing && this.mode === 'drone' && this.drone) {
      this.drone.osc.type = toOscType(waveform);
      this.drone.filter.frequency.setTargetAtTime(
        toCutoffHz(waveform),
        this.drone.osc.context.currentTime,
        0.02,
      );
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.playing && this.mode === 'drone' && this.drone) {
      this.drone.gain.gain.setTargetAtTime(
        Math.max(0.0001, this.getTargetGain()),
        this.drone.gain.context.currentTime,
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
    this.startToken++;
    this.clearPluckLoop();
    this.stopAllPlucks();
    this.stopDroneNodes();
    if (this.playing) {
      this.playing = false;
      this.onPlayingChange?.(false);
    }
  }

  stopPreview(): void {
    this.previewToken++;
    if (this.activePreview) {
      const prev = this.activePreview;
      this.activePreview = null;
      fadeAndStopVoice(prev, 0.015);
    }
  }

  private clearPluckLoop(): void {
    if (this.pluckInterval !== null) {
      clearInterval(this.pluckInterval);
      this.pluckInterval = null;
    }
  }

  private stopAllPlucks(): void {
    for (const voice of this.activePlucks) {
      fadeAndStopVoice(voice, 0.015);
    }
    this.activePlucks.clear();
  }

  private stopDroneNodes(): void {
    const voice = this.drone;
    this.drone = null;
    if (voice) {
      fadeAndStopVoice(voice, 0.03);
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

    const voice: ActiveVoice = { osc, filter, gain };
    this.activePlucks.add(voice);
    osc.onended = () => {
      this.activePlucks.delete(voice);
      disconnectVoice(voice);
      this.onActivityChange?.();
    };

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getMasterOutput(ctx));
    osc.start(now);
    osc.stop(now + PLUCK_DURATION_SEC + 0.04);
  }

  async playPreview(frequency: number, durationMs = 1350): Promise<void> {
    this.stopPreview();
    const token = this.previewToken;
    const ctx = await ensureAudioContext();
    if (token !== this.previewToken) return;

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

    const voice: ActiveVoice = { osc, filter, gain };
    this.activePreview = voice;
    osc.onended = () => {
      if (this.activePreview === voice) {
        this.activePreview = null;
      }
      disconnectVoice(voice);
      this.onActivityChange?.();
    };

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getMasterOutput(ctx));
    osc.start(now);
    osc.stop(now + durSec + 0.03);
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
