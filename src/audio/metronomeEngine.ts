import { ensureAudioContext, getAudioContext, getMasterOutput } from './audioContext';

export type BeatState = 'accent' | 'normal' | 'mute';
export type MetronomeSound = 'click' | 'wood' | 'soft';
export type Subdivision = 1 | 2 | 3 | 4;

export interface TimeSignaturePreset {
  id: string;
  label: string;
  beats: number;
  defaultPattern: BeatState[];
}

export const TIME_SIGNATURES: readonly TimeSignaturePreset[] = [
  { id: '2/4', label: '2/4', beats: 2, defaultPattern: ['accent', 'normal'] },
  {
    id: '3/4',
    label: '3/4',
    beats: 3,
    defaultPattern: ['accent', 'normal', 'normal'],
  },
  {
    id: '4/4',
    label: '4/4',
    beats: 4,
    defaultPattern: ['accent', 'normal', 'normal', 'normal'],
  },
  {
    id: '5/4',
    label: '5/4',
    beats: 5,
    defaultPattern: ['accent', 'normal', 'normal', 'normal', 'normal'],
  },
  {
    id: '6/8',
    label: '6/8',
    beats: 6,
    defaultPattern: ['accent', 'normal', 'normal', 'normal', 'normal', 'normal'],
  },
];

export const BPM_MIN = 30;
export const BPM_MAX = 260;

export class TapTempoTracker {
  private readonly timestamps: number[] = [];
  private readonly maxIntervals: number;
  private readonly resetGapMs: number;

  constructor(maxIntervals = 6, resetGapMs = 2500) {
    this.maxIntervals = maxIntervals;
    this.resetGapMs = resetGapMs;
  }

  tap(nowMs: number = performance.now()): number | null {
    if (this.timestamps.length > 0) {
      const last = this.timestamps[this.timestamps.length - 1];
      if (nowMs - last > this.resetGapMs || nowMs <= last) {
        this.timestamps.length = 0;
      }
    }

    this.timestamps.push(nowMs);
    if (this.timestamps.length > this.maxIntervals + 1) {
      this.timestamps.shift();
    }

    if (this.timestamps.length < 2) {
      return null;
    }

    let totalInterval = 0;
    const count = this.timestamps.length - 1;
    for (let i = 1; i < this.timestamps.length; i++) {
      totalInterval += this.timestamps[i] - this.timestamps[i - 1];
    }
    const avgMs = totalInterval / count;
    const bpm = Math.round(60000 / avgMs);
    return Math.min(BPM_MAX, Math.max(BPM_MIN, bpm));
  }

  reset(): void {
    this.timestamps.length = 0;
  }
}

export interface MetronomeConfig {
  bpm: number;
  beatStates: BeatState[];
  subdivision: Subdivision;
  sound: MetronomeSound;
  volume: number;
}

interface ScheduledTick {
  time: number;
  beatIndex: number;
  subIndex: number;
  state: BeatState;
}

export interface MetronomeCallbacks {
  onBeat: (beatIndex: number, subIndex: number, state: BeatState) => void;
  onRunningChange: (running: boolean) => void;
}

const LOOKAHEAD_INTERVAL_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.1;

export class MetronomeEngine {
  private readonly callbacks: MetronomeCallbacks;
  private config: MetronomeConfig;
  private running = false;
  private startToken = 0;
  private timerId: number | null = null;
  private rafId: number | null = null;
  private nextNoteTime = 0;
  private currentStep = 0;
  private readonly visualQueue: ScheduledTick[] = [];

  constructor(initialConfig: MetronomeConfig, callbacks: MetronomeCallbacks) {
    this.config = {
      ...initialConfig,
      beatStates: [...initialConfig.beatStates],
    };
    this.callbacks = callbacks;
  }

  isRunning(): boolean {
    return this.running;
  }

  updateConfig(partial: Partial<MetronomeConfig>): void {
    if (partial.bpm !== undefined) {
      this.config.bpm = Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(partial.bpm)));
    }
    if (partial.sound !== undefined) {
      this.config.sound = partial.sound;
    }
    if (partial.volume !== undefined) {
      this.config.volume = Math.max(0, Math.min(1, partial.volume));
    }
    if (partial.beatStates !== undefined) {
      this.config.beatStates = [...partial.beatStates];
      const totalSteps = this.config.beatStates.length * this.config.subdivision;
      if (totalSteps > 0) {
        this.currentStep %= totalSteps;
      }
    }
    if (partial.subdivision !== undefined && partial.subdivision !== this.config.subdivision) {
      const currentBeat = Math.floor(this.currentStep / this.config.subdivision);
      this.config.subdivision = partial.subdivision;
      const beats = Math.max(1, this.config.beatStates.length);
      this.currentStep = (currentBeat % beats) * this.config.subdivision;
    }
  }

  async start(): Promise<void> {
    if (this.running) return;
    const token = ++this.startToken;
    const ctx = await ensureAudioContext();
    if (token !== this.startToken) return;
    this.running = true;
    this.currentStep = 0;
    this.visualQueue.length = 0;
    this.nextNoteTime = ctx.currentTime + 0.04;

    this.callbacks.onRunningChange(true);
    this.timerId = window.setInterval(this.scheduler, LOOKAHEAD_INTERVAL_MS);
    this.scheduler();
    this.rafId = requestAnimationFrame(this.draw);
  }

  stop(): void {
    this.startToken++;
    if (!this.running) return;
    this.running = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.visualQueue.length = 0;
    this.callbacks.onRunningChange(false);
  }

  private readonly scheduler = (): void => {
    if (!this.running) return;
    const ctx = getAudioContext();
    // Prevent click bursts after OS background throttling or brief freezes
    if (this.nextNoteTime < ctx.currentTime - 0.15) {
      this.nextNoteTime = ctx.currentTime + 0.04;
    }
    while (this.nextNoteTime < ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleStep(ctx, this.nextNoteTime);
      this.advanceStep();
    }
  };

  private scheduleStep(ctx: AudioContext, time: number): void {
    const beats = Math.max(1, this.config.beatStates.length);
    const sub = this.config.subdivision;
    const beatIndex = Math.floor(this.currentStep / sub) % beats;
    const subIndex = this.currentStep % sub;
    const state = this.config.beatStates[beatIndex] ?? 'normal';

    if (state !== 'mute') {
      this.playClick(ctx, time, state, subIndex > 0);
    }

    if (document.visibilityState !== 'hidden') {
      this.visualQueue.push({ time, beatIndex, subIndex, state });
      if (this.visualQueue.length > 16) {
        this.visualQueue.splice(0, this.visualQueue.length - 16);
      }
    }
  }

  private advanceStep(): void {
    const secondsPerBeat = 60.0 / this.config.bpm;
    const secondsPerSub = secondsPerBeat / this.config.subdivision;
    this.nextNoteTime += secondsPerSub;
    const totalSteps = Math.max(1, this.config.beatStates.length * this.config.subdivision);
    this.currentStep = (this.currentStep + 1) % totalSteps;
  }

  private readonly draw = (): void => {
    if (!this.running) return;
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    while (this.visualQueue.length > 0 && this.visualQueue[0].time <= now) {
      const tick = this.visualQueue.shift()!;
      this.callbacks.onBeat(tick.beatIndex, tick.subIndex, tick.state);
    }

    this.rafId = requestAnimationFrame(this.draw);
  };

  private playClick(
    ctx: AudioContext,
    time: number,
    state: BeatState,
    isSubdivision: boolean,
  ): void {
    const vol = Math.max(0, Math.min(1, this.config.volume));
    if (vol <= 0.001) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const sound = this.config.sound;
    const output = getMasterOutput(ctx);

    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };

    if (sound === 'click') {
      osc.type = 'triangle';
      const freq = isSubdivision ? 900 : state === 'accent' ? 1680 : 1200;
      const peak = (isSubdivision ? 0.22 : state === 'accent' ? 0.72 : 0.46) * vol;
      const dur = isSubdivision ? 0.024 : 0.032;
      osc.frequency.setValueAtTime(freq, time);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.55, time + dur);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(peak, time + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      osc.connect(gain);
      gain.connect(output);
      osc.start(time);
      osc.stop(time + dur + 0.01);
      return;
    }

    if (sound === 'wood') {
      osc.type = 'sine';
      const freq = isSubdivision ? 620 : state === 'accent' ? 980 : 760;
      const peak = (isSubdivision ? 0.25 : state === 'accent' ? 0.78 : 0.52) * vol;
      const dur = isSubdivision ? 0.032 : 0.048;
      osc.frequency.setValueAtTime(freq * 1.15, time);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.85, time + dur);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(peak, time + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      osc.connect(gain);
      gain.connect(output);
      osc.start(time);
      osc.stop(time + dur + 0.01);
      return;
    }

    // soft
    osc.type = 'sine';
    const freq = isSubdivision ? 460 : state === 'accent' ? 700 : 540;
    const peak = (isSubdivision ? 0.16 : state === 'accent' ? 0.45 : 0.3) * vol;
    const dur = isSubdivision ? 0.036 : 0.055;
    osc.frequency.setValueAtTime(freq, time);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(gain);
    gain.connect(output);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }
}
