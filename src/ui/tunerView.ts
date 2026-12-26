import {
  TUNING_PRESETS,
  centsBetween,
  findClosestString,
  frequencyToNoteInfo,
  getPresetById,
  midiToFrequency,
  midiToNoteName,
  type Accidental,
} from '../audio/music';
import type { PitchResult } from '../audio/pitchDetector';
import type { TunerStatus } from '../audio/tunerEngine';
import { ICONS } from './icons';

export interface TunerViewCallbacks {
  onToggleMic: () => void;
  onPresetChange: (presetId: string) => void;
  onPreviewTone: (frequency: number) => void;
}

export class TunerView {
  readonly el: HTMLElement;
  private readonly callbacks: TunerViewCallbacks;
  private a4Hz: number;
  private accidental: Accidental;
  private presetId: string;
  private haptic: boolean;
  private lockedStringIndex: number | null = null;
  private activeStringIndex: number | null = null;
  private status: TunerStatus = 'idle';
  private wasInTune = false;
  private lastHapticAt = 0;

  private readonly stageEl: HTMLElement;
  private readonly needleGroupEl: SVGGElement;
  private readonly noteNameEl: HTMLElement;
  private readonly noteOctaveEl: HTMLElement;
  private readonly statusBadgeEl: HTMLElement;
  private readonly hzValueEl: HTMLElement;
  private readonly presetBarEl: HTMLElement;
  private readonly stringsPanelEl: HTMLElement;
  private readonly stringsRowEl: HTMLElement;
  private readonly stringsHintTextEl: HTMLElement;
  private readonly previewBtnEl: HTMLButtonElement;
  private readonly errorBannerEl: HTMLElement;
  private readonly micBtnEl: HTMLButtonElement;

  constructor(
    initial: { a4Hz: number; accidental: Accidental; presetId: string; haptic: boolean },
    callbacks: TunerViewCallbacks,
  ) {
    this.a4Hz = initial.a4Hz;
    this.accidental = initial.accidental;
    this.presetId = initial.presetId;
    this.haptic = initial.haptic;
    this.callbacks = callbacks;

    this.el = document.createElement('section');
    this.el.className = 'view tuner-view';
    this.el.innerHTML = `
      <div class="preset-bar" role="tablist" aria-label="튜닝 프리셋"></div>

      <div class="tuner-stage" data-state="idle" data-held="false">
        <div class="tuner-glow"></div>
        <div class="gauge-wrap">
          <svg class="gauge-svg" viewBox="0 0 340 160" aria-hidden="true">
            <path class="gauge-arc-bg" d="M 38 142 A 132 132 0 0 1 302 142" />
            <path class="gauge-arc-sweet" d="M 157.5 18.6 A 132 132 0 0 1 182.5 18.6" />
            <g class="gauge-ticks"></g>
            <g class="gauge-needle-group">
              <line class="gauge-needle" x1="170" y1="146" x2="170" y2="30" />
            </g>
            <circle class="gauge-pivot" cx="170" cy="148" r="7" />
          </svg>
        </div>

        <div class="note-readout">
          <div class="note-display">
            <span class="note-name">—</span>
            <span class="note-octave"></span>
          </div>
          <div class="readout-meta">
            <span class="status-badge tabular">대기 중</span>
            <span class="hz-value tabular">— Hz</span>
          </div>
        </div>
      </div>

      <div class="strings-panel">
        <div class="strings-row"></div>
        <div class="strings-hint">
          <span class="strings-hint-text">줄을 탭하면 고정 · 다시 탭하면 자동</span>
          <button type="button" class="preview-tone-btn" disabled>
            ${ICONS.volume}
            <span>기준음</span>
          </button>
        </div>
      </div>

      <div class="tuner-footer">
        <div class="error-banner hidden" role="alert"></div>
        <button type="button" class="primary-btn mic-btn">
          ${ICONS.mic}
          <span>튜닝 시작</span>
        </button>
      </div>
    `;

    this.stageEl = this.el.querySelector('.tuner-stage')!;
    this.needleGroupEl = this.el.querySelector('.gauge-needle-group')!;
    this.noteNameEl = this.el.querySelector('.note-name')!;
    this.noteOctaveEl = this.el.querySelector('.note-octave')!;
    this.statusBadgeEl = this.el.querySelector('.status-badge')!;
    this.hzValueEl = this.el.querySelector('.hz-value')!;
    this.presetBarEl = this.el.querySelector('.preset-bar')!;
    this.stringsPanelEl = this.el.querySelector('.strings-panel')!;
    this.stringsRowEl = this.el.querySelector('.strings-row')!;
    this.stringsHintTextEl = this.el.querySelector('.strings-hint-text')!;
    this.previewBtnEl = this.el.querySelector('.preview-tone-btn')!;
    this.errorBannerEl = this.el.querySelector('.error-banner')!;
    this.micBtnEl = this.el.querySelector('.mic-btn')!;

    this.renderGaugeTicks();
    this.renderPresets();
    this.renderStrings();

    this.micBtnEl.addEventListener('click', () => this.callbacks.onToggleMic());
    this.previewBtnEl.addEventListener('click', () => this.playActiveStringPreview());
  }

  private renderGaugeTicks(): void {
    const ticksGroup = this.el.querySelector('.gauge-ticks')!;
    const cx = 170;
    const cy = 150;
    const outerR = 132;

    const svgNS = 'http://www.w3.org/2000/svg';
    for (let cent = -50; cent <= 50; cent += 5) {
      const isCenter = cent === 0;
      const isMajor = cent % 25 === 0;
      const angleDeg = (cent / 50) * 62 - 90;
      const rad = (angleDeg * Math.PI) / 180;
      const innerR = outerR - (isCenter ? 20 : isMajor ? 16 : 9);

      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('x1', String(cx + Math.cos(rad) * innerR));
      line.setAttribute('y1', String(cy + Math.sin(rad) * innerR));
      line.setAttribute('x2', String(cx + Math.cos(rad) * (outerR - 6)));
      line.setAttribute('y2', String(cy + Math.sin(rad) * (outerR - 6)));
      line.setAttribute(
        'class',
        isCenter ? 'gauge-tick center' : isMajor ? 'gauge-tick major' : 'gauge-tick',
      );
      ticksGroup.appendChild(line);

      if (cent === -50 || cent === 0 || cent === 50) {
        const label = document.createElementNS(svgNS, 'text');
        const lr = outerR - 30;
        label.setAttribute('x', String(cx + Math.cos(rad) * lr));
        label.setAttribute('y', String(cy + Math.sin(rad) * lr + 4));
        label.setAttribute('class', 'gauge-label tabular');
        label.textContent = cent === 0 ? '0' : cent > 0 ? `+${cent}` : String(cent);
        ticksGroup.appendChild(label);
      }
    }
  }

  private renderPresets(): void {
    this.presetBarEl.innerHTML = '';
    for (const preset of TUNING_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `preset-pill${preset.id === this.presetId ? ' active' : ''}`;
      btn.textContent = preset.label;
      btn.addEventListener('click', () => {
        if (this.presetId === preset.id) return;
        this.presetId = preset.id;
        this.lockedStringIndex = null;
        this.activeStringIndex = null;
        this.renderPresets();
        this.renderStrings();
        this.callbacks.onPresetChange(preset.id);
      });
      this.presetBarEl.appendChild(btn);
    }
  }

  private renderStrings(): void {
    const preset = getPresetById(this.presetId);
    if (preset.strings.length === 0) {
      this.stringsPanelEl.classList.add('hidden');
      this.lockedStringIndex = null;
      this.activeStringIndex = null;
      return;
    }

    this.stringsPanelEl.classList.remove('hidden');
    this.stringsRowEl.innerHTML = '';

    preset.strings.forEach((s, idx) => {
      const note = midiToNoteName(s.midi, this.accidental);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'string-btn';
      btn.dataset.index = String(idx);
      btn.innerHTML = `
        <span class="string-lock">${ICONS.lock}</span>
        <span class="string-num">${s.stringNumber}</span>
        <span class="string-note">${note.name}</span>
      `;
      btn.addEventListener('click', () => {
        if (this.lockedStringIndex === idx) {
          this.lockedStringIndex = null;
        } else {
          this.lockedStringIndex = idx;
          this.activeStringIndex = idx;
        }
        this.updateStringHighlights(false);
        this.updatePreviewButton();
      });
      this.stringsRowEl.appendChild(btn);
    });

    this.updateStringHighlights(false);
    this.updatePreviewButton();
  }

  private updateStringHighlights(inTune: boolean): void {
    const buttons = this.stringsRowEl.querySelectorAll<HTMLButtonElement>('.string-btn');
    const selectedIdx = this.lockedStringIndex ?? this.activeStringIndex;

    buttons.forEach((btn, idx) => {
      const isLocked = this.lockedStringIndex === idx;
      const isActive = selectedIdx === idx;
      btn.classList.toggle('locked', isLocked);
      btn.classList.toggle('active', isActive);
      btn.classList.toggle('in-tune', isActive && inTune);
    });

    if (this.lockedStringIndex !== null) {
      const preset = getPresetById(this.presetId);
      const target = preset.strings[this.lockedStringIndex];
      if (target) {
        const note = midiToNoteName(target.midi, this.accidental);
        this.stringsHintTextEl.textContent = `${target.stringNumber}번줄 (${note.label}) 고정됨`;
        return;
      }
    }
    this.stringsHintTextEl.textContent = '줄을 탭하면 고정 · 다시 탭하면 자동';
  }

  private updatePreviewButton(): void {
    const preset = getPresetById(this.presetId);
    const idx = this.lockedStringIndex ?? this.activeStringIndex;
    if (preset.strings.length === 0 || idx === null || !preset.strings[idx]) {
      this.previewBtnEl.disabled = true;
      return;
    }
    this.previewBtnEl.disabled = false;
  }

  private playActiveStringPreview(): void {
    const preset = getPresetById(this.presetId);
    const idx = this.lockedStringIndex ?? this.activeStringIndex;
    if (idx === null || !preset.strings[idx]) return;
    const freq = midiToFrequency(preset.strings[idx].midi, this.a4Hz);
    this.callbacks.onPreviewTone(freq);
  }

  setSettings(settings: {
    a4Hz: number;
    accidental: Accidental;
    presetId: string;
    haptic: boolean;
  }): void {
    const presetChanged = this.presetId !== settings.presetId;
    const accidentalChanged = this.accidental !== settings.accidental;
    this.a4Hz = settings.a4Hz;
    this.accidental = settings.accidental;
    this.presetId = settings.presetId;
    this.haptic = settings.haptic;

    if (presetChanged) {
      this.lockedStringIndex = null;
      this.activeStringIndex = null;
      this.renderPresets();
    }
    if (presetChanged || accidentalChanged) {
      this.renderStrings();
    }
  }

  setStatus(status: TunerStatus, errorMessage?: string): void {
    this.status = status;
    if (status === 'error' && errorMessage) {
      this.errorBannerEl.textContent = errorMessage;
      this.errorBannerEl.classList.remove('hidden');
    } else {
      this.errorBannerEl.classList.add('hidden');
    }

    if (status === 'listening') {
      this.micBtnEl.classList.add('active');
      this.micBtnEl.innerHTML = `${ICONS.micOff}<span>중지</span>`;
      this.statusBadgeEl.textContent = '듣는 중…';
    } else if (status === 'starting') {
      this.micBtnEl.classList.add('active');
      this.micBtnEl.innerHTML = `${ICONS.mic}<span>연결 중…</span>`;
      this.statusBadgeEl.textContent = '마이크 준비 중';
    } else {
      this.micBtnEl.classList.remove('active');
      this.micBtnEl.innerHTML = `${ICONS.mic}<span>튜닝 시작</span>`;
      this.resetReadout();
    }
  }

  updatePitch(result: PitchResult | null, isHeld: boolean): void {
    if (!result) {
      this.resetReadout();
      return;
    }

    const preset = getPresetById(this.presetId);
    let noteName: string;
    let octave: number;
    let cents: number;

    if (preset.strings.length > 0) {
      if (this.lockedStringIndex !== null && preset.strings[this.lockedStringIndex]) {
        const target = preset.strings[this.lockedStringIndex];
        const targetFreq = midiToFrequency(target.midi, this.a4Hz);
        const note = midiToNoteName(target.midi, this.accidental);
        noteName = note.name;
        octave = note.octave;
        cents = centsBetween(result.frequency, targetFreq);
        this.activeStringIndex = this.lockedStringIndex;
      } else {
        const closest = findClosestString(result.frequency, preset.strings, this.a4Hz);
        const note = midiToNoteName(closest.target.midi, this.accidental);
        noteName = note.name;
        octave = note.octave;
        cents = closest.cents;
        this.activeStringIndex = closest.stringIndex;
      }
    } else {
      const info = frequencyToNoteInfo(result.frequency, this.a4Hz, this.accidental);
      noteName = info.name;
      octave = info.octave;
      cents = info.cents;
      this.activeStringIndex = null;
    }

    const clampedCents = Math.max(-50, Math.min(50, cents));
    const angle = (clampedCents / 50) * 62;
    this.needleGroupEl.style.transform = `rotate(${angle.toFixed(2)}deg)`;

    const absCents = Math.abs(cents);
    const state = absCents <= 3 ? 'in-tune' : absCents <= 12 ? 'near' : 'off';

    this.stageEl.dataset.state = state;
    this.stageEl.dataset.held = String(isHeld);
    this.noteNameEl.textContent = noteName;
    this.noteOctaveEl.textContent = String(octave);
    this.hzValueEl.textContent = `${result.frequency.toFixed(1)} Hz`;

    const roundedCents = Math.round(cents);
    if (state === 'in-tune') {
      this.statusBadgeEl.textContent = '정음';
    } else if (roundedCents < 0) {
      this.statusBadgeEl.textContent = `${roundedCents}¢ · 낮음 ♭`;
    } else {
      this.statusBadgeEl.textContent = `+${roundedCents}¢ · 높음 ♯`;
    }

    if (preset.strings.length > 0) {
      this.updateStringHighlights(state === 'in-tune' && !isHeld);
      this.updatePreviewButton();
    }

    // Subtle haptic feedback when newly hitting in-tune
    const nowInTune = state === 'in-tune' && !isHeld;
    if (nowInTune && !this.wasInTune && this.haptic) {
      const now = performance.now();
      if (now - this.lastHapticAt > 600) {
        navigator.vibrate?.(15);
        this.lastHapticAt = now;
      }
    }
    this.wasInTune = nowInTune;
  }

  private resetReadout(): void {
    this.stageEl.dataset.state = 'idle';
    this.stageEl.dataset.held = 'false';
    this.needleGroupEl.style.transform = 'rotate(0deg)';
    this.noteNameEl.textContent = '—';
    this.noteOctaveEl.textContent = '';
    this.hzValueEl.textContent = '— Hz';
    this.statusBadgeEl.textContent = this.status === 'listening' ? '듣는 중…' : '대기 중';
    this.wasInTune = false;
    if (this.lockedStringIndex === null) {
      this.activeStringIndex = null;
    }
    this.updateStringHighlights(false);
    this.updatePreviewButton();
  }
}
