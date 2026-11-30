# SonataAI Studio

SonataAI Studio is the React 19, TypeScript and Vite frontend for the FastAPI music generation service. The workstation uses a compact sidebar, independently scrolling workspace, six accent presets and a Graphite default. The global Motion toggle controls decorative CSS animation and transitions across workspaces. Theme and motion preferences persist in browser storage. Live audio meters and transport feedback remain active, and CSS also honors the system reduced-motion preference.

## Run locally

From the repository root, start the API.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-api.txt
python -m uvicorn api:app --port 8000
```

From a second terminal, start the frontend.

```bash
cd studio
npm ci
npm run dev -- --host 127.0.0.1 --port 5173
```

Open http://127.0.0.1:5173. Set `VITE_API_URL` before starting Vite or building for a different API origin. For a different frontend origin, start the API with `SONATA_CORS_ORIGINS=http://127.0.0.1:PORT`.

## Workspaces and architecture

- **Studio, AI Composer and Arrangement** cover session overview, LSTM melody generation with rule-based song arrangement and rendered MIDI/WAV export, and a multitrack timeline with per-track volume/pan/mute/solo and WAV mixdown.
- **Piano Studio, Beat Maker, Mixer and Instruments** use Web Audio for polyphonic performance with oscillator or sampled instruments, ADSR and filters, MIDI recording and editing, step sequencing and drum mixing.
- **Audio engine** (`src/audio/`): one shared AudioContext with named buses, a master compressor and soft clipper, exclusive transport, and the header **Studio recorder**. The recorder captures the master output as PCM WAV, plus WebM/Opus or MP4/AAC where MediaRecorder supports it.
- **Music Library, Visualizer, Training and Analytics** cover saved composition metadata, audio visualization and effects, recorded checkpoint history and library statistics.

`src/main.tsx` owns workspace navigation and appearance preferences. `src/workstation.css` defines the shared shell and controls. `src/workspaces.css` defines the workspace layouts. FastAPI reads the trained PyTorch model and saves generated MIDI/WAV files. The browser stores library metadata, arrangements and appearance preferences locally.

The [application showcase](../README.md#application-showcase) includes all eleven workspaces.

## Build and verify

```bash
npm ci
npm run build
npx playwright install chromium webkit
npm run test:browser
npm run test:audio                 # audio QA in Chrome
BROWSER=webkit npm run test:audio  # Safari engine (Playwright WebKit)
```

Start the API and serve either Vite dev or the production build before running the browser script. For a production preview with the default API CORS configuration, stop the dev server and run `npx vite preview --host 127.0.0.1 --port 5173 --strictPort`. Use `STUDIO_URL` and `VITE_API_URL` to point the script at alternate origins. `CHROME_PATH` optionally selects an installed Chrome executable.

The regression test runs in a fresh browser context and creates one composition on the configured API. The audio QA test creates two songs and downloads its recordings and mixdowns to Playwright's temporary folder. Use a disposable API output directory when preserving an existing collection. See the [root verification section](../README.md#testing) for the coverage and API warning.

## Limitations

Piano Studio uses a 36-key window where the MIDI range permits. Octave 7 exposes 32 keys through G9 (MIDI 127). All workspaces route through the shared engine and master limiter, so the recorder captures any of them. The Mixer still controls the drum sequencer only. Arrangements reference library audio files and support local session save, playback and WAV mixdown. Model training runs offline. See the [project limitations](../README.md#known-limitations-and-roadmap) for details.
