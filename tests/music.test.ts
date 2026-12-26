import { describe, expect, it } from 'vitest';
import {
  TUNING_PRESETS,
  centsBetween,
  findClosestString,
  frequencyToMidi,
  frequencyToNoteInfo,
  getPresetById,
  getTempoMarking,
  midiToFrequency,
  midiToNoteName,
} from '../src/audio/music';

describe('music helpers', () => {
  it('converts between frequency and MIDI accurately', () => {
    expect(midiToFrequency(69, 440)).toBeCloseTo(440, 5);
    expect(midiToFrequency(69, 432)).toBeCloseTo(432, 5);
    expect(midiToFrequency(40, 440)).toBeCloseTo(82.4069, 3); // Guitar E2
    expect(frequencyToMidi(440, 440)).toBeCloseTo(69, 5);
    expect(frequencyToMidi(220, 440)).toBeCloseTo(57, 5);
  });

  it('computes cents difference correctly', () => {
    expect(centsBetween(440, 440)).toBeCloseTo(0, 5);
    expect(centsBetween(440 * Math.pow(2, 10 / 1200), 440)).toBeCloseTo(10, 4);
    expect(centsBetween(440 * Math.pow(2, -25 / 1200), 440)).toBeCloseTo(-25, 4);
  });

  it('formats sharp and flat note names', () => {
    expect(midiToNoteName(61, 'sharp')).toEqual({ name: 'C♯', octave: 4, label: 'C♯4' });
    expect(midiToNoteName(61, 'flat')).toEqual({ name: 'D♭', octave: 4, label: 'D♭4' });
    expect(midiToNoteName(40, 'sharp')).toEqual({ name: 'E', octave: 2, label: 'E2' });
  });

  it('identifies frequencyToNoteInfo across A4 calibrations', () => {
    const a4 = frequencyToNoteInfo(440, 440, 'sharp');
    expect(a4.label).toBe('A4');
    expect(a4.cents).toBeCloseTo(0, 4);

    const a432 = frequencyToNoteInfo(432, 432, 'sharp');
    expect(a432.label).toBe('A4');
    expect(a432.cents).toBeCloseTo(0, 4);

    const flatA = frequencyToNoteInfo(438, 442, 'flat');
    expect(flatA.label).toBe('A4');
    expect(flatA.cents).toBeLessThan(0);

    const eb3 = frequencyToNoteInfo(midiToFrequency(51, 440), 440, 'flat');
    expect(eb3.label).toBe('E♭3');
  });

  it('contains all expected guitar presets with valid strings', () => {
    const ids = TUNING_PRESETS.map((p) => p.id);
    expect(ids).toEqual([
      'standard',
      'chromatic',
      'drop-d',
      'eb-standard',
      'd-standard',
      'open-g',
      'dadgad',
      'open-d',
    ]);

    for (const preset of TUNING_PRESETS) {
      if (preset.id === 'chromatic') {
        expect(preset.strings).toHaveLength(0);
      } else {
        expect(preset.strings).toHaveLength(6);
        expect(preset.strings.map((s) => s.stringNumber)).toEqual([6, 5, 4, 3, 2, 1]);
      }
    }
  });

  it('finds closest string accurately for Standard and Drop D', () => {
    const standard = getPresetById('standard');
    const nearA2 = findClosestString(111.5, standard.strings, 440);
    expect(nearA2.target.stringNumber).toBe(5);
    expect(nearA2.cents).toBeGreaterThan(0);

    const dropD = getPresetById('drop-d');
    const nearD2 = findClosestString(73.42, dropD.strings, 440);
    expect(nearD2.target.stringNumber).toBe(6);
    expect(Math.abs(nearD2.cents)).toBeLessThan(1);
  });

  it('returns sensible tempo markings', () => {
    expect(getTempoMarking(50)).toBe('Largo');
    expect(getTempoMarking(70)).toBe('Adagio');
    expect(getTempoMarking(96)).toBe('Andante');
    expect(getTempoMarking(116)).toBe('Moderato');
    expect(getTempoMarking(136)).toBe('Allegro');
    expect(getTempoMarking(165)).toBe('Vivace');
    expect(getTempoMarking(200)).toBe('Presto');
  });
});
