import type { Accidental } from '../audio/music';
import type { Sensitivity } from '../audio/tunerEngine';
import { ICONS } from './icons';

export interface SheetSettings {
  a4Hz: number;
  accidental: Accidental;
  sensitivity: Sensitivity;
  wakeLock: boolean;
  haptic: boolean;
}

export interface SettingsSheetCallbacks {
  onChange: (next: SheetSettings) => void;
}

export class SettingsSheet {
  readonly el: HTMLElement;
  private state: SheetSettings;
  private readonly wakeLockSupported: boolean;
  private readonly callbacks: SettingsSheetCallbacks;

  private readonly a4ReadoutEl: HTMLElement;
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
      <div class="sheet-panel" role="dialog" aria-modal="true" aria-label="설정">
        <div class="sheet-header">
          <span class="sheet-title">설정</span>
          <button type="button" class="icon-btn close-btn" aria-label="닫기">${ICONS.close}</button>
        </div>
        <div class="sheet-list">
          <div class="sheet-row">
            <div class="sheet-row-info">
              <span class="sheet-row-title">기준음 (A4)</span>
              <span class="sheet-row-desc">기본 440Hz (430–450Hz)</span>
            </div>
            <div class="a4-control">
              <button type="button" class="mini-btn a4-dec">−</button>
              <button type="button" class="a4-readout tabular" title="440Hz로 초기화">${this.state.a4Hz}Hz</button>
              <button type="button" class="mini-btn a4-inc">+</button>
            </div>
          </div>

          <div class="sheet-row">
            <div class="sheet-row-info">
              <span class="sheet-row-title">음명 표기</span>
              <span class="sheet-row-desc">올림표 / 내림표</span>
            </div>
            <div class="segmented acc-seg"></div>
          </div>

          <div class="sheet-row">
            <div class="sheet-row-info">
              <span class="sheet-row-title">마이크 감도</span>
              <span class="sheet-row-desc">시끄러운 환경에서는 낮음 추천</span>
            </div>
            <div class="segmented sens-seg"></div>
          </div>

          <div class="sheet-row">
            <div class="sheet-row-info">
              <span class="sheet-row-title">화면 꺼짐 방지</span>
              <span class="sheet-row-desc">${
                wakeLockSupported ? '튜너·메트로놈 사용 중 화면 유지' : '현재 브라우저에서 미지원'
              }</span>
            </div>
            <button type="button" class="switch wake-switch" role="switch" aria-checked="${this.state.wakeLock}" ${
              wakeLockSupported ? '' : 'disabled'
            }></button>
          </div>

          <div class="sheet-row">
            <div class="sheet-row-info">
              <span class="sheet-row-title">정음 진동 피드백</span>
              <span class="sheet-row-desc">정확히 맞을 때 짧은 진동</span>
            </div>
            <button type="button" class="switch haptic-switch" role="switch" aria-checked="${this.state.haptic}"></button>
          </div>
        </div>
      </div>
    `;

    this.a4ReadoutEl = this.el.querySelector('.a4-readout')!;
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
      { id: 'low', label: '낮음' },
      { id: 'medium', label: '보통' },
      { id: 'high', label: '높음' },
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
