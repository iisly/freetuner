type AudioContextConstructor = typeof AudioContext;

let sharedCtx: AudioContext | null = null;
let masterLimiter: DynamicsCompressorNode | null = null;
let idleSuspendTimer: number | null = null;

function getConstructor(): AudioContextConstructor {
  const win = window as Window & { webkitAudioContext?: AudioContextConstructor };
  const Ctor = window.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API is not supported in this browser.');
  }
  return Ctor;
}

export function getAudioContext(): AudioContext {
  if (!sharedCtx || sharedCtx.state === 'closed') {
    const Ctor = getConstructor();
    sharedCtx = new Ctor({ latencyHint: 'interactive' });
    masterLimiter = null;
  }
  return sharedCtx;
}

/**
 * Shared soft peak limiter protecting device speakers from clipping when
 * metronome and reference tones play simultaneously.
 */
export function getMasterOutput(ctx: AudioContext): AudioNode {
  if (!masterLimiter || masterLimiter.context !== ctx) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.08;
    limiter.connect(ctx.destination);
    masterLimiter = limiter;
  }
  return masterLimiter;
}

function clearIdleSuspendTimer(): void {
  if (idleSuspendTimer !== null) {
    clearTimeout(idleSuspendTimer);
    idleSuspendTimer = null;
  }
}

export async function ensureAudioContext(): Promise<AudioContext> {
  clearIdleSuspendTimer();
  const ctx = getAudioContext();
  // Cast to string because iOS Safari can enter 'interrupted' outside standard TS union
  if ((ctx.state as string) !== 'running') {
    await ctx.resume();
  }
  return ctx;
}

export function scheduleSuspendIfIdle(
  isAnythingActive: () => boolean,
  delayMs = 2000,
): void {
  clearIdleSuspendTimer();
  idleSuspendTimer = window.setTimeout(() => {
    idleSuspendTimer = null;
    if (!isAnythingActive() && sharedCtx && sharedCtx.state === 'running') {
      void sharedCtx.suspend().catch(() => {
        // ignore suspend errors
      });
    }
  }, delayMs);
}

export function suspendAudioContextNow(): void {
  clearIdleSuspendTimer();
  if (sharedCtx && sharedCtx.state === 'running') {
    void sharedCtx.suspend().catch(() => {
      // ignore suspend errors
    });
  }
}
