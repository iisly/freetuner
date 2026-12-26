import './styles/main.css';
import { registerSW } from 'virtual:pwa-register';
import {
  ensureAudioContext,
  scheduleSuspendIfIdle,
  suspendAudioContextNow,
} from './audio/audioContext';
import { midiToFrequency } from './audio/music';
import { MetronomeEngine } from './audio/metronomeEngine';
import { ToneEngine } from './audio/toneEngine';
import { TunerEngine } from './audio/tunerEngine';
import { loadSettings, saveSettings } from './utils/storage';
import { WakeLockManager } from './utils/wakeLock';
import { ICONS } from './ui/icons';
import { MetronomeView } from './ui/metronomeView';
import { SettingsSheet } from './ui/settingsSheet';
import { ToneView } from './ui/toneView';
import { TunerView } from './ui/tunerView';

type TabId = 'tuner' | 'metronome' | 'tone';

// Register service worker for offline PWA support
registerSW({ immediate: true });

const settings = loadSettings();
const wakeLock = new WakeLockManager();

let activeTab: TabId = 'tuner';

const root = document.querySelector<HTMLElement>('#app')!;
root.innerHTML = `
  <div class="app-shell">
    <header class="app-header">
      <div class="brand">
        <span class="brand-dot" aria-hidden="true"></span>
        <span>freetuner</span>
      </div>
      <div class="header-actions">
        <button type="button" class="chip-btn capo-chip${settings.capo > 0 ? '' : ' hidden'}" aria-label="Capo setting">
          Capo ${settings.capo}
        </button>
        <button type="button" class="icon-btn settings-btn" aria-label="Open settings">
          ${ICONS.settings}
        </button>
      </div>
    </header>
    <main class="app-main"></main>
    <nav class="app-nav" role="tablist" aria-label="Navigation">
      <button type="button" class="nav-tab active" data-tab="tuner" role="tab" aria-selected="true">
        <span class="nav-indicator"></span>
        ${ICONS.tuner}
        <span>Tuner</span>
      </button>
      <button type="button" class="nav-tab" data-tab="metronome" role="tab" aria-selected="false">
        <span class="nav-indicator"></span>
        ${ICONS.metronome}
        <span>Metronome</span>
      </button>
      <button type="button" class="nav-tab" data-tab="tone" role="tab" aria-selected="false">
        <span class="nav-indicator"></span>
        ${ICONS.tone}
        <span>Tone</span>
      </button>
    </nav>
  </div>
`;

const mainEl = root.querySelector<HTMLElement>('.app-main')!;
const capoChipEl = root.querySelector<HTMLButtonElement>('.capo-chip')!;
const settingsBtnEl = root.querySelector<HTMLButtonElement>('.settings-btn')!;
const navTabs = root.querySelectorAll<HTMLButtonElement>('.nav-tab');

function isAnyAudioActive(): boolean {
  return tunerEngine.isRunning() || metronomeEngine.isRunning() || toneEngine.isActive();
}

function syncAudioResources(): void {
  const anyActive =
    tunerEngine.isRunning() || metronomeEngine.isRunning() || toneEngine.isPlaying();
  void wakeLock.setDesired(settings.wakeLock && anyActive);
  if (!isAnyAudioActive()) {
    scheduleSuspendIfIdle(isAnyAudioActive, 2000);
  }
}

function updateNavDots(): void {
  navTabs.forEach((tab) => {
    const id = tab.dataset.tab as TabId;
    const isPlaying =
      (id === 'tuner' && tunerEngine.isRunning()) ||
      (id === 'metronome' && metronomeEngine.isRunning()) ||
      (id === 'tone' && toneEngine.isPlaying());
    tab.classList.toggle('playing', isPlaying && id !== activeTab);
  });
}

function updateHeaderChips(): void {
  if (settings.capo > 0) {
    capoChipEl.textContent = `Capo ${settings.capo}`;
    capoChipEl.classList.remove('hidden');
  } else {
    capoChipEl.classList.add('hidden');
  }
}

// Engines
const tunerEngine = new TunerEngine({
  onPitch: (result, isHeld) => tunerView.updatePitch(result, isHeld),
  onSignalLevel: (rms) => tunerView.updateSignalLevel(rms),
  onStateChange: (status, err) => {
    tunerView.setStatus(status, err);
    updateNavDots();
    syncAudioResources();
  },
});

const metronomeEngine = new MetronomeEngine(
  {
    bpm: settings.metronome.bpm,
    beatStates: settings.metronome.beatStates,
    subdivision: settings.metronome.subdivision,
    sound: settings.metronome.sound,
    volume: settings.metronome.volume,
  },
  {
    onBeat: (beatIdx, subIdx, state) => metronomeView.pulseBeat(beatIdx, subIdx, state),
    onRunningChange: (running) => {
      metronomeView.setRunning(running);
      updateNavDots();
      syncAudioResources();
    },
  },
);

const toneEngine = new ToneEngine(
  (playing) => {
    toneView.setPlaying(playing);
    updateNavDots();
    syncAudioResources();
  },
  () => {
    if (!isAnyAudioActive()) {
      scheduleSuspendIfIdle(isAnyAudioActive, 2000);
    }
  },
);

// Views
const tunerView = new TunerView(
  {
    capo: settings.capo,
    accidental: settings.accidental,
    presetId: settings.presetId,
    haptic: settings.haptic,
  },
  {
    onToggleMic: () => {
      if (tunerEngine.isRunning()) {
        tunerEngine.stop();
      } else {
        toneEngine.stop();
        void tunerEngine.start();
      }
    },
    onPresetChange: (presetId) => {
      settings.presetId = presetId;
      saveSettings(settings);
      toneView.setSettings({
        capo: settings.capo,
        accidental: settings.accidental,
        presetId: settings.presetId,
      });
    },
    onPreviewTone: (freq) => {
      void toneEngine.playPreview(freq);
    },
  },
);

const metronomeView = new MetronomeView(settings.metronome, {
  onTogglePlay: () => {
    if (metronomeEngine.isRunning()) {
      metronomeEngine.stop();
    } else {
      void metronomeEngine.start();
    }
  },
  onChange: (next) => {
    settings.metronome = next;
    saveSettings(settings);
    metronomeEngine.updateConfig({
      bpm: next.bpm,
      beatStates: next.beatStates,
      subdivision: next.subdivision,
      sound: next.sound,
      volume: next.volume,
    });
  },
});

const toneView = new ToneView(
  {
    state: settings.tone,
    capo: settings.capo,
    accidental: settings.accidental,
    presetId: settings.presetId,
  },
  {
    onTogglePlay: () => {
      if (toneEngine.isPlaying()) {
        toneEngine.stop();
      } else {
        tunerEngine.stop();
        const freq = midiToFrequency(settings.tone.midi);
        void toneEngine.start(
          freq,
          settings.tone.waveform,
          settings.tone.volume,
          settings.tone.mode,
        );
      }
    },
    onSelectMidi: (midi, startIfStopped) => {
      settings.tone.midi = midi;
      saveSettings(settings);
      const freq = midiToFrequency(midi);
      if (toneEngine.isPlaying()) {
        toneEngine.setFrequency(freq);
      } else if (startIfStopped) {
        tunerEngine.stop();
        void toneEngine.start(
          freq,
          settings.tone.waveform,
          settings.tone.volume,
          settings.tone.mode,
        );
      }
    },
    onWaveformChange: (waveform) => {
      settings.tone.waveform = waveform;
      saveSettings(settings);
      toneEngine.setWaveform(waveform);
    },
    onModeChange: (mode) => {
      settings.tone.mode = mode;
      saveSettings(settings);
      toneEngine.setMode(mode);
    },
    onVolumeChange: (volume) => {
      settings.tone.volume = volume;
      saveSettings(settings);
      toneEngine.setVolume(volume);
    },
  },
);

const settingsSheet = new SettingsSheet(
  {
    capo: settings.capo,
    accidental: settings.accidental,
    wakeLock: settings.wakeLock,
    haptic: settings.haptic,
  },
  wakeLock.isSupported(),
  {
    onChange: (next) => {
      settings.capo = next.capo;
      settings.accidental = next.accidental;
      settings.wakeLock = next.wakeLock;
      settings.haptic = next.haptic;
      saveSettings(settings);

      updateHeaderChips();
      tunerView.setSettings({
        capo: settings.capo,
        accidental: settings.accidental,
        presetId: settings.presetId,
        haptic: settings.haptic,
      });
      toneView.setSettings({
        capo: settings.capo,
        accidental: settings.accidental,
        presetId: settings.presetId,
      });
      syncAudioResources();
    },
  },
);

tunerView.el.classList.add('active');
mainEl.append(tunerView.el, metronomeView.el, toneView.el);
root.appendChild(settingsSheet.el);

function switchTab(nextTab: TabId): void {
  if (nextTab === activeTab) return;
  if (activeTab === 'tuner' && tunerEngine.isRunning()) {
    tunerEngine.stop();
  }
  activeTab = nextTab;

  tunerView.el.classList.toggle('active', nextTab === 'tuner');
  metronomeView.el.classList.toggle('active', nextTab === 'metronome');
  toneView.el.classList.toggle('active', nextTab === 'tone');

  navTabs.forEach((tab) => {
    const isActive = tab.dataset.tab === nextTab;
    tab.classList.toggle('active', isActive);
    tab.setAttribute('aria-selected', String(isActive));
  });

  updateNavDots();
}

navTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    switchTab(tab.dataset.tab as TabId);
  });
});

capoChipEl.addEventListener('click', () => settingsSheet.open());
settingsBtnEl.addEventListener('click', () => settingsSheet.open());

// Hardware lifecycle: release mic in background, keep metronome running, clean up on close
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (tunerEngine.isRunning()) {
      tunerEngine.stop();
    }
    toneEngine.stopPreview();
    if (!metronomeEngine.isRunning() && !toneEngine.isPlaying()) {
      suspendAudioContextNow();
    }
  } else if (document.visibilityState === 'visible') {
    if (metronomeEngine.isRunning() || toneEngine.isPlaying()) {
      void ensureAudioContext().catch(() => {
        // ignore resume errors until next user gesture
      });
    }
  }
});

window.addEventListener('pagehide', () => {
  tunerEngine.stop();
  metronomeEngine.stop();
  toneEngine.stop();
  toneEngine.stopPreview();
  void wakeLock.setDesired(false);
  suspendAudioContextNow();
});

// Keyboard shortcuts for desktop convenience
document.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (settingsSheet.el.classList.contains('open')) {
    if (e.key === 'Escape') settingsSheet.close();
    return;
  }

  if (e.code === 'Space') {
    e.preventDefault();
    if (activeTab === 'tuner') {
      if (tunerEngine.isRunning()) tunerEngine.stop();
      else {
        toneEngine.stop();
        void tunerEngine.start();
      }
    } else if (activeTab === 'metronome') {
      if (metronomeEngine.isRunning()) metronomeEngine.stop();
      else void metronomeEngine.start();
    } else {
      if (toneEngine.isPlaying()) toneEngine.stop();
      else {
        tunerEngine.stop();
        void toneEngine.start(
          midiToFrequency(settings.tone.midi),
          settings.tone.waveform,
          settings.tone.volume,
          settings.tone.mode,
        );
      }
    }
  } else if (activeTab === 'metronome') {
    if (e.key === 't' || e.key === 'T') {
      metronomeView.triggerTap();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      metronomeView.nudgeBpm(e.shiftKey ? 5 : 1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      metronomeView.nudgeBpm(e.shiftKey ? -5 : -1);
    }
  }
});
