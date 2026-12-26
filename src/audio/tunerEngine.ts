import { ensureAudioContext } from './audioContext';
import { detectPitchYIN, PitchSmoother, type PitchResult } from './pitchDetector';

export type TunerStatus = 'idle' | 'starting' | 'listening' | 'error';

export interface TunerCallbacks {
  onPitch: (result: PitchResult | null, isHeld: boolean) => void;
  onStateChange: (status: TunerStatus, errorMessage?: string) => void;
  onSignalLevel?: (rms: number) => void;
}

const HOLD_DURATION_MS = 600;
const FFT_SIZE = 4096;

function computeRms(buffer: Float32Array): number {
  const n = buffer.length;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += buffer[i];
  const mean = sum / n;
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = buffer[i] - mean;
    energy += v * v;
  }
  return Math.sqrt(energy / n);
}

export class TunerEngine {
  private readonly callbacks: TunerCallbacks;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private highpass: BiquadFilterNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buffer: Float32Array<ArrayBuffer> = new Float32Array(FFT_SIZE);
  private rafId: number | null = null;
  private status: TunerStatus = 'idle';
  private startToken = 0;
  private readonly smoother = new PitchSmoother(5);
  private lastValidResult: PitchResult | null = null;
  private lastValidAt = 0;

  constructor(callbacks: TunerCallbacks) {
    this.callbacks = callbacks;
  }

  getStatus(): TunerStatus {
    return this.status;
  }

  isRunning(): boolean {
    return this.status === 'listening' || this.status === 'starting';
  }

  async start(): Promise<void> {
    if (this.status === 'listening' || this.status === 'starting') return;

    const token = ++this.startToken;
    this.setStatus('starting');

    if (!navigator.mediaDevices?.getUserMedia) {
      this.setStatus('error', 'Mic unavailable (HTTPS required).');
      return;
    }

    try {
      const ctx = await ensureAudioContext();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });

      // If stop() or another start() was called while waiting for permissions, release immediately
      if (token !== this.startToken) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      const source = ctx.createMediaStreamSource(stream);
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 40;
      highpass.Q.value = 0.707;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1200;
      filter.Q.value = 0.707;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0;

      source.connect(highpass);
      highpass.connect(filter);
      filter.connect(analyser);

      stream.getAudioTracks().forEach((track) => {
        track.addEventListener('ended', this.handleTrackEnded);
      });

      this.stream = stream;
      this.source = source;
      this.highpass = highpass;
      this.filter = filter;
      this.analyser = analyser;
      this.buffer = new Float32Array(analyser.fftSize);
      this.smoother.reset();
      this.lastValidResult = null;
      this.lastValidAt = 0;

      this.setStatus('listening');
      this.tick();
    } catch (err) {
      if (token !== this.startToken) return;
      this.cleanupNodes();
      this.setStatus('error', formatMicError(err));
    }
  }

  stop(): void {
    this.startToken++;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.cleanupNodes();
    this.smoother.reset();
    this.lastValidResult = null;
    this.lastValidAt = 0;
    if (this.status !== 'idle') {
      this.setStatus('idle');
    }
    this.callbacks.onSignalLevel?.(0);
    this.callbacks.onPitch(null, false);
  }

  private readonly tick = (): void => {
    if (this.status !== 'listening' || !this.analyser) return;

    this.analyser.getFloatTimeDomainData(this.buffer);
    const sampleRate = this.analyser.context.sampleRate;
    const raw = detectPitchYIN(this.buffer, sampleRate, {
      minFreq: 50,
      maxFreq: 1400,
      threshold: 0.16,
      rmsThreshold: 0.003,
    });

    const rms = raw ? raw.rms : computeRms(this.buffer);
    this.callbacks.onSignalLevel?.(rms);

    const now = performance.now();
    if (raw) {
      const smoothedFreq = this.smoother.push(raw.frequency);
      if (smoothedFreq !== null) {
        const reading: PitchResult = {
          frequency: smoothedFreq,
          clarity: raw.clarity,
          rms: raw.rms,
        };
        this.lastValidResult = reading;
        this.lastValidAt = now;
        this.callbacks.onPitch(reading, false);
      } else if (this.lastValidResult && now - this.lastValidAt < HOLD_DURATION_MS) {
        this.callbacks.onPitch(this.lastValidResult, true);
      }
    } else if (this.lastValidResult && now - this.lastValidAt < HOLD_DURATION_MS) {
      this.callbacks.onPitch(this.lastValidResult, true);
    } else {
      if (this.lastValidResult) {
        this.smoother.reset();
        this.lastValidResult = null;
      }
      this.callbacks.onPitch(null, false);
    }

    this.rafId = requestAnimationFrame(this.tick);
  };

  private readonly handleTrackEnded = (): void => {
    this.stop();
  };

  private cleanupNodes(): void {
    try {
      this.source?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.highpass?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.filter?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.analyser?.disconnect();
    } catch {
      // ignore
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        track.removeEventListener('ended', this.handleTrackEnded);
        track.stop();
      });
    }
    this.source = null;
    this.highpass = null;
    this.filter = null;
    this.analyser = null;
    this.stream = null;
  }

  private setStatus(status: TunerStatus, errorMessage?: string): void {
    this.status = status;
    this.callbacks.onStateChange(status, errorMessage);
  }
}

function formatMicError(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name: unknown }).name);
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Mic access denied.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone found.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Microphone in use.';
    }
  }
  return 'Could not start microphone.';
}
