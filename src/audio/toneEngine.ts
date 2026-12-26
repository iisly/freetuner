import { ensureAudioContext, getMasterOutput } from './audioContext';

export type ToneWaveform = 'warm' | 'pure';
export type ToneMode = 'drone' | 'pluck';

interface PersistentVoice {
  ctx: AudioContext;
  oscWarm: OscillatorNode;
  filterWarm: BiquadFilterNode;
  warmMixGain: GainNode;
  oscPure: OscillatorNode;
  filterPure: BiquadFilterNode;
  pureMixGain: GainNode;
  envelopeGain: GainNode;
  volumeGain: GainNode;
}

const PLUCK_INTERVAL_MS = 1750;
const PLUCK_DECAY_TC = 0.36;

function holdParam(param: AudioParam, time: number, fallbackValue: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(time);
  } else {
    param.cancelScheduledValues(time);
    param.setValueAtTime(fallbackValue, time);
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function warmCutoffFor(frequency: number): number {
  return Math.min(2400, Math.max(700, frequency * 4));
}

/**
 * Persistent single-voice dual-oscillator synth.
 * Oscillators start once and stay running silently when envelopeGain === 0,
 * so rapid button mashing (Play/Stop, Notes, Strings, Warm/Pure, Drone/Pluck,
 * Octave, Volume) can never stack voices, throw InvalidStateError, or pop.
 */
export class ToneEngine {
  private voice: PersistentVoice | null = null;
  private playing = false;
  private previewActive = false;
  private startToken = 0;
  private previewToken = 0;
  private previewTimer: number | null = null;
  private currentFreq = 440;
  private waveform: ToneWaveform = 'warm';
  private volume = 0.65;
  private mode: ToneMode = 'drone';
  private pluckInterval: number | null = null;
  private lastGainValue = 0;
  private lastEnvTarget = 0;
  private readonly onPlayingChange?: (playing: boolean) => void;

  constructor(onPlayingChange?: (playing: boolean) => void) {
    this.onPlayingChange = onPlayingChange;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  isActive(): boolean {
    return this.playing || this.previewActive;
  }

  private getTargetGain(): number {
    return Math.pow(clamp01(this.volume), 1.5) * 0.28;
  }

  private ensureVoice(ctx: AudioContext): PersistentVoice {
    if (this.voice && this.voice.ctx === ctx && ctx.state !== 'closed') {
      return this.voice;
    }

    const oscWarm = ctx.createOscillator();
    oscWarm.type = 'triangle';
    oscWarm.frequency.value = this.currentFreq;

    const filterWarm = ctx.createBiquadFilter();
    filterWarm.type = 'lowpass';
    filterWarm.frequency.value = warmCutoffFor(this.currentFreq);
    filterWarm.Q.value = 0.5;

    const warmMixGain = ctx.createGain();
    warmMixGain.gain.value = this.waveform === 'warm' ? 1 : 0;

    const oscPure = ctx.createOscillator();
    oscPure.type = 'sine';
    oscPure.frequency.value = this.currentFreq;

    const filterPure = ctx.createBiquadFilter();
    filterPure.type = 'lowpass';
    filterPure.frequency.value = 2400;
    filterPure.Q.value = 0.5;

    const pureMixGain = ctx.createGain();
    pureMixGain.gain.value = this.waveform === 'pure' ? 1 : 0;

    const envelopeGain = ctx.createGain();
    envelopeGain.gain.value = 0;

    const volumeGain = ctx.createGain();
    volumeGain.gain.value = 0;

    oscWarm.connect(filterWarm);
    filterWarm.connect(warmMixGain);
    warmMixGain.connect(envelopeGain);

    oscPure.connect(filterPure);
    filterPure.connect(pureMixGain);
    pureMixGain.connect(envelopeGain);

    envelopeGain.connect(volumeGain);
    volumeGain.connect(getMasterOutput(ctx));

    oscWarm.start();
    oscPure.start();

    this.lastGainValue = 0;
    this.lastEnvTarget = 0;

    this.voice = {
      ctx,
      oscWarm,
      filterWarm,
      warmMixGain,
      oscPure,
      filterPure,
      pureMixGain,
      envelopeGain,
      volumeGain,
    };
    return this.voice;
  }

  private applyFrequency(voice: PersistentVoice, frequency: number): void {
    const t0 = voice.ctx.currentTime + 0.005;
    holdParam(voice.oscWarm.frequency, t0, this.currentFreq);
    holdParam(voice.oscPure.frequency, t0, this.currentFreq);
    voice.oscWarm.frequency.setTargetAtTime(frequency, t0, 0.01);
    voice.oscPure.frequency.setTargetAtTime(frequency, t0, 0.01);

    holdParam(voice.filterWarm.frequency, t0, warmCutoffFor(this.currentFreq));
    voice.filterWarm.frequency.setTargetAtTime(warmCutoffFor(frequency), t0, 0.02);
  }

  private applyWaveform(voice: PersistentVoice, waveform: ToneWaveform): void {
    const t0 = voice.ctx.currentTime + 0.005;
    const warmTarget = waveform === 'warm' ? 1 : 0;
    const pureTarget = waveform === 'pure' ? 1 : 0;
    holdParam(voice.warmMixGain.gain, t0, this.waveform === 'warm' ? 1 : 0);
    holdParam(voice.pureMixGain.gain, t0, this.waveform === 'pure' ? 1 : 0);
    voice.warmMixGain.gain.setTargetAtTime(warmTarget, t0, 0.015);
    voice.pureMixGain.gain.setTargetAtTime(pureTarget, t0, 0.015);
  }

  private applyVolume(voice: PersistentVoice, targetGain: number): void {
    const t0 = voice.ctx.currentTime + 0.005;
    holdParam(voice.volumeGain.gain, t0, this.lastGainValue);
    voice.volumeGain.gain.setTargetAtTime(targetGain, t0, 0.015);
    this.lastGainValue = targetGain;
  }

  private triggerEnvelopePluck(voice: PersistentVoice, decayTc = PLUCK_DECAY_TC): void {
    const t0 = voice.ctx.currentTime + 0.005;
    const env = voice.envelopeGain.gain;
    holdParam(env, t0, this.lastEnvTarget);
    env.linearRampToValueAtTime(1, t0 + 0.018);
    env.setTargetAtTime(0, t0 + 0.018, decayTc);
    this.lastEnvTarget = 0;
  }

  private clearPluckLoop(): void {
    if (this.pluckInterval !== null) {
      clearInterval(this.pluckInterval);
      this.pluckInterval = null;
    }
  }

  private clearPreviewTimer(): void {
    if (this.previewTimer !== null) {
      clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
  }

  async start(
    frequency: number,
    waveform: ToneWaveform,
    volume: number,
    mode: ToneMode = this.mode,
  ): Promise<void> {
    this.currentFreq = frequency;
    this.waveform = waveform;
    this.volume = clamp01(volume);
    this.mode = mode;

    const token = ++this.startToken;
    this.previewToken++;
    this.clearPreviewTimer();
    this.previewActive = false;

    const ctx = await ensureAudioContext();
    if (token !== this.startToken) return;

    const voice = this.ensureVoice(ctx);
    this.applyFrequency(voice, this.currentFreq);
    this.applyWaveform(voice, this.waveform);
    this.applyVolume(voice, this.getTargetGain());

    this.clearPluckLoop();

    if (mode === 'pluck') {
      this.playing = true;
      this.onPlayingChange?.(true);
      this.triggerEnvelopePluck(voice, PLUCK_DECAY_TC);
      this.pluckInterval = window.setInterval(() => {
        if (!this.playing || this.mode !== 'pluck' || !this.voice) return;
        this.triggerEnvelopePluck(this.voice, PLUCK_DECAY_TC);
      }, PLUCK_INTERVAL_MS);
      return;
    }

    // drone mode
    const t0 = ctx.currentTime + 0.005;
    const env = voice.envelopeGain.gain;
    holdParam(env, t0, this.lastEnvTarget);
    env.setTargetAtTime(1, t0, 0.015);
    this.lastEnvTarget = 1;

    if (!this.playing) {
      this.playing = true;
      this.onPlayingChange?.(true);
    }
  }

  setFrequency(frequency: number): void {
    const prevFreq = this.currentFreq;
    this.currentFreq = frequency;
    if (!this.playing || !this.voice) return;

    const t0 = this.voice.ctx.currentTime + 0.005;
    holdParam(this.voice.oscWarm.frequency, t0, prevFreq);
    holdParam(this.voice.oscPure.frequency, t0, prevFreq);
    this.voice.oscWarm.frequency.setTargetAtTime(frequency, t0, 0.01);
    this.voice.oscPure.frequency.setTargetAtTime(frequency, t0, 0.01);

    holdParam(this.voice.filterWarm.frequency, t0, warmCutoffFor(prevFreq));
    this.voice.filterWarm.frequency.setTargetAtTime(warmCutoffFor(frequency), t0, 0.02);

    if (this.mode === 'pluck') {
      this.clearPluckLoop();
      this.triggerEnvelopePluck(this.voice, PLUCK_DECAY_TC);
      this.pluckInterval = window.setInterval(() => {
        if (!this.playing || this.mode !== 'pluck' || !this.voice) return;
        this.triggerEnvelopePluck(this.voice, PLUCK_DECAY_TC);
      }, PLUCK_INTERVAL_MS);
    }
  }

  setWaveform(waveform: ToneWaveform): void {
    const prevWaveform = this.waveform;
    this.waveform = waveform;
    if (!this.voice) return;

    const t0 = this.voice.ctx.currentTime + 0.005;
    const warmTarget = waveform === 'warm' ? 1 : 0;
    const pureTarget = waveform === 'pure' ? 1 : 0;
    holdParam(this.voice.warmMixGain.gain, t0, prevWaveform === 'warm' ? 1 : 0);
    holdParam(this.voice.pureMixGain.gain, t0, prevWaveform === 'pure' ? 1 : 0);
    this.voice.warmMixGain.gain.setTargetAtTime(warmTarget, t0, 0.015);
    this.voice.pureMixGain.gain.setTargetAtTime(pureTarget, t0, 0.015);
  }

  setVolume(volume: number): void {
    this.volume = clamp01(volume);
    if (this.voice) {
      this.applyVolume(this.voice, this.getTargetGain());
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

    if (this.voice) {
      const t0 = this.voice.ctx.currentTime + 0.005;
      const env = this.voice.envelopeGain.gain;
      holdParam(env, t0, this.lastEnvTarget);
      env.setTargetAtTime(0, t0, 0.015);
      this.lastEnvTarget = 0;
    }

    if (this.playing) {
      this.playing = false;
      this.onPlayingChange?.(false);
    }
  }

  stopPreview(): void {
    this.previewToken++;
    this.clearPreviewTimer();
    this.previewActive = false;
    if (!this.playing && this.voice) {
      const t0 = this.voice.ctx.currentTime + 0.005;
      const env = this.voice.envelopeGain.gain;
      holdParam(env, t0, this.lastEnvTarget);
      env.setTargetAtTime(0, t0, 0.015);
      this.lastEnvTarget = 0;
    }
  }

  async playPreview(frequency: number, durationMs = 1350): Promise<void> {
    if (this.playing) {
      this.stop();
    }
    const token = ++this.previewToken;
    this.clearPreviewTimer();
    this.previewActive = true;

    const ctx = await ensureAudioContext();
    if (token !== this.previewToken || this.playing) return;

    const voice = this.ensureVoice(ctx);
    const prevFreq = this.currentFreq;
    this.currentFreq = frequency;

    const t0 = ctx.currentTime + 0.005;
    holdParam(voice.oscWarm.frequency, t0, prevFreq);
    holdParam(voice.oscPure.frequency, t0, prevFreq);
    voice.oscWarm.frequency.setTargetAtTime(frequency, t0, 0.01);
    voice.oscPure.frequency.setTargetAtTime(frequency, t0, 0.01);
    holdParam(voice.filterWarm.frequency, t0, warmCutoffFor(prevFreq));
    voice.filterWarm.frequency.setTargetAtTime(warmCutoffFor(frequency), t0, 0.02);

    this.applyWaveform(voice, 'warm');
    this.applyVolume(voice, Math.max(0.14, this.getTargetGain()));
    this.triggerEnvelopePluck(voice, (durationMs / 1000) * 0.24);

    this.previewTimer = window.setTimeout(() => {
      this.previewTimer = null;
      this.previewActive = false;
    }, durationMs);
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
