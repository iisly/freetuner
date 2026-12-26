import {
  getNoteNames,
  getPresetById,
  midiToFrequency,
  midiToNoteName,
  type Accidental,
} from '../audio/music';
import type { ToneWaveform } from '../audio/toneEngine';
import { ICONS } from './icons';

export interface ToneState {
  midi: number;
  waveform: ToneWaveform;
  volume: number;
}

export interface ToneViewCallbacks {
  onTogglePlay: () => void;
  onSelectMidi: (midi: number, startIfStopped?: boolean) => void;
  onWaveformChange: (waveform: ToneWaveform) => void;
  onVolumeChange: (volume: number) => void;
}

const OCTAVE_MIN = 2;
const OCTAVE_MAX = 6;

export class ToneView {
  readonly el: HTMLElement;
  private state: ToneState;
  private a4Hz: number;
  private accidental: Accidental;
  private presetId: string;
  private playing = false;
  private readonly callbacks: ToneViewCallbacks;

  private readonly noteNameEl: HTMLElement;
  private readonly noteOctaveEl: HTMLElement;
  private readonly freqEl: HTMLElement;
  private readonly stringsLabelEl: HTMLElement;
  private readonly stringsGridEl: HTMLElement;
  private readonly noteGridEl: HTMLElement;
  private readonly octaveValueEl: HTMLElement;
  private readonly waveformSegEl: HTMLElement;
  private readonly volumeSliderEl: HTMLInputElement;
  private readonly playBtnEl: HTMLButtonElement;

  constructor(
    initial: {
      state: ToneState;
      a4Hz: number;
      accidental: Accidental;
      presetId: string;
    },
    callbacks: ToneViewCallbacks,
  ) {
    this.state = { ...initial.state };
    this.a4Hz = initial.a4Hz;
    this.accidental = initial.accidental;
    this.presetId = initial.presetId;
    this.callbacks = callbacks;

    this.el = document.createElement('section');
    this.el.className = 'view tone-view';
    this.el.innerHTML = `
      <div class="tone-hero">
        <div class="tone-note-readout">
          <span class="tone-note-name">A</span>
          <span class="tone-note-octave">4</span>
        </div>
        <div class="tone-freq tabular">440.0 Hz</div>
      </div>

      <div>
        <div class="section-label strings-label">기타 개방현 (Standard)</div>
        <div class="tone-strings-grid"></div>
      </div>

      <div>
        <div class="section-label">크로매틱 음 선택</div>
        <div class="tone-grid"></div>
      </div>

      <div class="controls-card">
        <div class="octave-row">
          <span class="control-label">옥타브</span>
          <div class="a4-control">
            <button type="button" class="mini-btn oct-dec">−</button>
            <span class="a4-readout tabular oct-val">4</span>
            <button type="button" class="mini-btn oct-inc">+</button>
          </div>
        </div>
        <div class="control-group">
          <span class="control-label">파형</span>
          <div class="segmented wf-seg"></div>
        </div>
        <div class="volume-row">
          ${ICONS.volume}
          <input
            type="range"
            class="slider vol-slider"
            min="0"
            max="100"
            value="${Math.round(this.state.volume * 100)}"
            aria-label="기준음 볼륨"
          />
        </div>
      </div>

      <div class="tone-footer">
        <button type="button" class="primary-btn play-btn">
          ${ICONS.play}
          <span>기준음 재생</span>
        </button>
      </div>
    `;

    this.noteNameEl = this.el.querySelector('.tone-note-name')!;
    this.noteOctaveEl = this.el.querySelector('.tone-note-octave')!;
    this.freqEl = this.el.querySelector('.tone-freq')!;
    this.stringsLabelEl = this.el.querySelector('.strings-label')!;
    this.stringsGridEl = this.el.querySelector('.tone-strings-grid')!;
    this.noteGridEl = this.el.querySelector('.tone-grid')!;
    this.octaveValueEl = this.el.querySelector('.oct-val')!;
    this.waveformSegEl = this.el.querySelector('.wf-seg')!;
    this.volumeSliderEl = this.el.querySelector('.vol-slider')!;
    this.playBtnEl = this.el.querySelector('.play-btn')!;

    this.el.querySelector('.oct-dec')!.addEventListener('click', () => {
      this.shiftOctave(-1);
    });
    this.el.querySelector('.oct-inc')!.addEventListener('click', () => {
      this.shiftOctave(1);
    });

    this.volumeSliderEl.addEventListener('input', () => {
      const vol = Number(this.volumeSliderEl.value) / 100;
      this.state.volume = vol;
      this.callbacks.onVolumeChange(vol);
    });

    this.playBtnEl.addEventListener('click', () => {
      this.callbacks.onTogglePlay();
    });

    this.renderAll();
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.noteNameEl.classList.toggle('playing', playing);
    if (playing) {
      this.playBtnEl.classList.add('active');
      this.playBtnEl.innerHTML = `${ICONS.stop}<span>정지</span>`;
    } else {
      this.playBtnEl.classList.remove('active');
      this.playBtnEl.innerHTML = `${ICONS.play}<span>기준음 재생</span>`;
    }
    this.renderStrings();
    this.renderNoteGrid();
  }

  setSettings(settings: { a4Hz: number; accidental: Accidental; presetId: string }): void {
    this.a4Hz = settings.a4Hz;
    this.accidental = settings.accidental;
    this.presetId = settings.presetId;
    this.renderAll();
  }

  private getOctave(): number {
    return Math.floor(this.state.midi / 12) - 1;
  }

  private getPitchClass(): number {
    return ((this.state.midi % 12) + 12) % 12;
  }

  private shiftOctave(delta: number): void {
    const nextOct = Math.min(OCTAVE_MAX, Math.max(OCTAVE_MIN, this.getOctave() + delta));
    const nextMidi = (nextOct + 1) * 12 + this.getPitchClass();
    this.state.midi = nextMidi;
    this.renderAll();
    this.callbacks.onSelectMidi(nextMidi, false);
  }

  private renderAll(): void {
    const note = midiToNoteName(this.state.midi, this.accidental);
    const freq = midiToFrequency(this.state.midi, this.a4Hz);
    this.noteNameEl.textContent = note.name;
    this.noteOctaveEl.textContent = String(note.octave);
    this.freqEl.textContent = `${freq.toFixed(1)} Hz`;
    this.octaveValueEl.textContent = String(this.getOctave());
    this.renderStrings();
    this.renderNoteGrid();
    this.renderWaveforms();
  }

  private renderStrings(): void {
    const preset = getPresetById(this.presetId);
    const effective = preset.strings.length > 0 ? preset : getPresetById('standard');
    this.stringsLabelEl.textContent = `기타 개방현 (${effective.label})`;
    this.stringsGridEl.innerHTML = '';

    for (const s of effective.strings) {
      const note = midiToNoteName(s.midi, this.accidental);
      const isSelected = this.state.midi === s.midi;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tone-string-btn${isSelected ? ' active' : ''}${
        isSelected && this.playing ? ' playing' : ''
      }`;
      btn.innerHTML = `
        <span class="string-num">${s.stringNumber}</span>
        <span class="string-note">${note.name}</span>
      `;
      btn.addEventListener('click', () => {
        if (this.playing && this.state.midi === s.midi) {
          this.callbacks.onTogglePlay();
          return;
        }
        this.state.midi = s.midi;
        this.renderAll();
        this.callbacks.onSelectMidi(s.midi, true);
      });
      this.stringsGridEl.appendChild(btn);
    }
  }

  private renderNoteGrid(): void {
    const names = getNoteNames(this.accidental);
    const activePc = this.getPitchClass();
    this.noteGridEl.innerHTML = '';

    names.forEach((name, pc) => {
      const isSelected = pc === activePc;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `note-pad${isSelected ? ' active' : ''}${
        isSelected && this.playing ? ' playing' : ''
      }`;
      btn.textContent = name;
      btn.addEventListener('click', () => {
        const nextMidi = (this.getOctave() + 1) * 12 + pc;
        this.state.midi = nextMidi;
        this.renderAll();
        this.callbacks.onSelectMidi(nextMidi, false);
      });
      this.noteGridEl.appendChild(btn);
    });
  }

  private renderWaveforms(): void {
    this.waveformSegEl.innerHTML = '';
    const options: { id: ToneWaveform; label: string }[] = [
      { id: 'triangle', label: 'Triangle' },
      { id: 'sine', label: 'Sine' },
    ];
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${this.state.waveform === opt.id ? ' active' : ''}`;
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        if (this.state.waveform === opt.id) return;
        this.state.waveform = opt.id;
        this.renderWaveforms();
        this.callbacks.onWaveformChange(opt.id);
      });
      this.waveformSegEl.appendChild(btn);
    }
  }
}
