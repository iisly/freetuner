import type { Accidental } from '../audio/music';
import type { Sensitivity } from '../audio/tunerEngine';
import { ICONS } from './icons';

export interface SheetSettings {
  a4Hz: number;
  capo: number;
  accidental: Accidental;
  sensitivity: Sensitivity;
  wakeLock: boolean;
  haptic: boolean;
}

export interface SettingsSheetCallbacks {
  onChange: (next: SheetSettings) => void;
}

function formatCapo(fret: number): string {
  return fret <= 0 ? 'Off' : `Fret ${fret}`;
}

export class SettingsSheet {
  readonly el: HTMLElement;
  private state: SheetSettings;
  private readonly wakeLockSupported: boolean;
  private readonly callbacks: SettingsSheetCallbacks;

  private readonly a4ReadoutEl: HTMLElement;
  private readonly capoReadoutEl: HTMLElement;
  private readonly accSegEl: HTMLElement;
  private readonly sensSegEl: HTMLElement;
  private readonly wakeSwitchEl: HTMLButtonElement;
  private readonly hapticSwitchEl: HTMLButtonElement;

  constructor(
    initial: SheetSettings,
    wakeLockSupported: boolean,
    callbacks: SettingsSheetCallbacks,
  ) {
    this.state = { ...initial };
    this.wakeLockSupported = wakeLockSupported;
    this.callbacks = callbacks;

    this.el = document.createElement('div');
    this.el.className = 'sheet-backdrop';
    this.el.setAttribute('aria-hidden', 'true');
    this.el.innerHTML = `
      <div class="sheet-panel" role="dialog" aria-modal="true" aria-label="Settings">
        <div class="sheet-header">
          <span class="sheet-title">Settings</span>
          <button type="button" class="icon-btn close-btn" aria-label="Close settings">${ICONS.close}</button>
        </div>
        <div class="sheet-list">
          <div class="sheet-row">
            <span class="sheet-row-title">A4 Pitch</span>
            <div class="a4-control">
              <button type="button" class="mini-btn a4-dec" aria-label="Decrease A4">−</button>
              <button type="button" class="a4-readout tabular" title="Reset to 440 Hz">${this.state.a4Hz}Hz</button>
              <button type="button" class="mini-btn a4-inc" aria-label="Increase A4">+</button>
            </div>
          </div>

          <div class="sheet-row">
            <span class="sheet-row-title">Capo</span>
            <div class="a4-control">
              <button type="button" class="mini-btn capo-dec" aria-label="Decrease capo fret">−</button>
              <button type="button" class="a4-readout tabular capo-readout" title="Reset capo">${formatCapo(this.state.capo)}</button>
              <button type="button" class="mini-btn capo-inc" aria-label="Increase capo fret">+</button>
            </div>
          </div>

          <div class="sheet-row">
            <span class="sheet-row-title">Notation</span>
            <div class="segmented acc-seg"></div>
          </div>

          <div class="sheet-row">
            <span class="sheet-row-title">Sensitivity</span>
            <div class="segmented sens-seg"></div>
          </div>

          <div class="sheet-row">
            <div class="sheet-row-info">
              <span class="sheet-row-title">Wake Lock</span>
              ${wakeLockSupported ? '' : '<span class="sheet-row-desc">Unsupported</span>'}
            </div>
            <button type="button" class="switch wake-switch" role="switch" aria-checked="${this.state.wakeLock}" ${
              wakeLockSupported ? '' : 'disabled'
            }></button>
          </div>

          <div class="sheet-row">
            <span class="sheet-row-title">Haptics</span>
            <button type="button" class="switch haptic-switch" role="switch" aria-checked="${this.state.haptic}"></button>
          </div>
        </div>
      </div>
    `;

    this.a4ReadoutEl = this.el.querySelector('.a4-readout')!;
    this.capoReadoutEl = this.el.querySelector('.capo-readout')!;
    this.accSegEl = this.el.querySelector('.acc-seg')!;
    this.sensSegEl = this.el.querySelector('.sens-seg')!;
    this.wakeSwitchEl = this.el.querySelector('.wake-switch')!;
    this.hapticSwitchEl = this.el.querySelector('.haptic-switch')!;

    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.close();
    });
    this.el.querySelector('.close-btn')!.addEventListener('click', () => this.close());

    this.el.querySelector('.a4-dec')!.addEventListener('click', () => {
      this.setA4(this.state.a4Hz - 1);
    });
    this.el.querySelector('.a4-inc')!.addEventListener('click', () => {
      this.setA4(this.state.a4Hz + 1);
    });
    this.a4ReadoutEl.addEventListener('click', () => {
      this.setA4(440);
    });

    this.el.querySelector('.capo-dec')!.addEventListener('click', () => {
      this.setCapo(this.state.capo - 1);
    });
    this.el.querySelector('.capo-inc')!.addEventListener('click', () => {
      this.setCapo(this.state.capo + 1);
    });
    this.capoReadoutEl.addEventListener('click', () => {
      this.setCapo(0);
    });

    this.wakeSwitchEl.addEventListener('click', () => {
      if (!this.wakeLockSupported) return;
      this.state.wakeLock = !this.state.wakeLock;
      this.wakeSwitchEl.setAttribute('aria-checked', String(this.state.wakeLock));
      this.emitChange();
    });

    this.hapticSwitchEl.addEventListener('click', () => {
      this.state.haptic = !this.state.haptic;
      this.hapticSwitchEl.setAttribute('aria-checked', String(this.state.haptic));
      this.emitChange();
    });

    this.renderAccidental();
    this.renderSensitivity();
  }

  open(): void {
    this.el.classList.add('open');
    this.el.setAttribute('aria-hidden', 'false');
  }

  close(): void {
    this.el.classList.remove('open');
    this.el.setAttribute('aria-hidden', 'true');
  }

  private setA4(value: number): void {
    const next = Math.min(450, Math.max(430, Math.round(value)));
    if (next === this.state.a4Hz) return;
    this.state.a4Hz = next;
    this.a4ReadoutEl.textContent = `${next}Hz`;
    this.emitChange();
  }

  private setCapo(value: number): void {
    const next = Math.min(7, Math.max(0, Math.round(value)));
    if (next === this.state.capo) return;
    this.state.capo = next;
    this.capoReadoutEl.textContent = formatCapo(next);
    this.emitChange();
  }

  private renderAccidental(): void {
    this.accSegEl.innerHTML = '';
    const items: { id: Accidental; label: string }[] = [
      { id: 'sharp', label: '♯' },
      { id: 'flat', label: '♭' },
    ];
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${this.state.accidental === item.id ? ' active' : ''}`;
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        if (this.state.accidental === item.id) return;
        this.state.accidental = item.id;
        this.renderAccidental();
        this.emitChange();
      });
      this.accSegEl.appendChild(btn);
    }
  }

  private renderSensitivity(): void {
    this.sensSegEl.innerHTML = '';
    const items: { id: Sensitivity; label: string }[] = [
      { id: 'low', label: 'Low' },
      { id: 'medium', label: 'Med' },
      { id: 'high', label: 'High' },
    ];
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${this.state.sensitivity === item.id ? ' active' : ''}`;
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        if (this.state.sensitivity === item.id) return;
        this.state.sensitivity = item.id;
        this.renderSensitivity();
        this.emitChange();
      });
      this.sensSegEl.appendChild(btn);
    }
  }

  private emitChange(): void {
    this.callbacks.onChange({ ...this.state });
  }
}
