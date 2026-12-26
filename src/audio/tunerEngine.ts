import { ensureAudioContext } from './audioContext';
import { detectPitchYIN, PitchSmoother, type PitchResult } from './pitchDetector';

export type Sensitivity = 'low' | 'medium' | 'high';
export type TunerStatus = 'idle' | 'starting' | 'listening' | 'error';

export const SENSITIVITY_THRESHOLDS: Record<Sensitivity, number> = {
  low: 0.02,
  medium: 0.009,
  high: 0.004,
};

export interface TunerCallbacks {
  onPitch: (result: PitchResult | null, isHeld: boolean) => void;
  onStateChange: (status: TunerStatus, errorMessage?: string) => void;
}

const HOLD_DURATION_MS = 600;
const FFT_SIZE = 4096;

export class TunerEngine {
  private readonly callbacks: TunerCallbacks;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buffer: Float32Array<ArrayBuffer> = new Float32Array(FFT_SIZE);
  private rafId: number | null = null;
  private status: TunerStatus = 'idle';
  private startToken = 0;
  private sensitivity: Sensitivity = 'medium';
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

  setSensitivity(sensitivity: Sensitivity): void {
    this.sensitivity = sensitivity;
  }

  async start(): Promise<void> {
    if (this.status === 'listening' || this.status === 'starting') return;

    const token = ++this.startToken;
    this.setStatus('starting');

    if (!navigator.mediaDevices?.getUserMedia) {
      this.setStatus(
        'error',
        '마이크를 사용할 수 없는 환경입니다. HTTPS 또는 지원 브라우저에서 열어주세요.',
      );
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
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 2000;
      filter.Q.value = 0.707;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0;

      source.connect(filter);
      filter.connect(analyser);

      this.stream = stream;
      this.source = source;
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
    this.callbacks.onPitch(null, false);
  }

  private readonly tick = (): void => {
    if (this.status !== 'listening' || !this.analyser) return;

    this.analyser.getFloatTimeDomainData(this.buffer);
    const sampleRate = this.analyser.context.sampleRate;
    const raw = detectPitchYIN(this.buffer, sampleRate, {
      minFreq: 50,
      maxFreq: 1400,
      threshold: 0.15,
      rmsThreshold: SENSITIVITY_THRESHOLDS[this.sensitivity],
    });

    const now = performance.now();
    if (raw) {
      const smoothedFreq = this.smoother.push(raw.frequency);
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
    } else {
      if (this.lastValidResult) {
        this.smoother.reset();
        this.lastValidResult = null;
      }
      this.callbacks.onPitch(null, false);
    }

    this.rafId = requestAnimationFrame(this.tick);
  };

  private cleanupNodes(): void {
    try {
      this.source?.disconnect();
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
      this.stream.getTracks().forEach((track) => track.stop());
    }
    this.source = null;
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
      return '마이크 권한이 거부되었습니다. 브라우저 설정에서 마이크를 허용해주세요.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return '연결된 마이크를 찾을 수 없습니다.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return '마이크가 다른 앱에서 사용 중입니다.';
    }
  }
  return '마이크를 시작하지 못했습니다. 다시 시도해주세요.';
}
