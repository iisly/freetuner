import { ensureAudioContext, getMasterOutput } from './audioContext';

export type ToneWaveform = 'warm' | 'pure';
export type ToneMode = 'drone' | 'pluck';

interface ActiveVoice {
  osc: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  maxGain: number;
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

function fadeAndStopVoice(voice: ActiveVoice, timeConstantSec = 0.006): void {
  const now = voice.gain.context.currentTime;
  const param = voice.gain.gain;
  try {
    if (typeof param.cancelAndHoldAtTime === 'function') {
      param.cancelAndHoldAtTime(now);
    } else {
      const safeVal = Math.min(voice.maxGain, Math.max(0, param.value));
      param.cancelScheduledValues(now);
      param.setValueAtTime(safeVal, now);
    }
    param.setTargetAtTime(0, now, timeConstantSec);
    voice.osc.stop(now + timeConstantSec * 7 + 0.01);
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
      this.stopAllPlucks();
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
    if (this.playing && this.drone && this.drone.osc.type === toOscType(waveform)) {
      const now = ctx.currentTime;
      const target = this.getTargetGain();
      this.drone.maxGain = Math.max(this.drone.maxGain, target);
      this.drone.filter.frequency.setTargetAtTime(toCutoffHz(waveform), now, 0.02);
      this.drone.osc.frequency.setTargetAtTime(frequency, now, 0.015);
      this.drone.gain.gain.setTargetAtTime(target, now, 0.015);
      return;
    }

    this.stopDroneNodes();

    const startTime = ctx.currentTime + 0.005;
    const targetGain = this.getTargetGain();

    const osc = ctx.createOscillator();
    osc.type = toOscType(waveform);
    osc.frequency.setValueAtTime(frequency, startTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = toCutoffHz(waveform);
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(targetGain, startTime + 0.025);

    const voice: ActiveVoice = { osc, filter, gain, maxGain: targetGain };
    osc.onended = () => {
      disconnectVoice(voice);
      this.onActivityChange?.();
    };

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getMasterOutput(ctx));
    osc.start(startTime);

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
    if (this.playing && this.mode === 'drone') {
      // Crossfade instead of mutating osc.type mid-cycle to prevent clicks
      this.stopDroneNodes();
      void this.start(this.currentFreq, waveform, this.volume, 'drone');
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.playing && this.mode === 'drone' && this.drone) {
      const target = this.getTargetGain();
      this.drone.maxGain = Math.max(this.drone.maxGain, target);
      this.drone.gain.gain.setTargetAtTime(
        target,
        this.drone.gain.context.currentTime,
        0.015,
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
      fadeAndStopVoice(prev, 0.006);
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
      fadeAndStopVoice(voice, 0.006);
    }
    this.activePlucks.clear();
  }

  private stopDroneNodes(): void {
    const voice = this.drone;
    this.drone = null;
    if (voice) {
      fadeAndStopVoice(voice, 0.008);
    }
  }

  private triggerPluck(
    ctx: AudioContext,
    frequency: number,
    waveform: ToneWaveform,
    targetGain: number,
  ): void {
    const startTime = ctx.currentTime + 0.005;
    const osc = ctx.createOscillator();
    osc.type = toOscType(waveform);
    osc.frequency.setValueAtTime(frequency, startTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const startCutoff = waveform === 'warm' ? Math.max(900, frequency * 6) : 2400;
    const endCutoff = waveform === 'warm' ? Math.max(380, frequency * 2.2) : 1400;
    filter.frequency.setValueAtTime(Math.min(2800, startCutoff), startTime);
    filter.frequency.exponentialRampToValueAtTime(
      endCutoff,
      startTime + PLUCK_DURATION_SEC * 0.7,
    );
    filter.Q.value = 0.8;

    const peak = Math.max(0.0002, targetGain * 1.15);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.016);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + PLUCK_DURATION_SEC);
    gain.gain.linearRampToValueAtTime(0, startTime + PLUCK_DURATION_SEC + 0.015);

    const voice: ActiveVoice = { osc, filter, gain, maxGain: peak };
    this.activePlucks.add(voice);
    osc.onended = () => {
      this.activePlucks.delete(voice);
      disconnectVoice(voice);
      this.onActivityChange?.();
    };

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getMasterOutput(ctx));
    osc.start(startTime);
    osc.stop(startTime + PLUCK_DURATION_SEC + 0.025);
  }

  async playPreview(frequency: number, durationMs = 1350): Promise<void> {
    this.stopPreview();
    const token = this.previewToken;
    const ctx = await ensureAudioContext();
    if (token !== this.previewToken) return;

    const startTime = ctx.currentTime + 0.005;
    const durSec = durationMs / 1000;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(frequency, startTime);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(
      Math.min(2200, Math.max(900, frequency * 5)),
      startTime,
    );
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(400, frequency * 2),
      startTime + durSec * 0.75,
    );
    filter.Q.value = 0.7;

    const peak = Math.max(0.2, this.getTargetGain());
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(peak, startTime + 0.016);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durSec);
    gain.gain.linearRampToValueAtTime(0, startTime + durSec + 0.015);

    const voice: ActiveVoice = { osc, filter, gain, maxGain: peak };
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
    osc.start(startTime);
    osc.stop(startTime + durSec + 0.025);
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
