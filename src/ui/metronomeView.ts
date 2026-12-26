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
  volume: number;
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

const SUB_NAMES: Record<Subdivision, string> = {
  1: 'Quarter notes',
  2: 'Eighth notes',
  3: 'Triplets',
  4: 'Sixteenth notes',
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
  private readonly bpmValueBtnEl: HTMLButtonElement;
  private readonly bpmInputEl: HTMLInputElement;
  private readonly bpmMarkingEl: HTMLElement;
  private readonly sliderEl: HTMLInputElement;
  private readonly tsSegEl: HTMLElement;
  private readonly subSegEl: HTMLElement;
  private readonly soundSegEl: HTMLElement;
  private readonly volumeSliderEl: HTMLInputElement;
  private readonly tapBtnEl: HTMLButtonElement;
  private readonly playBtnEl: HTMLButtonElement;
  private pulseTimers: number[] = [];
  private tapFlashTimer: number | null = null;

  constructor(initial: MetronomeState, callbacks: MetronomeViewCallbacks) {
    this.state = { ...initial, beatStates: [...initial.beatStates] };
    this.callbacks = callbacks;

    this.el = document.createElement('section');
    this.el.className = 'view metronome-view';
    this.el.innerHTML = `
      <div class="beat-row" aria-label="Beat indicators"></div>

      <div class="bpm-center">
        <div class="bpm-display">
          <button type="button" class="bpm-value tabular" title="Tap to edit BPM">${this.state.bpm}</button>
          <input
            type="number"
            inputmode="numeric"
            class="bpm-input tabular hidden"
            min="${BPM_MIN}"
            max="${BPM_MAX}"
            value="${this.state.bpm}"
            aria-label="Enter BPM"
          />
          <div class="bpm-marking">${getTempoMarking(this.state.bpm)}</div>
        </div>
        <div class="bpm-steppers">
          <button type="button" class="step-btn step-mult" data-mult="0.5" title="Half speed">½×</button>
          <button type="button" class="step-btn tabular" data-delta="-5">-5</button>
          <button type="button" class="step-btn tabular" data-delta="-1">-1</button>
          <button type="button" class="step-btn tabular" data-delta="1">+1</button>
          <button type="button" class="step-btn tabular" data-delta="5">+5</button>
          <button type="button" class="step-btn step-mult" data-mult="2" title="Double speed">2×</button>
        </div>
        <div class="range-wrap">
          <input
            type="range"
            class="slider bpm-slider"
            min="${BPM_MIN}"
            max="${BPM_MAX}"
            value="${this.state.bpm}"
            aria-label="BPM slider"
          />
        </div>
      </div>

      <div class="controls-card">
        <div class="control-group">
          <span class="control-label">Time</span>
          <div class="segmented ts-seg"></div>
        </div>
        <div class="control-group">
          <span class="control-label">Sub</span>
          <div class="segmented sub-seg"></div>
        </div>
        <div class="control-group">
          <span class="control-label">Sound</span>
          <div class="segmented sound-seg"></div>
        </div>
        <div class="volume-row">
          ${ICONS.volume}
          <input
            type="range"
            class="slider metro-vol-slider"
            min="0"
            max="100"
            value="${Math.round(this.state.volume * 100)}"
            aria-label="Metronome volume"
          />
        </div>
      </div>

      <div class="metro-actions">
        <button type="button" class="secondary-btn tap-btn">Tap</button>
        <button type="button" class="primary-btn play-btn">
          ${ICONS.play}
          <span>Start</span>
        </button>
      </div>
    `;

    this.beatRowEl = this.el.querySelector('.beat-row')!;
    this.bpmValueBtnEl = this.el.querySelector('.bpm-value')!;
    this.bpmInputEl = this.el.querySelector('.bpm-input')!;
    this.bpmMarkingEl = this.el.querySelector('.bpm-marking')!;
    this.sliderEl = this.el.querySelector('.bpm-slider')!;
    this.tsSegEl = this.el.querySelector('.ts-seg')!;
    this.subSegEl = this.el.querySelector('.sub-seg')!;
    this.soundSegEl = this.el.querySelector('.sound-seg')!;
    this.volumeSliderEl = this.el.querySelector('.metro-vol-slider')!;
    this.tapBtnEl = this.el.querySelector('.tap-btn')!;
    this.playBtnEl = this.el.querySelector('.play-btn')!;

    this.bpmValueBtnEl.addEventListener('click', () => this.openBpmEdit());
    this.bpmInputEl.addEventListener('blur', () => this.commitBpmEdit());
    this.bpmInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.commitBpmEdit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.cancelBpmEdit();
      }
    });

    this.el.querySelectorAll<HTMLButtonElement>('.step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.mult) {
          this.setBpm(this.state.bpm * Number(btn.dataset.mult));
        } else {
          this.setBpm(this.state.bpm + Number(btn.dataset.delta ?? 0));
        }
      });
    });

    this.sliderEl.addEventListener('input', () => {
      this.setBpm(Number(this.sliderEl.value));
    });

    this.volumeSliderEl.addEventListener('input', () => {
      this.state.volume = Number(this.volumeSliderEl.value) / 100;
      this.emitChange();
    });

    this.tapBtnEl.addEventListener('click', () => {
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

  private openBpmEdit(): void {
    this.bpmInputEl.value = String(this.state.bpm);
    this.bpmValueBtnEl.classList.add('hidden');
    this.bpmInputEl.classList.remove('hidden');
    this.bpmInputEl.focus();
    this.bpmInputEl.select();
  }

  private commitBpmEdit(): void {
    if (this.bpmInputEl.classList.contains('hidden')) return;
    const parsed = Number(this.bpmInputEl.value);
    this.bpmInputEl.classList.add('hidden');
    this.bpmValueBtnEl.classList.remove('hidden');
    if (Number.isFinite(parsed) && parsed > 0) {
      this.setBpm(parsed);
    }
  }

  private cancelBpmEdit(): void {
    this.bpmInputEl.classList.add('hidden');
    this.bpmValueBtnEl.classList.remove('hidden');
  }

  triggerTap(): void {
    this.tapBtnEl.classList.add('flash');
    if (this.tapFlashTimer !== null) clearTimeout(this.tapFlashTimer);
    this.tapFlashTimer = window.setTimeout(() => {
      this.tapBtnEl.classList.remove('flash');
      this.tapFlashTimer = null;
    }, 120);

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
    this.bpmValueBtnEl.textContent = String(clamped);
    this.bpmInputEl.value = String(clamped);
    this.bpmMarkingEl.textContent = getTempoMarking(clamped);
    this.sliderEl.value = String(clamped);
    this.emitChange();
  }

  setRunning(running: boolean): void {
    this.running = running;
    if (running) {
      this.playBtnEl.classList.add('active');
      this.playBtnEl.innerHTML = `${ICONS.stop}<span>Stop</span>`;
    } else {
      this.playBtnEl.classList.remove('active');
      this.playBtnEl.innerHTML = `${ICONS.play}<span>Start</span>`;
      this.clearPulses();
    }
  }

  pulseBeat(beatIndex: number, subIndex: number, beatState: BeatState): void {
    if (!this.running || beatState === 'mute') return;
    const pad = this.beatRowEl.children[beatIndex] as HTMLElement | undefined;
    if (!pad) return;

    const cls = subIndex === 0 ? 'pulse' : 'sub-pulse';
    pad.classList.remove('pulse', 'sub-pulse');
    pad.classList.add(cls);
    const prev = this.pulseTimers[beatIndex];
    if (prev) clearTimeout(prev);
    this.pulseTimers[beatIndex] = window.setTimeout(() => {
      pad.classList.remove('pulse', 'sub-pulse');
    }, subIndex === 0 ? 110 : 65);
  }

  private clearPulses(): void {
    this.pulseTimers.forEach((id) => clearTimeout(id));
    this.pulseTimers = [];
    this.beatRowEl.querySelectorAll('.beat-pad').forEach((el) => {
      el.classList.remove('pulse', 'sub-pulse');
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
      btn.setAttribute('aria-label', `Beat ${idx + 1}: ${bs}`);
      btn.innerHTML = `<span class="beat-num tabular">${idx + 1}</span>`;
      btn.addEventListener('click', () => {
        const next: BeatState =
          this.state.beatStates[idx] === 'accent'
            ? 'normal'
            : this.state.beatStates[idx] === 'normal'
              ? 'mute'
              : 'accent';
        this.state.beatStates[idx] = next;
        btn.dataset.beatState = next;
        btn.setAttribute('aria-label', `Beat ${idx + 1}: ${next}`);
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
      btn.setAttribute('aria-label', SUB_NAMES[sub]);
      btn.title = SUB_NAMES[sub];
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
