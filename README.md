# freetuner

An ad-free, ultra-lightweight guitar tuner, metronome, and reference tone generator PWA built with Vite, TypeScript, and the Web Audio API. Zero runtime dependencies, works offline.

## Features

- **Guitar Tuner**
  - YIN autocorrelation pitch detection with parabolic interpolation and adaptive median/EMA smoothing
  - Disables browser voice processing (`echoCancellation`, `noiseSuppression`, `autoGainControl`) and applies a 2 kHz lowpass filter for accurate low strings down to Drop C (C2)
  - 9 presets: `Standard`, `Chromatic`, `Drop D`, `E♭ Standard`, `D Standard`, `Drop C`, `Open G`, `Open D`, `DADGAD`
  - **Capo support** (Off – Fret 7) transposing string targets automatically
  - Clear directional cues (`Tune Up` / `Tune Down`), live mic input meter, string lock, **tuned-string checkmarks**, and one-tap reference pitch preview
- **Metronome**
  - Hardware-clock `AudioContext.currentTime` lookahead scheduler with synced visual beat pads
  - **Inline BPM editing** (tap the big number to type any tempo), `½×` / `2×` half/double-time buttons, `±1` / `±5`, slider, and **Tap Tempo**
  - Time signatures (`2/4`, `3/4`, `4/4`, `5/4`, `6/8`), per-beat accent/normal/mute toggle, subdivisions (`♩`, `♪`, `3`, `♬`), 3 synthesized sounds (`Click`, `Wood`, `Soft`), and volume control
- **Reference Tone**
  - Quick guitar string triggers synced to the active tuning preset and capo
  - **Drone** (continuous) and **Pluck** (hands-free repeating guitar-style attack) modes
  - **Warm** (filtered triangle, audible on phone speakers) and **Pure** (sine) voices, 12-note chromatic pad (octaves 2–6), and volume slider
- **Utilities & PWA**
  - `♯ / ♭` notation, Capo (`Off – Fret 7`), Wake Lock (**Keep Screen On**), haptic feedback, and persistent `localStorage` settings
  - Standard `A4 = 440 Hz` tuning with fixed high-sensitivity mic detection and a 50 Hz highpass filter
  - Installable offline PWA with automatic tab-level mic safety (stops mic when leaving Tuner or playing tones)

## Keyboard Shortcuts

- `Space`: Start / stop the active tool (Tuner, Metronome, or Tone)
- `T`: Tap tempo (Metronome tab)
- `↑` / `↓`: Adjust BPM by `±1` (`Shift` + arrow for `±5`)
- `Esc`: Close Settings

## Development

```bash
npm install
npm run dev
```

## Tests & Build

```bash
npm test
npm run typecheck
npm run build
```

## GitHub Pages Deployment

1. Push to `main` on GitHub.
2. Go to **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Every push to `main` runs tests, builds `dist/`, and deploys automatically via `.github/workflows/deploy.yml`.

## Regenerate Icons

```bash
node scripts/generate-icons.mjs
```
