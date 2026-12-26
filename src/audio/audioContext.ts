type AudioContextConstructor = typeof AudioContext;

let sharedCtx: AudioContext | null = null;
let masterInput: AudioNode | null = null;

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
    // Use balanced default buffer size to avoid underrun crackles during UI taps
    sharedCtx = new Ctor();
    masterInput = null;
  }
  return sharedCtx;
}

/**
 * Shared output chain: gentle 55 Hz highpass prevents sub-bass excursion on
 * small device speakers, followed by a soft peak limiter to stop clipping.
 */
export function getMasterOutput(ctx: AudioContext): AudioNode {
  if (!masterInput || masterInput.context !== ctx) {
    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'highpass';
    subFilter.frequency.value = 55;
    subFilter.Q.value = 0.5;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 12;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.1;

    subFilter.connect(limiter);
    limiter.connect(ctx.destination);
    masterInput = subFilter;
  }
  return masterInput;
}

export async function ensureAudioContext(): Promise<AudioContext> {
  const ctx = getAudioContext();
  // Cast to string because iOS Safari can enter 'interrupted' outside standard TS union
  if ((ctx.state as string) !== 'running') {
    await ctx.resume();
  }
  return ctx;
}

export function suspendAudioContextNow(): void {
  if (sharedCtx && sharedCtx.state === 'running') {
    void sharedCtx.suspend().catch(() => {
      // ignore suspend errors
    });
  }
}
