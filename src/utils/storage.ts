import type { Accidental } from '../audio/music';
import type { BeatState, MetronomeSound, Subdivision } from '../audio/metronomeEngine';
import { BPM_MAX, BPM_MIN, TIME_SIGNATURES } from '../audio/metronomeEngine';
import type { Sensitivity } from '../audio/tunerEngine';
import type { ToneMode, ToneWaveform } from '../audio/toneEngine';

export interface AppSettings {
  a4Hz: number;
  capo: number;
  accidental: Accidental;
  presetId: string;
  sensitivity: Sensitivity;
  wakeLock: boolean;
  haptic: boolean;
  metronome: {
    bpm: number;
    timeSignature: string;
    beatStates: BeatState[];
    subdivision: Subdivision;
    sound: MetronomeSound;
    volume: number;
  };
  tone: {
    midi: number;
    waveform: ToneWaveform;
    volume: number;
    mode: ToneMode;
  };
}

const STORAGE_KEY = 'freetuner:v1';

export const DEFAULT_SETTINGS: AppSettings = {
  a4Hz: 440,
  capo: 0,
  accidental: 'sharp',
  presetId: 'standard',
  sensitivity: 'medium',
  wakeLock: true,
  haptic: true,
  metronome: {
    bpm: 100,
    timeSignature: '4/4',
    beatStates: ['accent', 'normal', 'normal', 'normal'],
    subdivision: 1,
    sound: 'click',
    volume: 0.85,
  },
  tone: {
    midi: 69,
    waveform: 'warm',
    volume: 0.65,
    mode: 'drone',
  },
};

function isBeatState(v: unknown): v is BeatState {
  return v === 'accent' || v === 'normal' || v === 'mute';
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function parseToneWaveform(raw: unknown): ToneWaveform {
  if (raw === 'pure' || raw === 'sine') return 'pure';
  return 'warm';
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<AppSettings>;

    const ts =
      TIME_SIGNATURES.find((t) => t.id === parsed.metronome?.timeSignature) ??
      TIME_SIGNATURES[2];
    const savedBeats = parsed.metronome?.beatStates;
    const beatStates =
      Array.isArray(savedBeats) && savedBeats.length === ts.beats && savedBeats.every(isBeatState)
        ? savedBeats
        : [...ts.defaultPattern];

    const sub = parsed.metronome?.subdivision;
    const subdivision: Subdivision =
      sub === 1 || sub === 2 || sub === 3 || sub === 4 ? sub : 1;

    const snd = parsed.metronome?.sound;
    const sound: MetronomeSound =
      snd === 'click' || snd === 'wood' || snd === 'soft' ? snd : 'click';

    const sens = parsed.sensitivity;
    const sensitivity: Sensitivity =
      sens === 'low' || sens === 'medium' || sens === 'high' ? sens : 'medium';

    const mode: ToneMode = parsed.tone?.mode === 'pluck' ? 'pluck' : 'drone';

    return {
      a4Hz: Math.round(clampNumber(parsed.a4Hz, 430, 450, 440)),
      capo: Math.round(clampNumber(parsed.capo, 0, 7, 0)),
      accidental: parsed.accidental === 'flat' ? 'flat' : 'sharp',
      presetId: typeof parsed.presetId === 'string' ? parsed.presetId : 'standard',
      sensitivity,
      wakeLock: typeof parsed.wakeLock === 'boolean' ? parsed.wakeLock : true,
      haptic: typeof parsed.haptic === 'boolean' ? parsed.haptic : true,
      metronome: {
        bpm: Math.round(clampNumber(parsed.metronome?.bpm, BPM_MIN, BPM_MAX, 100)),
        timeSignature: ts.id,
        beatStates,
        subdivision,
        sound,
        volume: clampNumber(parsed.metronome?.volume, 0, 1, 0.85),
      },
      tone: {
        midi: Math.round(clampNumber(parsed.tone?.midi, 36, 95, 69)),
        waveform: parseToneWaveform(parsed.tone?.waveform),
        volume: clampNumber(parsed.tone?.volume, 0, 1, 0.65),
        mode,
      },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}
