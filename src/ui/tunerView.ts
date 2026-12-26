import {
  TUNING_PRESETS,
  applyCapo,
  centsBetween,
  findClosestString,
  frequencyToNoteInfo,
  getPresetById,
  midiToFrequency,
  midiToNoteName,
  type Accidental,
  type TuningString,
} from '../audio/music';
import type { PitchResult } from '../audio/pitchDetector';
import type { TunerStatus } from '../audio/tunerEngine';
import { ICONS } from './icons';

export interface TunerViewCallbacks {
  onToggleMic: () => void;
  onPresetChange: (presetId: string) => void;
  onPreviewTone: (frequency: number) => void;
}

const TUNED_HOLD_MS = 550;

function ordinalString(n: number): string {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  return `${n}th`;
}

export class TunerView {
  readonly el: HTMLElement;
  private readonly callbacks: TunerViewCallbacks;
  private a4Hz: number;
  private capo: number;
  private accidental: Accidental;
  private presetId: string;
  private haptic: boolean;
  private lockedStringIndex: number | null = null;
  private activeStringIndex: number | null = null;
  private status: TunerStatus = 'idle';
  private wasInTune = false;
  private lastHapticAt = 0;

  // Tuned-string tracking (checkmarks when held in tune for TUNED_HOLD_MS)
  private readonly tunedStrings = new Set<number>();
  private inTuneStringIdx: number | null = null;
  private inTuneSince = 0;

  private readonly stageEl: HTMLElement;
  private readonly needleGroupEl: SVGGElement;
  private readonly noteNameEl: HTMLElement;
  private readonly noteOctaveEl: HTMLElement;
  private readonly cueFlatEl: HTMLElement;
  private readonly cueSharpEl: HTMLElement;
  private readonly statusBadgeEl: HTMLElement;
  private readonly hzValueEl: HTMLElement;
  private readonly signalFillEl: HTMLElement;
  private readonly presetBarEl: HTMLElement;
  private readonly stringsPanelEl: HTMLElement;
  private readonly stringsRowEl: HTMLElement;
  private readonly modeChipEl: HTMLButtonElement;
  private readonly clearChecksBtnEl: HTMLButtonElement;
  private readonly previewBtnEl: HTMLButtonElement;
  private readonly previewLabelEl: HTMLElement;
  private readonly errorBannerEl: HTMLElement;
  private readonly micBtnEl: HTMLButtonElement;

  constructor(
    initial: {
      a4Hz: number;
      capo: number;
      accidental: Accidental;
      presetId: string;
      haptic: boolean;
    },
    callbacks: TunerViewCallbacks,
  ) {
    this.a4Hz = initial.a4Hz;
    this.capo = initial.capo;
    this.accidental = initial.accidental;
    this.presetId = initial.presetId;
    this.haptic = initial.haptic;
    this.callbacks = callbacks;

    this.el = document.createElement('section');
    this.el.className = 'view tuner-view';
    this.el.innerHTML = `
      <div class="preset-bar" role="tablist" aria-label="Tuning presets"></div>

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
          <div class="tune-cues" aria-hidden="true">
            <span class="tune-cue cue-flat">♭</span>
            <div class="note-display">
              <span class="note-name">—</span>
              <span class="note-octave"></span>
            </div>
            <span class="tune-cue cue-sharp">♯</span>
          </div>
          <div class="readout-meta">
            <span class="status-badge tabular">Ready</span>
            <span class="hz-value tabular">— Hz</span>
          </div>
          <div class="signal-meter" aria-hidden="true">
            <div class="signal-meter-fill"></div>
          </div>
        </div>
      </div>

      <div class="strings-panel">
        <div class="strings-row"></div>
        <div class="strings-hint">
          <div class="strings-hint-left">
            <button type="button" class="mode-chip" disabled>Auto</button>
            <button type="button" class="clear-checks-btn hidden" aria-label="Clear tuned marks" title="Clear">
              ${ICONS.reset}
            </button>
          </div>
          <button type="button" class="preview-tone-btn">
            ${ICONS.volume}
            <span class="preview-label">E2</span>
          </button>
        </div>
      </div>

      <div class="tuner-footer">
        <div class="error-banner hidden" role="alert"></div>
        <button type="button" class="primary-btn mic-btn">
          ${ICONS.mic}
          <span>Tune</span>
        </button>
      </div>
    `;

    this.stageEl = this.el.querySelector('.tuner-stage')!;
    this.needleGroupEl = this.el.querySelector('.gauge-needle-group')!;
    this.noteNameEl = this.el.querySelector('.note-name')!;
    this.noteOctaveEl = this.el.querySelector('.note-octave')!;
    this.cueFlatEl = this.el.querySelector('.cue-flat')!;
    this.cueSharpEl = this.el.querySelector('.cue-sharp')!;
    this.statusBadgeEl = this.el.querySelector('.status-badge')!;
    this.hzValueEl = this.el.querySelector('.hz-value')!;
    this.signalFillEl = this.el.querySelector('.signal-meter-fill')!;
    this.presetBarEl = this.el.querySelector('.preset-bar')!;
    this.stringsPanelEl = this.el.querySelector('.strings-panel')!;
    this.stringsRowEl = this.el.querySelector('.strings-row')!;
    this.modeChipEl = this.el.querySelector('.mode-chip')!;
    this.clearChecksBtnEl = this.el.querySelector('.clear-checks-btn')!;
    this.previewBtnEl = this.el.querySelector('.preview-tone-btn')!;
    this.previewLabelEl = this.el.querySelector('.preview-label')!;
    this.errorBannerEl = this.el.querySelector('.error-banner')!;
    this.micBtnEl = this.el.querySelector('.mic-btn')!;

    this.renderGaugeTicks();
    this.renderPresets();
    this.renderStrings();

    this.micBtnEl.addEventListener('click', () => this.callbacks.onToggleMic());
    this.previewBtnEl.addEventListener('click', () => this.playActiveStringPreview());
    this.modeChipEl.addEventListener('click', () => {
      if (this.lockedStringIndex !== null) {
        this.lockedStringIndex = null;
        this.updateStringHighlights(false);
        this.updatePreviewButton();
      }
    });
    this.clearChecksBtnEl.addEventListener('click', () => {
      this.clearTunedStrings();
    });
  }

  private getEffectiveStrings(): TuningString[] {
    const preset = getPresetById(this.presetId);
    if (preset.strings.length === 0) return [];
    return applyCapo(preset.strings, this.capo);
  }

  private clearTunedStrings(): void {
    this.tunedStrings.clear();
    this.inTuneStringIdx = null;
    this.inTuneSince = 0;
    this.updateStringHighlights(false);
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
        this.clearTunedStrings();
        this.renderPresets();
        this.renderStrings();
        this.callbacks.onPresetChange(preset.id);
      });
      this.presetBarEl.appendChild(btn);
    }
  }

  private renderStrings(): void {
    const strings = this.getEffectiveStrings();
    if (strings.length === 0) {
      this.stringsPanelEl.classList.add('hidden');
      this.lockedStringIndex = null;
      this.activeStringIndex = null;
      return;
    }

    this.stringsPanelEl.classList.remove('hidden');
    this.stringsRowEl.innerHTML = '';

    strings.forEach((s, idx) => {
      const note = midiToNoteName(s.midi, this.accidental);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'string-btn';
      btn.dataset.index = String(idx);
      btn.setAttribute('aria-label', `${ordinalString(s.stringNumber)} string ${note.label}`);
      btn.innerHTML = `
        <span class="string-check" aria-hidden="true">${ICONS.check}</span>
        <span class="string-lock" aria-hidden="true">${ICONS.lock}</span>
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
    const strings = this.getEffectiveStrings();
    const buttons = this.stringsRowEl.querySelectorAll<HTMLButtonElement>('.string-btn');
    const selectedIdx = this.lockedStringIndex ?? this.activeStringIndex;

    buttons.forEach((btn, idx) => {
      const isLocked = this.lockedStringIndex === idx;
      const isActive = selectedIdx === idx;
      const isTuned = this.tunedStrings.has(idx);
      btn.classList.toggle('locked', isLocked);
      btn.classList.toggle('active', isActive);
      btn.classList.toggle('in-tune', isActive && inTune);
      btn.classList.toggle('tuned', isTuned);
    });

    this.clearChecksBtnEl.classList.toggle('hidden', this.tunedStrings.size === 0);

    if (this.lockedStringIndex !== null && strings[this.lockedStringIndex]) {
      const target = strings[this.lockedStringIndex];
      const note = midiToNoteName(target.midi, this.accidental);
      this.modeChipEl.textContent = `${note.label} · Auto`;
      this.modeChipEl.classList.add('locked');
      this.modeChipEl.disabled = false;
      return;
    }

    this.modeChipEl.textContent = 'Auto';
    this.modeChipEl.classList.remove('locked');
    this.modeChipEl.disabled = true;
  }

  private getPreviewStringIndex(strings: readonly TuningString[]): number {
    if (this.lockedStringIndex !== null && strings[this.lockedStringIndex]) {
      return this.lockedStringIndex;
    }
    if (this.activeStringIndex !== null && strings[this.activeStringIndex]) {
      return this.activeStringIndex;
    }
    return 0; // default to 6th (lowest) string so reference playback works anytime
  }

  private updatePreviewButton(): void {
    const strings = this.getEffectiveStrings();
    if (strings.length === 0) {
      this.previewBtnEl.disabled = true;
      return;
    }
    const idx = this.getPreviewStringIndex(strings);
    const note = midiToNoteName(strings[idx].midi, this.accidental);
    this.previewLabelEl.textContent = note.label;
    this.previewBtnEl.disabled = false;
  }

  private playActiveStringPreview(): void {
    const strings = this.getEffectiveStrings();
    if (strings.length === 0) return;
    const idx = this.getPreviewStringIndex(strings);
    const freq = midiToFrequency(strings[idx].midi, this.a4Hz);
    this.callbacks.onPreviewTone(freq);
  }

  setSettings(settings: {
    a4Hz: number;
    capo: number;
    accidental: Accidental;
    presetId: string;
    haptic: boolean;
  }): void {
    const presetChanged = this.presetId !== settings.presetId;
    const capoChanged = this.capo !== settings.capo;
    const accidentalChanged = this.accidental !== settings.accidental;
    this.a4Hz = settings.a4Hz;
    this.capo = settings.capo;
    this.accidental = settings.accidental;
    this.presetId = settings.presetId;
    this.haptic = settings.haptic;

    if (presetChanged) {
      this.lockedStringIndex = null;
      this.activeStringIndex = null;
      this.renderPresets();
    }
    if (presetChanged || capoChanged) {
      this.clearTunedStrings();
    }
    if (presetChanged || capoChanged || accidentalChanged) {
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
      this.micBtnEl.innerHTML = `${ICONS.micOff}<span>Stop</span>`;
      this.statusBadgeEl.textContent = 'Listening';
    } else if (status === 'starting') {
      this.micBtnEl.classList.add('active');
      this.micBtnEl.innerHTML = `${ICONS.mic}<span>…</span>`;
      this.statusBadgeEl.textContent = 'Starting…';
    } else {
      this.micBtnEl.classList.remove('active');
      this.micBtnEl.innerHTML = `${ICONS.mic}<span>Tune</span>`;
      this.updateSignalLevel(0);
      this.resetReadout();
    }
  }

  updateSignalLevel(rms: number): void {
    // Sqrt scaling makes quiet acoustic guitar plucks visibly responsive
    const normalized = Math.min(1, Math.sqrt(Math.max(0, rms) / 0.14));
    this.signalFillEl.style.transform = `scaleX(${normalized.toFixed(3)})`;
    this.signalFillEl.style.opacity = normalized > 0.05 ? '1' : '0.25';
  }

  updatePitch(result: PitchResult | null, isHeld: boolean): void {
    if (!result) {
      this.resetReadout();
      return;
    }

    const strings = this.getEffectiveStrings();
    let noteName: string;
    let octave: number;
    let cents: number;

    if (strings.length > 0) {
      if (this.lockedStringIndex !== null && strings[this.lockedStringIndex]) {
        const target = strings[this.lockedStringIndex];
        const targetFreq = midiToFrequency(target.midi, this.a4Hz);
        const note = midiToNoteName(target.midi, this.accidental);
        noteName = note.name;
        octave = note.octave;
        cents = centsBetween(result.frequency, targetFreq);
        this.activeStringIndex = this.lockedStringIndex;
      } else {
        const closest = findClosestString(result.frequency, strings, this.a4Hz);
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

    const isFlat = cents < -3 && !isHeld;
    const isSharp = cents > 3 && !isHeld;
    this.cueFlatEl.classList.toggle('active', isFlat);
    this.cueSharpEl.classList.toggle('active', isSharp);

    const roundedCents = Math.round(cents);
    if (state === 'in-tune') {
      this.statusBadgeEl.textContent = 'In Tune';
    } else if (roundedCents < 0) {
      this.statusBadgeEl.textContent = `${roundedCents}¢ ↑`;
    } else {
      this.statusBadgeEl.textContent = `+${roundedCents}¢ ↓`;
    }

    // Track sustained in-tune state for string checkmark
    const now = performance.now();
    const nowInTune = state === 'in-tune' && !isHeld;
    if (strings.length > 0 && nowInTune && this.activeStringIndex !== null) {
      if (this.inTuneStringIdx !== this.activeStringIndex) {
        this.inTuneStringIdx = this.activeStringIndex;
        this.inTuneSince = now;
      } else if (
        !this.tunedStrings.has(this.activeStringIndex) &&
        now - this.inTuneSince >= TUNED_HOLD_MS
      ) {
        this.tunedStrings.add(this.activeStringIndex);
      }
    } else {
      this.inTuneStringIdx = null;
      this.inTuneSince = 0;
    }

    if (strings.length > 0) {
      this.updateStringHighlights(nowInTune);
      this.updatePreviewButton();
    }

    // Subtle haptic feedback when newly hitting in-tune
    if (nowInTune && !this.wasInTune && this.haptic) {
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
    this.cueFlatEl.classList.remove('active');
    this.cueSharpEl.classList.remove('active');
    this.statusBadgeEl.textContent = this.status === 'listening' ? 'Listening' : 'Ready';
    this.wasInTune = false;
    this.inTuneStringIdx = null;
    this.inTuneSince = 0;
    if (this.lockedStringIndex === null) {
      this.activeStringIndex = null;
    }
    this.updateStringHighlights(false);
    this.updatePreviewButton();
  }
}
