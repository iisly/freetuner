import {
  BPM_MAX,
  BPM_MIN,
  TIME_SIGNATURES,
  TapTempoTracker,
  type BeatState,
  type MetronomeSound,
  type Subdivision,
} from '../audio/metronomeEngine';
import { getTempoMarking } from '../audio/music';
import { ICONS } from './icons';

export interface MetronomeState {
  bpm: number;
  timeSignature: string;
  beatStates: BeatState[];
  subdivision: Subdivision;
  sound: MetronomeSound;
}

export interface MetronomeViewCallbacks {
  onTogglePlay: () => void;
  onChange: (state: MetronomeState) => void;
}

const SUB_LABELS: Record<Subdivision, string> = {
  1: '♩',
  2: '♪',
  3: '3',
  4: '♬',
};

const SOUND_LABELS: { id: MetronomeSound; label: string }[] = [
  { id: 'click', label: 'Click' },
  { id: 'wood', label: 'Wood' },
  { id: 'soft', label: 'Soft' },
];

export class MetronomeView {
  readonly el: HTMLElement;
  private state: MetronomeState;
  private readonly callbacks: MetronomeViewCallbacks;
  private readonly tapTracker = new TapTempoTracker();
  private running = false;

  private readonly beatRowEl: HTMLElement;
  private readonly bpmValueEl: HTMLElement;
  private readonly bpmMarkingEl: HTMLElement;
  private readonly sliderEl: HTMLInputElement;
  private readonly tsSegEl: HTMLElement;
  private readonly subSegEl: HTMLElement;
  private readonly soundSegEl: HTMLElement;
  private readonly playBtnEl: HTMLButtonElement;
  private pulseTimers: number[] = [];

  constructor(initial: MetronomeState, callbacks: MetronomeViewCallbacks) {
    this.state = { ...initial, beatStates: [...initial.beatStates] };
    this.callbacks = callbacks;

    this.el = document.createElement('section');
    this.el.className = 'view metronome-view';
    this.el.innerHTML = `
      <div>
        <div class="beat-row" aria-label="박자 표시"></div>
        <div class="beat-hint">박자 점을 탭해 강박 · 약박 · 묵음 전환</div>
      </div>

      <div class="bpm-center">
        <div class="bpm-display">
          <div class="bpm-value tabular">${this.state.bpm}</div>
          <div class="bpm-marking">${getTempoMarking(this.state.bpm)} · BPM</div>
        </div>
        <div class="bpm-steppers">
          <button type="button" class="step-btn tabular" data-delta="-5">-5</button>
          <button type="button" class="step-btn tabular" data-delta="-1">-1</button>
          <button type="button" class="step-btn tabular" data-delta="1">+1</button>
          <button type="button" class="step-btn tabular" data-delta="5">+5</button>
        </div>
        <div class="range-wrap">
          <input
            type="range"
            class="slider bpm-slider"
            min="${BPM_MIN}"
            max="${BPM_MAX}"
            value="${this.state.bpm}"
            aria-label="BPM 조절"
          />
        </div>
      </div>

      <div class="controls-card">
        <div class="control-group">
          <span class="control-label">박자</span>
          <div class="segmented ts-seg"></div>
        </div>
        <div class="control-group">
          <span class="control-label">세분화</span>
          <div class="segmented sub-seg"></div>
        </div>
        <div class="control-group">
          <span class="control-label">소리</span>
          <div class="segmented sound-seg"></div>
        </div>
      </div>

      <div class="metro-actions">
        <button type="button" class="secondary-btn tap-btn">Tap</button>
        <button type="button" class="primary-btn play-btn">
          ${ICONS.play}
          <span>시작</span>
        </button>
      </div>
    `;

    this.beatRowEl = this.el.querySelector('.beat-row')!;
    this.bpmValueEl = this.el.querySelector('.bpm-value')!;
    this.bpmMarkingEl = this.el.querySelector('.bpm-marking')!;
    this.sliderEl = this.el.querySelector('.bpm-slider')!;
    this.tsSegEl = this.el.querySelector('.ts-seg')!;
    this.subSegEl = this.el.querySelector('.sub-seg')!;
    this.soundSegEl = this.el.querySelector('.sound-seg')!;
    this.playBtnEl = this.el.querySelector('.play-btn')!;

    this.el.querySelectorAll<HTMLButtonElement>('.step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.delta ?? 0);
        this.setBpm(this.state.bpm + delta);
      });
    });

    this.sliderEl.addEventListener('input', () => {
      this.setBpm(Number(this.sliderEl.value));
    });

    this.el.querySelector('.tap-btn')!.addEventListener('click', () => {
      this.triggerTap();
    });

    this.playBtnEl.addEventListener('click', () => {
      this.callbacks.onTogglePlay();
    });

    this.renderBeatPads();
    this.renderTimeSignatures();
    this.renderSubdivisions();
    this.renderSounds();
  }

  triggerTap(): void {
    const bpm = this.tapTracker.tap();
    if (bpm !== null) {
      this.setBpm(bpm);
    }
  }

  nudgeBpm(delta: number): void {
    this.setBpm(this.state.bpm + delta);
  }

  setBpm(bpm: number): void {
    const clamped = Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(bpm)));
    this.state.bpm = clamped;
    this.bpmValueEl.textContent = String(clamped);
    this.bpmMarkingEl.textContent = `${getTempoMarking(clamped)} · BPM`;
    this.sliderEl.value = String(clamped);
    this.emitChange();
  }

  setRunning(running: boolean): void {
    this.running = running;
    if (running) {
      this.playBtnEl.classList.add('active');
      this.playBtnEl.innerHTML = `${ICONS.stop}<span>정지</span>`;
    } else {
      this.playBtnEl.classList.remove('active');
      this.playBtnEl.innerHTML = `${ICONS.play}<span>시작</span>`;
      this.clearPulses();
    }
  }

  pulseBeat(beatIndex: number, subIndex: number, beatState: BeatState): void {
    if (!this.running || subIndex !== 0 || beatState === 'mute') return;
    const pad = this.beatRowEl.children[beatIndex] as HTMLElement | undefined;
    if (!pad) return;
    pad.classList.add('pulse');
    const prev = this.pulseTimers[beatIndex];
    if (prev) clearTimeout(prev);
    this.pulseTimers[beatIndex] = window.setTimeout(() => {
      pad.classList.remove('pulse');
    }, 110);
  }

  private clearPulses(): void {
    this.pulseTimers.forEach((id) => clearTimeout(id));
    this.pulseTimers = [];
    this.beatRowEl.querySelectorAll('.beat-pad').forEach((el) => {
      el.classList.remove('pulse');
    });
  }

  private renderBeatPads(): void {
    this.clearPulses();
    this.beatRowEl.innerHTML = '';
    this.state.beatStates.forEach((bs, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'beat-pad';
      btn.dataset.beatState = bs;
      btn.setAttribute('aria-label', `${idx + 1}박: ${bs}`);
      btn.innerHTML = `<span class="beat-pad-dot"></span>`;
      btn.addEventListener('click', () => {
        const next: BeatState =
          this.state.beatStates[idx] === 'accent'
            ? 'normal'
            : this.state.beatStates[idx] === 'normal'
              ? 'mute'
              : 'accent';
        this.state.beatStates[idx] = next;
        btn.dataset.beatState = next;
        btn.setAttribute('aria-label', `${idx + 1}박: ${next}`);
        this.emitChange();
      });
      this.beatRowEl.appendChild(btn);
    });
  }

  private renderTimeSignatures(): void {
    this.tsSegEl.innerHTML = '';
    for (const ts of TIME_SIGNATURES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn tabular${this.state.timeSignature === ts.id ? ' active' : ''}`;
      btn.textContent = ts.label;
      btn.addEventListener('click', () => {
        if (this.state.timeSignature === ts.id) return;
        this.state.timeSignature = ts.id;
        this.state.beatStates = [...ts.defaultPattern];
        this.renderTimeSignatures();
        this.renderBeatPads();
        this.emitChange();
      });
      this.tsSegEl.appendChild(btn);
    }
  }

  private renderSubdivisions(): void {
    this.subSegEl.innerHTML = '';
    ([1, 2, 3, 4] as const).forEach((sub) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${this.state.subdivision === sub ? ' active' : ''}`;
      btn.textContent = SUB_LABELS[sub];
      btn.setAttribute('aria-label', `${sub}분할`);
      btn.addEventListener('click', () => {
        if (this.state.subdivision === sub) return;
        this.state.subdivision = sub;
        this.renderSubdivisions();
        this.emitChange();
      });
      this.subSegEl.appendChild(btn);
    });
  }

  private renderSounds(): void {
    this.soundSegEl.innerHTML = '';
    for (const item of SOUND_LABELS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `seg-btn${this.state.sound === item.id ? ' active' : ''}`;
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        if (this.state.sound === item.id) return;
        this.state.sound = item.id;
        this.renderSounds();
        this.emitChange();
      });
      this.soundSegEl.appendChild(btn);
    }
  }

  private emitChange(): void {
    this.callbacks.onChange({
      ...this.state,
      beatStates: [...this.state.beatStates],
    });
  }
}
