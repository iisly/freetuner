import { describe, expect, it } from 'vitest';
import { centsBetween } from '../src/audio/music';
import { detectPitchYIN, PitchSmoother } from '../src/audio/pitchDetector';

function makeSineBuffer(freq: number, sampleRate: number, length = 4096): Float32Array {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buf[i] = 0.6 * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return buf;
}

function makeHarmonicBuffer(freq: number, sampleRate: number, length = 4096): Float32Array {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = (2 * Math.PI * freq * i) / sampleRate;
    buf[i] =
      0.5 * Math.sin(t) +
      0.25 * Math.sin(2 * t) +
      0.125 * Math.sin(3 * t) +
      0.06 * Math.sin(4 * t);
  }
  return buf;
}

const GUITAR_FREQS = [
  { name: 'C2 (Drop C)', hz: 65.4064 },
  { name: 'D2 (Drop D)', hz: 73.4162 },
  { name: 'E2 (6th)', hz: 82.4069 },
  { name: 'A2 (5th)', hz: 110.0 },
  { name: 'D3 (4th)', hz: 146.8324 },
  { name: 'G3 (3rd)', hz: 195.9977 },
  { name: 'B3 (2nd)', hz: 246.9417 },
  { name: 'E4 (1st)', hz: 329.6276 },
  { name: 'A4 (Ref)', hz: 440.0 },
];

describe('detectPitchYIN', () => {
  for (const sampleRate of [44100, 48000]) {
    it(`detects pure sine guitar frequencies within 0.5 cents @ ${sampleRate}Hz`, () => {
      for (const note of GUITAR_FREQS) {
        const buf = makeSineBuffer(note.hz, sampleRate);
        const res = detectPitchYIN(buf, sampleRate);
        expect(res, `${note.name} should be detected`).not.toBeNull();
        const errCents = Math.abs(centsBetween(res!.frequency, note.hz));
        expect(errCents, `${note.name} err=${errCents.toFixed(3)}¢`).toBeLessThan(0.5);
      }
    });

    it(`detects harmonic-rich guitar tones within 0.5 cents @ ${sampleRate}Hz`, () => {
      for (const note of GUITAR_FREQS) {
        const buf = makeHarmonicBuffer(note.hz, sampleRate);
        const res = detectPitchYIN(buf, sampleRate);
        expect(res, `${note.name} harmonic should be detected`).not.toBeNull();
        const errCents = Math.abs(centsBetween(res!.frequency, note.hz));
        expect(errCents, `${note.name} harmonic err=${errCents.toFixed(3)}¢`).toBeLessThan(0.5);
      }
    });
  }

  it('detects quiet low E2 with weak fundamental accurately', () => {
    const hz = 82.4069;
    const sampleRate = 48000;
    const buf = new Float32Array(4096);
    for (let i = 0; i < buf.length; i++) {
      const t = (2 * Math.PI * hz * i) / sampleRate;
      buf[i] = 0.009 * (0.3 * Math.sin(t) + 0.6 * Math.sin(2 * t) + 0.35 * Math.sin(3 * t));
    }
    const res = detectPitchYIN(buf, sampleRate);
    expect(res).not.toBeNull();
    const errCents = Math.abs(centsBetween(res!.frequency, hz));
    expect(errCents, `quiet E2 err=${errCents.toFixed(3)}¢`).toBeLessThan(0.5);
  });

  it('locks onto true fundamental when 2nd harmonic dominates (-18dB fundamental)', () => {
    const sampleRate = 48000;
    const lowStrings = [
      { name: 'D2', hz: 73.4162 },
      { name: 'E2', hz: 82.4069 },
      { name: 'A2', hz: 110.0 },
    ];

    for (const s of lowStrings) {
      // Multi-harmonic phone-mic spectrum
      const rich = new Float32Array(4096);
      for (let i = 0; i < rich.length; i++) {
        const t = (2 * Math.PI * s.hz * i) / sampleRate;
        rich[i] =
          0.12 * Math.sin(t) +
          1.0 * Math.sin(2 * t) +
          0.35 * Math.sin(3 * t) +
          0.25 * Math.sin(4 * t);
      }
      const resRich = detectPitchYIN(rich, sampleRate);
      expect(resRich, `${s.name} rich`).not.toBeNull();
      expect(Math.abs(centsBetween(resRich!.frequency, s.hz)), `${s.name} rich err`).toBeLessThan(
        0.5,
      );

      // 2-harmonic-only phone-mic spectrum
      const twoHarm = new Float32Array(4096);
      for (let i = 0; i < twoHarm.length; i++) {
        const t = (2 * Math.PI * s.hz * i) / sampleRate;
        twoHarm[i] = 0.15 * Math.sin(t) + 1.0 * Math.sin(2 * t);
      }
      const resTwo = detectPitchYIN(twoHarm, sampleRate);
      expect(resTwo, `${s.name} 2-harm`).not.toBeNull();
      expect(Math.abs(centsBetween(resTwo!.frequency, s.hz)), `${s.name} 2-harm err`).toBeLessThan(
        0.5,
      );
    }
  });

  it('does not falsely drop E3, A3, or E4 down an octave', () => {
    const sampleRate = 48000;
    const highStrings = [
      { name: 'E3', hz: 164.8138 },
      { name: 'A3', hz: 220.0 },
      { name: 'E4', hz: 329.6276 },
    ];

    for (const s of highStrings) {
      const pure = detectPitchYIN(makeSineBuffer(s.hz, sampleRate), sampleRate);
      expect(pure, `${s.name} pure`).not.toBeNull();
      expect(Math.abs(centsBetween(pure!.frequency, s.hz)), `${s.name} pure err`).toBeLessThan(0.5);

      const harm = detectPitchYIN(makeHarmonicBuffer(s.hz, sampleRate), sampleRate);
      expect(harm, `${s.name} harm`).not.toBeNull();
      expect(Math.abs(centsBetween(harm!.frequency, s.hz)), `${s.name} harm err`).toBeLessThan(0.5);
    }
  });

  it('does not drop quiet D3 down an octave in 60Hz/120Hz room hum', () => {
    const hz = 146.8324;
    const sampleRate = 48000;
    const buf = new Float32Array(4096);
    for (let i = 0; i < buf.length; i++) {
      const t = (2 * Math.PI * hz * i) / sampleRate;
      const hum =
        0.002 * Math.sin((2 * Math.PI * 60 * i) / sampleRate) +
        0.0015 * Math.sin((2 * Math.PI * 120 * i) / sampleRate);
      buf[i] = 0.01 * (0.5 * Math.sin(t) + 0.35 * Math.sin(2 * t) + 0.15 * Math.sin(3 * t)) + hum;
    }
    const res = detectPitchYIN(buf, sampleRate);
    expect(res).not.toBeNull();
    const errCents = Math.abs(centsBetween(res!.frequency, hz));
    expect(errCents, `quiet D3+hum err=${errCents.toFixed(2)}¢`).toBeLessThan(5);
  });

  it('returns null for silence', () => {
    const buf = new Float32Array(4096);
    expect(detectPitchYIN(buf, 48000)).toBeNull();
  });

  it('returns null for deterministic white noise', () => {
    const buf = new Float32Array(4096);
    let seed = 123456789;
    for (let i = 0; i < buf.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      buf[i] = (seed / 0xffffffff) * 2 - 1;
    }
    expect(detectPitchYIN(buf, 48000)).toBeNull();
  });
});

describe('PitchSmoother', () => {
  it('requires 2 consistent frames on onset and rejects initial pick-attack glitch', () => {
    const smoother = new PitchSmoother(5);
    // Initial transient frame (wrong octave)
    expect(smoother.push(165)).toBeNull();
    // Next frame jumps to true note -> replaces pending, still returns null
    expect(smoother.push(82.4)).toBeNull();
    // Second consistent frame locks in
    const locked = smoother.push(82.5);
    expect(locked).not.toBeNull();
    expect(locked!).toBeCloseTo(82.45, 1);
  });

  it('rejects a single-frame octave glitch', () => {
    const smoother = new PitchSmoother(5);
    expect(smoother.push(110)).toBeNull();
    expect(smoother.push(110.2)).toBeCloseTo(110.1, 1);
    // Single octave spike
    const spiked = smoother.push(220);
    expect(spiked).not.toBeNull();
    expect(Math.abs(spiked! - 110)).toBeLessThan(2);
    expect(smoother.push(109.9)).toBeCloseTo(110, 0);
    expect(smoother.push(110.1)).toBeCloseTo(110, 0);
  });

  it('resets state cleanly', () => {
    const smoother = new PitchSmoother(5);
    smoother.push(82.4);
    smoother.push(82.4);
    smoother.reset();
    expect(smoother.push(329.6)).toBeNull();
    expect(smoother.push(329.6)).toBeCloseTo(329.6, 2);
  });
});
