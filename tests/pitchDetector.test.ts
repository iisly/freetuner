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
      // Quiet (~0.005 RMS) with stronger 2nd/3rd harmonics like an unplugged guitar
      buf[i] = 0.009 * (0.3 * Math.sin(t) + 0.6 * Math.sin(2 * t) + 0.35 * Math.sin(3 * t));
    }
    const res = detectPitchYIN(buf, sampleRate);
    expect(res).not.toBeNull();
    const errCents = Math.abs(centsBetween(res!.frequency, hz));
    expect(errCents, `quiet E2 err=${errCents.toFixed(3)}¢`).toBeLessThan(0.5);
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
  it('rejects a single-frame octave glitch', () => {
    const smoother = new PitchSmoother(5);
    expect(smoother.push(110)).toBeCloseTo(110, 2);
    expect(smoother.push(110.2)).toBeCloseTo(110, 0);
    // Single octave spike
    const spiked = smoother.push(220);
    expect(Math.abs(spiked - 110)).toBeLessThan(2);
    expect(smoother.push(109.9)).toBeCloseTo(110, 0);
    expect(smoother.push(110.1)).toBeCloseTo(110, 0);
  });

  it('resets state cleanly', () => {
    const smoother = new PitchSmoother(5);
    smoother.push(82.4);
    smoother.push(82.4);
    smoother.reset();
    expect(smoother.push(329.6)).toBeCloseTo(329.6, 2);
  });
});
