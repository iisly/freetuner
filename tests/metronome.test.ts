import { describe, expect, it } from 'vitest';
import { BPM_MAX, BPM_MIN, TapTempoTracker } from '../src/audio/metronomeEngine';

describe('TapTempoTracker', () => {
  it('returns null on first tap and computes accurate BPM from subsequent taps', () => {
    const tracker = new TapTempoTracker();
    expect(tracker.tap(0)).toBeNull();
    expect(tracker.tap(500)).toBe(120);
    expect(tracker.tap(1000)).toBe(120);
    expect(tracker.tap(1500)).toBe(120);
  });

  it('computes 90 BPM from ~667ms intervals', () => {
    const tracker = new TapTempoTracker();
    expect(tracker.tap(1000)).toBeNull();
    expect(tracker.tap(1667)).toBe(90);
    expect(tracker.tap(2333)).toBe(90);
  });

  it('resets after a pause longer than resetGapMs', () => {
    const tracker = new TapTempoTracker(6, 2500);
    tracker.tap(0);
    expect(tracker.tap(500)).toBe(120);
    // Pause > 2.5s
    expect(tracker.tap(4000)).toBeNull();
    expect(tracker.tap(5000)).toBe(60);
  });

  it('clamps BPM to [BPM_MIN, BPM_MAX]', () => {
    const tracker = new TapTempoTracker();
    tracker.tap(0);
    expect(tracker.tap(50)).toBe(BPM_MAX);

    tracker.reset();
    tracker.tap(0);
    expect(tracker.tap(2400)).toBe(BPM_MIN);
  });
});
