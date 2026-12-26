export type Accidental = 'sharp' | 'flat';

export interface NoteInfo {
  frequency: number;
  targetFrequency: number;
  midi: number;
  name: string;
  octave: number;
  label: string;
  cents: number;
}

export interface TuningString {
  /** Guitar string number (6 = lowest, 1 = highest). */
  stringNumber: number;
  midi: number;
}

export interface TuningPreset {
  id: string;
  label: string;
  subtitle: string;
  strings: TuningString[];
}

export interface ClosestStringResult {
  stringIndex: number;
  target: TuningString;
  targetFrequency: number;
  cents: number;
}

const SHARP_NAMES = [
  'C',
  'C♯',
  'D',
  'D♯',
  'E',
  'F',
  'F♯',
  'G',
  'G♯',
  'A',
  'A♯',
  'B',
] as const;

const FLAT_NAMES = [
  'C',
  'D♭',
  'D',
  'E♭',
  'E',
  'F',
  'G♭',
  'G',
  'A♭',
  'A',
  'B♭',
  'B',
] as const;

export function getNoteNames(accidental: Accidental): readonly string[] {
  return accidental === 'flat' ? FLAT_NAMES : SHARP_NAMES;
}

export function frequencyToMidi(freq: number, a4Hz = 440): number {
  return 69 + 12 * Math.log2(freq / a4Hz);
}

export function midiToFrequency(midi: number, a4Hz = 440): number {
  return a4Hz * Math.pow(2, (midi - 69) / 12);
}

export function centsBetween(freq: number, targetFreq: number): number {
  return 1200 * Math.log2(freq / targetFreq);
}

export function midiToNoteName(
  midi: number,
  accidental: Accidental = 'sharp',
): { name: string; octave: number; label: string } {
  const rounded = Math.round(midi);
  const pitchClass = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  const name = getNoteNames(accidental)[pitchClass];
  return { name, octave, label: `${name}${octave}` };
}

export function frequencyToNoteInfo(
  freq: number,
  a4Hz = 440,
  accidental: Accidental = 'sharp',
): NoteInfo {
  const exactMidi = frequencyToMidi(freq, a4Hz);
  const midi = Math.round(exactMidi);
  const targetFrequency = midiToFrequency(midi, a4Hz);
  const cents = centsBetween(freq, targetFrequency);
  const { name, octave, label } = midiToNoteName(midi, accidental);
  return {
    frequency: freq,
    targetFrequency,
    midi,
    name,
    octave,
    label,
    cents,
  };
}

function makeStrings(midis: readonly number[]): TuningString[] {
  return midis.map((midi, idx) => ({
    stringNumber: midis.length - idx,
    midi,
  }));
}

export function applyCapo(
  strings: readonly TuningString[],
  capoFret: number,
): TuningString[] {
  const fret = Math.max(0, Math.round(capoFret));
  if (fret === 0) return [...strings];
  return strings.map((s) => ({ stringNumber: s.stringNumber, midi: s.midi + fret }));
}

export const TUNING_PRESETS: readonly TuningPreset[] = [
  {
    id: 'standard',
    label: 'Standard',
    subtitle: 'E A D G B E',
    strings: makeStrings([40, 45, 50, 55, 59, 64]),
  },
  {
    id: 'chromatic',
    label: 'Chromatic',
    subtitle: 'Any Note',
    strings: [],
  },
  {
    id: 'drop-d',
    label: 'Drop D',
    subtitle: 'D A D G B E',
    strings: makeStrings([38, 45, 50, 55, 59, 64]),
  },
  {
    id: 'eb-standard',
    label: 'E♭ Standard',
    subtitle: 'Half-Step Down',
    strings: makeStrings([39, 44, 49, 54, 58, 63]),
  },
  {
    id: 'd-standard',
    label: 'D Standard',
    subtitle: 'D G C F A D',
    strings: makeStrings([38, 43, 48, 53, 57, 62]),
  },
  {
    id: 'drop-c',
    label: 'Drop C',
    subtitle: 'C G C F A D',
    strings: makeStrings([36, 43, 48, 53, 57, 62]),
  },
  {
    id: 'open-g',
    label: 'Open G',
    subtitle: 'D G D G B D',
    strings: makeStrings([38, 43, 50, 55, 59, 62]),
  },
  {
    id: 'open-d',
    label: 'Open D',
    subtitle: 'D A D F♯ A D',
    strings: makeStrings([38, 45, 50, 54, 57, 62]),
  },
  {
    id: 'dadgad',
    label: 'DADGAD',
    subtitle: 'D A D G A D',
    strings: makeStrings([38, 45, 50, 55, 57, 62]),
  },
];

export function getPresetById(id: string): TuningPreset {
  return TUNING_PRESETS.find((p) => p.id === id) ?? TUNING_PRESETS[0];
}

export function findClosestString(
  freq: number,
  strings: readonly TuningString[],
  a4Hz = 440,
): ClosestStringResult {
  if (strings.length === 0) {
    throw new Error('Cannot find closest string in an empty tuning preset');
  }
  let bestIdx = 0;
  let bestTargetFreq = midiToFrequency(strings[0].midi, a4Hz);
  let bestCents = centsBetween(freq, bestTargetFreq);
  let bestAbs = Math.abs(bestCents);

  for (let i = 1; i < strings.length; i++) {
    const tf = midiToFrequency(strings[i].midi, a4Hz);
    const c = centsBetween(freq, tf);
    const abs = Math.abs(c);
    if (abs < bestAbs) {
      bestAbs = abs;
      bestIdx = i;
      bestTargetFreq = tf;
      bestCents = c;
    }
  }

  return {
    stringIndex: bestIdx,
    target: strings[bestIdx],
    targetFrequency: bestTargetFreq,
    cents: bestCents,
  };
}

export function getTempoMarking(bpm: number): string {
  if (bpm < 60) return 'Largo';
  if (bpm < 76) return 'Adagio';
  if (bpm < 108) return 'Andante';
  if (bpm < 120) return 'Moderato';
  if (bpm < 156) return 'Allegro';
  if (bpm < 176) return 'Vivace';
  return 'Presto';
}
