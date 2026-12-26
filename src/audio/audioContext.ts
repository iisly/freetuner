type AudioContextConstructor = typeof AudioContext;

let sharedCtx: AudioContext | null = null;

function getConstructor(): AudioContextConstructor {
  const win = window as Window & { webkitAudioContext?: AudioContextConstructor };
  const Ctor = window.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) {
    throw new Error('이 브라우저는 Web Audio API를 지원하지 않습니다.');
  }
  return Ctor;
}

export function getAudioContext(): AudioContext {
  if (!sharedCtx || sharedCtx.state === 'closed') {
    const Ctor = getConstructor();
    sharedCtx = new Ctor({ latencyHint: 'interactive' });
  }
  return sharedCtx;
}

export async function ensureAudioContext(): Promise<AudioContext> {
  const ctx = getAudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }
  return ctx;
}
