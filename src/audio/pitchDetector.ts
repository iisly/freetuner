export interface PitchResult {
  frequency: number;
  clarity: number;
  rms: number;
}

export interface YinOptions {
  minFreq?: number;
  maxFreq?: number;
  threshold?: number;
  rmsThreshold?: number;
}

/**
 * YIN fundamental frequency estimator with cumulative mean normalized
 * difference (CMND), subharmonic/octave disambiguation for weak-fundamental
 * guitar bass strings, and parabolic interpolation for sub-sample precision.
 */
export function detectPitchYIN(
  buffer: Float32Array,
  sampleRate: number,
  options: YinOptions = {},
): PitchResult | null {
  const minFreq = options.minFreq ?? 50;
  const maxFreq = options.maxFreq ?? 1400;
  const threshold = options.threshold ?? 0.2;
  const rmsThreshold = options.rmsThreshold ?? 0.003;

  const n = buffer.length;
  if (n < 64 || sampleRate <= 0) return null;

  // Compute mean (DC offset) and RMS
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += buffer[i];
  }
  const mean = sum / n;

  let energy = 0;
  for (let i = 0; i < n; i++) {
    const v = buffer[i] - mean;
    energy += v * v;
  }
  const rms = Math.sqrt(energy / n);
  if (rms < rmsThreshold) return null;

  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
  const tauMax = Math.min(Math.floor(n / 2) - 1, Math.ceil(sampleRate / minFreq));
  if (tauMax <= tauMin) return null;

  // Integration window W keeps array accesses strictly in bounds and fast
  const windowSize = Math.min(n - tauMax - 1, 2048);
  if (windowSize < 128) return null;

  // Difference function d(tau) and CMND d'(tau)
  const cmnd = new Float32Array(tauMax + 1);
  cmnd[0] = 1;

  let runningSum = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    let diff = 0;
    for (let i = 0; i < windowSize; i++) {
      const d = buffer[i] - buffer[i + tau];
      diff += d * d;
    }
    runningSum += diff;
    cmnd[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
  }

  // Step 1: Absolute threshold — first local minimum below threshold
  let tauEstimate = -1;
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (cmnd[tau] < threshold) {
      while (tau + 1 < tauMax && cmnd[tau + 1] < cmnd[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Step 2: Fallback global minimum for quiet/noisy plucks
  if (tauEstimate === -1) {
    let minTau = tauMin;
    let minVal = cmnd[tauMin];
    for (let tau = tauMin + 1; tau < tauMax; tau++) {
      if (cmnd[tau] < minVal) {
        minVal = cmnd[tau];
        minTau = tau;
      }
    }
    if (minVal < 0.25) {
      tauEstimate = minTau;
    } else {
      return null;
    }
  }

  let bestTau = tauEstimate;
  let bestVal = cmnd[bestTau];

  // Step 3: Octave / subharmonic disambiguation for weak-fundamental low strings.
  // Phone mics heavily attenuate <120 Hz, so 2nd/3rd harmonics can yield a shallow
  // dip at tau/2 or tau/3 while the true fundamental at 2*tau or 3*tau is deeper.
  if (bestVal > 0.015) {
    for (const mult of [2, 3]) {
      const approx = Math.round(tauEstimate * mult);
      if (approx >= tauMax) continue;
      const radius = Math.max(4, Math.round(approx * 0.03));
      const start = Math.max(tauMin, approx - radius);
      const end = Math.min(tauMax - 1, approx + radius);

      let localMinIdx = start;
      let localMinVal = cmnd[start];
      for (let t = start + 1; t <= end; t++) {
        if (cmnd[t] < localMinVal) {
          localMinVal = cmnd[t];
          localMinIdx = t;
        }
      }

      if (localMinVal < 0.06 && localMinVal < bestVal * 0.6 && bestVal - localMinVal > 0.012) {
        bestTau = localMinIdx;
        bestVal = localMinVal;
      }
    }
  }

  // Step 4: Parabolic interpolation around bestTau
  let refinedTau = bestTau;
  if (bestTau > 1 && bestTau < tauMax) {
    const s0 = cmnd[bestTau - 1];
    const s1 = cmnd[bestTau];
    const s2 = cmnd[bestTau + 1];
    const denom = 2 * (s0 - 2 * s1 + s2);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s0 - s2) / denom;
      if (Math.abs(shift) <= 1) {
        refinedTau = bestTau + shift;
      }
    }
  }

  const frequency = sampleRate / refinedTau;
  if (!Number.isFinite(frequency) || frequency < minFreq || frequency > maxFreq) {
    return null;
  }

  return {
    frequency,
    clarity: Math.max(0, Math.min(1, 1 - bestVal)),
    rms,
  };
}

/**
 * 2-frame onset confirmation + median + adaptive exponential smoother.
 * Prevents pick-attack transients and single-frame octave glitches from jumping
 * while staying responsive during real-time tuning.
 */
export class PitchSmoother {
  private readonly medianWindow: number[] = [];
  private readonly windowSize: number;
  private smoothed: number | null = null;
  private pendingFreq: number | null = null;

  constructor(windowSize = 5) {
    this.windowSize = Math.max(1, windowSize);
  }

  push(frequency: number): number | null {
    // 2-frame onset confirmation so pick-attack noise never flashes a wrong note
    if (this.smoothed === null) {
      if (this.pendingFreq === null) {
        this.pendingFreq = frequency;
        return null;
      }
      const onsetCents = Math.abs(1200 * Math.log2(frequency / this.pendingFreq));
      if (onsetCents <= 90) {
        this.medianWindow.push(this.pendingFreq, frequency);
        this.smoothed = (this.pendingFreq + frequency) / 2;
        this.pendingFreq = null;
        return this.smoothed;
      }
      this.pendingFreq = frequency;
      return null;
    }

    this.medianWindow.push(frequency);
    if (this.medianWindow.length > this.windowSize) {
      this.medianWindow.shift();
    }

    const sorted = [...this.medianWindow].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];

    const centsDiff = Math.abs(1200 * Math.log2(median / this.smoothed));
    // Snap quickly on string change / big jump; smooth tightly when fine-tuning
    const alpha = centsDiff > 40 ? 0.65 : centsDiff > 10 ? 0.32 : 0.18;
    this.smoothed = this.smoothed + (median - this.smoothed) * alpha;
    return this.smoothed;
  }

  reset(): void {
    this.medianWindow.length = 0;
    this.smoothed = null;
    this.pendingFreq = null;
  }
}
