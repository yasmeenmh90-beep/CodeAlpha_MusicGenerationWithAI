<div align="center">

# 🎵 SonataAI

### Make sound. Make it yours.

**AI-powered melody generation & interactive music production studio**

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?style=for-the-badge&logo=python&logoColor=white)
![PyTorch](https://img.shields.io/badge/PyTorch-LSTM-EE4C2C?style=for-the-badge&logo=pytorch&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Web Audio](https://img.shields.io/badge/Web_Audio-Synthesis-AC65EF?style=for-the-badge)
![CI](https://github.com/yasmeenmh90-beep/CodeAlpha_MusicGenerationWithAI/actions/workflows/studio-ci.yml/badge.svg)

**CodeAlpha Artificial Intelligence Internship · Task 3 — Music Generation with AI**

[Showcase](#application-showcase) · [Features](#studio-workspaces) · [Architecture](#system-architecture) · [Setup](#quick-start) · [Model results](#training-results) · [API](#api-reference) · [Testing](#testing)

</div>

## Overview

SonataAI combines a CPU-friendly stacked LSTM melody generator with a React music workstation. It learns next-note patterns from MIDI sequences and generates new monophonic melodies with controllable tempo, temperature, seed, key and scale. A rule-based arranger can build a full multi-track song around that AI melody, with structure, chords, harmony, bass and drums. A sound engine then renders it with sampled (SoundFont) or synthesized instruments to stereo WAV. The studio adds browser instruments, rhythm sequencing, a studio recorder, multitrack arrangement with mixdown, and audio visualization. The original Streamlit prototype remains available alongside the new studio.

## Studio workspaces

| Workspace | Implemented capabilities |
| --- | --- |
| 🏠 Studio | Workspace shortcuts, saved-track statistics, session BPM, recent compositions |
| ✨ AI Composer | Full-song or melody-only mode, tempo and creativity, mood presets, ten rendered instruments, structure, chord progression (presets or custom Roman numerals), harmony voice, bassline, drum style, rhythmic variation, ADSR, filter, velocity, reverb, stereo width, sustain pedal, key, scale, seed, optional genre conditioning, AI vs rule-based track labels, section map and chord strip, WAV/MIDI downloads |
| 🎛 Arrangement | Up to eight named tracks with volume, pan, mute and solo; clip selection, drag-and-drop, moving playhead, start/offset/duration/gain editing, duplication, deletion, simultaneous playback, stereo WAV mixdown export, local session save/open including track mixes |
| 🎹 Piano Studio | Polyphonic keyboard with up to 36 keys, pointer/computer-key input, octave and velocity controls, four oscillator waveforms or ten sampled instruments, sustain pedal, live waveform, recording timer, piano roll, note editing and MIDI export |
| 🥁 Beat Maker | Eight synthesized drum sounds, 16-step sequencer, Classic/House/Hip hop/Breakbeat presets, randomize, clear, animated pads, real output waveform, gain and mute |
| 🎚 Mixer | Eight drum channels, audition, stereo pan, gain faders, mute/solo, peak dBFS meters, master gain, echo and reset |
| 🎼 Instruments | Four oscillator presets plus ten sampled instruments (piano, electric piano, guitar, violin, strings, bass, flute, organ, synth lead, synth pad), ADSR envelope with graph, velocity, resonance, low-pass filter, sustain hold, press-and-hold keyboard, live oscilloscope |
| 💿 Music Library | Automatic metadata saving, search, sort, favorites, rename, grid/list views, playback, seek, repeat, volume, WAV/MIDI downloads, remove metadata |
| 🌈 Visualizer | Frequency spectrum, orbit, particles, true time-domain waveform, fullscreen, four palettes, library player and collapsible EQ/compressor/delay/reverb rack |
| 🧠 Training | Checkpoint availability, recorded loss curves, validation accuracy, epoch table, architecture illustration, offline training command |
| 📊 Analytics | Composition metrics, pitch-class token counts, genre distribution, tempo bands, model loss history, date filter and refresh |

### UI and interaction

- Dark music-inspired interface with purple, cyan, pink, amber and blue accents.
- Graphite default and six accent presets (Aurora, Gold, Cyber, Ocean, Crimson and Arctic).
- Collapsible navigation, independent workspace scrolling and Command/Ctrl + K navigation.
- Global Motion toggle for decorative animation and transitions. Appearance preferences persist in browser storage and CSS respects system reduced motion.
- Responsive layouts with local horizontal scrolling for dense editors and the mixer.

Decorative animation is distinct from measured audio signals. The visualizer and oscilloscope use Web Audio analyser data; training charts use recorded epoch history.

## Demo recording showcase

Actual screenshots from the SonataAI internship demonstration. These captures show the upgraded local studio.

### Studio dashboard

![Studio dashboard](studio/screenshots/demo/studio.jpg)

### Full Song AI Composer

![Full Song AI Composer](studio/screenshots/demo/ai-composer.jpg)

### Music Library

![Music Library](studio/screenshots/demo/music-library.jpg)

### Multitrack Arrangement

![Multitrack Arrangement](studio/screenshots/demo/arrangement.jpg)

### Piano Studio

![Piano Studio](studio/screenshots/demo/piano-studio.jpg)

### Beat Maker

![Beat Maker](studio/screenshots/demo/beat-maker.jpg)

### Drum Mixer

![Drum Mixer](studio/screenshots/demo/mixer.jpg)

### Instrument Lab

![Instrument Lab](studio/screenshots/demo/instruments.jpg)

### Audio Visualizer

![Audio Visualizer](studio/screenshots/demo/visualizer.jpg)

### Training dashboard

![Training dashboard](studio/screenshots/demo/training.jpg)

## Application showcase

### Studio overview

Session tempo, library totals, recent compositions and workspace shortcuts.

![Studio overview in SonataAI Studio](studio/screenshots/studio.png)

### AI Composer

Song and sound-engine controls, provenance labels and a spectrum display for rendered audio.

![AI Composer in SonataAI Studio](studio/screenshots/ai-composer.png)

### Arrangement

Multitrack timeline with per-track mixing and WAV mixdown.

![Arrangement in SonataAI Studio](studio/screenshots/arrangement.png)

### Piano Studio

Polyphonic keyboard, waveform, recording transport and MIDI editor.

![Piano Studio in SonataAI Studio](studio/screenshots/piano-studio.png)

### Beat Maker

Eight drum sounds with a 16-step sequencer and quick mix.

![Beat Maker in SonataAI Studio](studio/screenshots/beat-maker.png)

### Mixer

Channel gain, stereo pan and peak meters for synthesized drums.

![Mixer in SonataAI Studio](studio/screenshots/mixer.png)

### Instruments

Oscillator and sampled voices with ADSR, filter and a performance keyboard.

![Instruments in SonataAI Studio](studio/screenshots/instruments.png)

### Music Library

Saved compositions with browsing and playback controls.

![Music Library in SonataAI Studio](studio/screenshots/music-library.png)

### Visualizer

Audio-reactive display and playback effects.

![Visualizer in SonataAI Studio](studio/screenshots/visualizer.png)

### Training

Checkpoint availability, learning curves and recorded epoch metrics.

![Training in SonataAI Studio](studio/screenshots/training.png)

### Analytics

Library statistics alongside baseline model history.

![Analytics in SonataAI Studio](studio/screenshots/analytics.png)

## System architecture

```mermaid
flowchart TD
    A[Licensed or original MIDI files] --> B[Pitch and rest tokenization]
    B --> C[PyTorch LSTM training]
    C --> D[Checkpoint and training history]
    E[React AI Composer] --> F[FastAPI /generate]
    D --> F
    F --> G[Trained LSTM: lead melody pitches]
    G --> R[Rule-based arranger: structure, chords, harmony, bass, drums, rhythm]
    R --> S[Sound engine: SoundFont sampler or built-in synthesis]
    S --> H[Multi-track MIDI and stereo 44.1 kHz WAV]
    H --> E
    E --> J[Browser localStorage metadata]
    J --> K[Library and analytics]
    subgraph Browser[Unified Web Audio engine - one AudioContext]
      P[Composer, Piano, Beat Maker, Mixer, Instruments, Arrangement, Library, Visualizer] --> Q[Named buses]
      Q --> M[Master gain, compressor, soft clipper]
      M --> O[Speakers and analysers]
      M --> T[Studio recorder: PCM WAV and MediaRecorder]
    end
    H --> P
    S -. reference notes .-> P
```

**Provenance.** Only the lead melody pitches are sampled from the trained LSTM checkpoint (or the optional genre LSTM when its checkpoint exists). Song structure, chord progressions, chord-tone fitting, rhythmic variation, the harmony voice, chord accompaniment, basslines and drums are deterministic music-theory rules driven by the seed. The API, the MIDI track names and the Composer UI label every track as *AI · trained LSTM* or *Rule-based*. No Transformer model has been trained for this project.

### Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript 5.7, Vite 6, CSS, SVG, Canvas |
| Backend | Python, FastAPI, Pydantic, Uvicorn |
| Machine learning | PyTorch, stacked LSTM, categorical sampling |
| Music processing | pretty_midi, NumPy, Python wave |
| Sound engine | NumPy SoundFont 2 sampler (sf2.py) with GeneralUser GS; built-in additive, FM, Karplus-Strong and subtractive models; FFT reverb; peak normalisation |
| Browser audio | Shared Web Audio engine (one AudioContext, buses, limiter), sampled and oscillator voices, ADSR, filters, analysers, AudioWorklet PCM capture, MediaRecorder, OfflineAudioContext mixdown |
| Storage | Local filesystem for outputs; browser localStorage for metadata and arrangement sessions |
| Original interface | Streamlit |
| Testing | pytest, FastAPI TestClient, TypeScript build, Playwright, GitHub Actions |

## Machine learning pipeline

1. Read non-drum notes from MIDI files.
2. Sample at 8 Hz, retaining the highest active pitch or rest.
3. Encode MIDI pitches 0–127 and rest token 128.
4. Create 33-token windows at stride 4 and predict the next token from 32 preceding tokens.
5. Train using cross-entropy and Adam (learning rate 0.003, batch size 64), with file-level validation separation.
6. Sample autoregressively from temperature-scaled logits using a seeded random generator.
7. Snap notes to the chosen musical scale (melody mode), or pass the melody to the rule-based arranger (song mode).
8. Render MIDI to stereo 44.1 kHz 16-bit WAV with the selected instruments. The original `music.export` 22,050 Hz mono renderer is unchanged for the Streamlit app and CLI.

| Model parameter | Original LSTM | Optional genre LSTM |
| --- | --- | --- |
| Vocabulary | 129 | 129 |
| Note embedding | 32 | 32 |
| Genre embedding | — | 16 |
| Recurrent layers | 2 | 2 |
| Hidden size | 64 | 64 |
| Output logits | 129 | 129 |

## Training results

The baseline checkpoint was documented as trained for eight epochs using 12 original procedurally generated MIDI melodies (11 training and 1 validation). The following values are recorded in [history.json](history.json).

| Epoch | Training loss | Validation loss | Validation token accuracy |
| ---: | ---: | ---: | ---: |
| 1 | 4.653 | 4.118 | 13.69% |
| 2 | 3.330 | 2.957 | 9.38% |
| 3 | 2.566 | 2.643 | 9.47% |
| 4 | 2.415 | 2.536 | 25.64% |
| 5 | 2.307 | 2.398 | 11.95% |
| 6 | 2.222 | 2.303 | 13.33% |
| 7 | 2.137 | 2.242 | 21.23% |
| 8 | 2.049 | 2.158 | 29.78% |

Training loss decreased by approximately 56.0%. Token accuracy is not a measure of musical quality. The small procedural dataset and single validation piece do not establish generalization to diverse musical genres.

## Quick start

Recommended: Python 3.11 or 3.12, Node.js 22, npm and Git. No Docker required.

```bash
git clone https://github.com/yasmeenmh90-beep/CodeAlpha_MusicGenerationWithAI.git
cd CodeAlpha_MusicGenerationWithAI
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-api.txt
python -m uvicorn api:app --port 8000
```

In a second terminal, from the repository root:

```bash
cd studio
npm ci
npm run dev -- --port 5173
```

Open **http://localhost:5173**. The API is at http://localhost:8000 and interactive API documentation at http://localhost:8000/docs. Keep both processes running.

For a custom API origin, set VITE_API_URL in the frontend environment before launching or building. Update API CORS origins when necessary. Default allowed origins are localhost and 127.0.0.1 on port 5173.

### Realistic instrument samples (recommended)

```bash
python scripts/fetch_soundfont.py
```

This downloads GeneralUser GS v2.0.3 (about 32 MB, pinned commit, SHA-256 verified) and its license into soundfonts/. The bank is not committed to git. Restart the API afterwards; /health then reports the SoundFont. Without it, everything still works with the built-in synthesized instruments, and the UI says so. Any other SF2 bank can be used with `SONATA_SOUNDFONT=/path/to/bank.sf2`.

To run an additional frontend dev server on another port, allow its origin with `SONATA_CORS_ORIGINS=http://127.0.0.1:5190`.

### Original Streamlit interface

```bash
source .venv/bin/activate
python -m streamlit run app.py
```

### Generate or train from the command line

```bash
python music.py generate
python music.py train --data /path/to/licensed-midi --epochs 30
```

The generation command writes composition.mid and composition.wav. Training replaces model.pt and history.json; back up the existing files first. Supply MIDI pieces longer than four seconds, preferably enough distinct pieces for a meaningful validation split.

### Optional genre-conditioned model

Arrange appropriately licensed MIDI files in genre_data/ambient, classical, electronic, jazz, cinematic and lofi subdirectories. Each genre requires at least two distinct pieces longer than four seconds.

```bash
python conditioning.py --data genre_data --epochs 15
```

This writes conditioned.pt and conditioned_history.json separately from the baseline. Refresh Training after completion. The Composer enables learned genre selection when the checkpoint exists. Genre training is supported in code; a trained genre checkpoint and its quality are not established by this review.

## Recording and export workflow

**Studio recorder.** Use the **● Rec** button in the header from any workspace.
1. Open the recorder and choose **● Start recording**. The button in the header shows the running time.
2. Play anything in the studio: an AI Composer song, Piano Studio, Beat Maker, Instruments or Arrangement playback.
3. Use **Ⅱ Pause** and **● Resume** to leave out a section. Paused time is excluded from the take.
4. Choose **■ Stop recording**. The take appears with its duration and peak level, and you can preview it.
5. Download it with **↓ WAV** (lossless 16-bit PCM at the browser's sample rate). Where MediaRecorder supports audio, you can also download a compressed copy: WebM/Opus in Chrome, M4A/AAC in Safari.

Good to know:
- The recorder captures only the studio's own master output. It does not record the microphone, other tabs or the screen.
- Takes are kept in memory for the session, so download the ones you want to keep.
- A silent take is flagged rather than saved quietly.

**Arrangement mixdown.** In Arrangement, add clips from the library to up to eight tracks, then set each track's volume, pan, mute and solo. **↓ Export mixdown WAV** renders the whole arrangement offline into a 44.1 kHz stereo WAV. The render is faster than real time and follows the same mix you hear. It is peak-normalised to −1 dBFS only if it would otherwise clip.

**Composer exports.** Each generation writes a multi-track MIDI file, a stereo WAV rendered with the selected instruments, and a JSON file describing the song (sections, chords, tracks and provenance) to studio_outputs/. The studio_outputs/ folder is excluded from git.

## API reference

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | /health | Checkpoint availability and sound-engine backend |
| GET | /engine | Instruments, progressions, structures and provenance definitions |
| POST | /generate | Generate a melody or a full song and export MIDI, stereo WAV and metadata |
| GET | /tracks/{key}/wav, /mid, /json | Retrieve generated WAV, MIDI or song metadata |
| GET | /instruments/{id}/note?pitch=&velocity= | One rendered reference note (used by the browser sampler) |
| GET | /training/history | Baseline and conditioned epoch records |

Example full song:

```bash
curl -X POST http://localhost:8000/generate \
  -H 'Content-Type: application/json' \
  -d '{"mode":"song","bpm":110,"seed":42,"root":2,"scale":"major","instrument":"flute","structure":"short","progression":"pop","drum_style":"rock","bass_style":"walking","harmony":"thirds"}'
```

The response includes id, wav, midi, meta, duration, tokens, tracks (role, provenance, instrument, note count), sections, chords per bar, max_polyphony and the engine used. A request without `mode` keeps the original single-melody behaviour, now rendered with the selected instrument.

| Parameter | Accepted values |
| --- | --- |
| bpm, temperature, length, seed, root, scale, genre | Unchanged: 30–240, >0–3, 16–512, 0–2147483647, 0–11, chromatic/major/minor/pentatonic, null or a genre |
| program | 0–127; mapped to the closest studio instrument when `instrument` is omitted |
| mode | melody (default) or song |
| instrument, chord_instrument, bass_instrument, harmony_instrument | piano, electric_piano, guitar, violin, strings, bass, flute, organ, synth_lead, synth_pad |
| structure | loop (8 bars), short (intro, verse, chorus, bridge, chorus, outro; 18 bars), standard (52 bars) |
| progression / custom_progression | pop, doo-wop, canon, jazz, blues, epic, andalusian, melancholy / Roman numerals such as `I vi ii7 V7` |
| harmony / bass_style / drum_style / chord_style | none, thirds, sixths / none, root, root-fifth, walking, octave / none, pop, rock, hiphop, house, ballad, jazz / auto, sustain, pulse, arpeggio |
| rhythm_variation, drum_fills | 0–1; boolean |
| backend | auto, soundfont, synth |
| envelope | null (each instrument's own) or {attack, decay, sustain, release} |
| velocity, filter_cutoff, filter_resonance, reverb, stereo_width, sustain_pedal, mix | 0.1–1.5; 200–20000 Hz; 0.3–12; 0–1; 0–1.5; boolean; per-role {volume, pan} |

Invalid settings return 422. A missing conditioned checkpoint, or forcing the SoundFont backend without a bank, returns 409. Missing or unsupported track files return 404. The same seed and settings reproduce byte-identical MIDI and WAV.

## Repository structure

```text
CodeAlpha_MusicGenerationWithAI/
├── app.py                     # Original Streamlit interface
├── music.py                   # Baseline LSTM and audio export
├── conditioning.py            # Optional genre model and scale constraints
├── api.py                     # FastAPI service
├── arranger.py                # Rule-based song arranger around the LSTM melody
├── soundengine.py             # Offline renderer: SoundFont or synthesized instruments, stereo mastering
├── sf2.py                     # Dependency-free SoundFont 2 reader and sample renderer
├── scripts/fetch_soundfont.py # Downloads GeneralUser GS (checksum verified)
├── soundfonts/                # SoundFont license; the .sf2 bank is downloaded, not committed
├── model.pt                   # Baseline checkpoint
├── history.json               # Recorded training metrics
├── requirements.txt
├── requirements-api.txt
├── studio/
│   ├── package.json
│   ├── package-lock.json      # Reproducible npm dependencies
│   ├── README.md
│   ├── screenshots/          # Application showcase captures
│   ├── tests/browser-regression.mjs
│   ├── tests/audio-engine.mjs # Audio QA: recordings, mixdown, instruments, lifecycle
│   └── src/
│       ├── main.tsx           # Application shell
│       ├── StudioRecorder.tsx # Header studio recorder
│       ├── audio/engine.ts    # Shared AudioContext, buses, limiter, transport
│       ├── audio/voices.ts    # Sampled and oscillator voices, ADSR, filter
│       ├── audio/recorder.ts  # AudioWorklet PCM and MediaRecorder capture
│       ├── audio/wav.ts       # PCM WAV encoding
│       ├── StudioHome.tsx
│       ├── Player.tsx         # AI Composer
│       ├── Arrangement.tsx
│       ├── Piano.tsx
│       ├── Beat.tsx           # Beat Maker and drum mixer
│       ├── Instruments.tsx
│       ├── Library.tsx
│       ├── GlobalDeck.tsx     # Visualizer and player FX
│       ├── Training.tsx
│       ├── Analytics.tsx
│       ├── workstation.css    # Shared shell and controls
│       └── workspaces.css      # Workspace layouts
├── tests/test_studio_api.py
├── tests/test_audio_engine.py
└── .github/workflows/studio-ci.yml
```

Generated studio_outputs/ files reside on the backend filesystem. Arrangement sessions store references rather than embedding the audio files.

## Testing

| Check | Local result |
| --- | --- |
| Production build | Passed TypeScript checks and Vite build |
| Backend (pytest tests) | 20 passed with the SoundFont installed; 18 passed, 1 skipped without it (the CI configuration); one Starlette TestClient deprecation warning |
| Browser regression | Passed in headless Chrome (all 11 workspaces at 1440, 1024, 768, 390 and 320 px) |
| Audio QA (studio/tests/audio-engine.mjs) | Passed in headless Chrome and in Playwright WebKit |
| Clean install | A fresh Python 3.12 venv (requirements-api.txt, pytest and httpx), npm ci and scripts/fetch_soundfont.py in a clean copy of the repository reproduced the backend results and the build |

The backend audio tests render real audio and inspect it:
- **WAV output:** stereo 44.1 kHz 16-bit, non-silent, peak-normalised to −1 dBFS with no clipped samples.
- **MIDI output:** five-track polyphonic MIDI with a drum track and song sections.
- **Determinism:** byte-identical output for the same seed.
- **Instruments:** selection changes the octave-band spectrum, on both the SoundFont and the synthesized backend.
- **Sound controls:** filter, envelope, reverb and stereo-width effects, plus custom progressions.
- **Parser and endpoint:** the SF2 parser is checked against a generated test bank (tuning and looping), and the reference-note endpoint is tested.

The audio QA browser test downloads and analyses real audio:
- **Recorder:** takes from AI Composer, Piano Studio, Beat Maker, Instrument Lab and Arrangement are non-silent, and pause/resume excludes paused time.
- **Compressed format:** a compressed take is produced where MediaRecorder supports audio.
- **Instruments:** flute, organ and bass recordings differ spectrally.
- **Mixdown:** the arrangement mixdown WAV honours pan, mute and solo, and saved projects restore track mixes.
- **Visualizer:** the canvas reacts to live audio.
- **Honesty and lifecycle:** silence is reported as silent, and the whole session uses a single AudioContext.

```bash
source .venv/bin/activate
python -m pip install pytest httpx
python -m pytest tests -q
cd studio
npm ci
npm run build
npm run test:browser   # needs both services running; CHROME_PATH, STUDIO_URL, VITE_API_URL
npm run test:audio     # same variables; BROWSER=webkit for the Safari-engine run
```

CI runs the backend tests without the SoundFont, so the synthesized backend is exercised and the SoundFont-only test is skipped, and it runs the frontend build.

## Deployment and security

Build with npm run build from studio/ (output studio/dist). Set VITE_API_URL before building and configure CORS, HTTPS and persistent writable output storage. This is a trusted local educational application, not a hardened multiuser service. Public deployment would require authentication, quotas, output retention/cleanup, resource limits and operational monitoring. No public deployment is asserted.

## Known limitations and roadmap

- The trained model is still the small monophonic LSTM. Harmony, chords, bass, drums, song structure and rhythmic variation are rule-based, not learned. No Transformer or polyphonic model has been trained.
- In song mode the melody is fitted to the chords by rules (chord tones on strong beats, scale snapping, rhythmic thinning), so it is not the raw network output. Melody mode keeps the network output plus the original scale constraint.
- sf2.py implements the core SoundFont 2 features: zones, tuning, loops, volume envelope, static filter, pan and velocity. It does not implement SF2 modulators, the modulation envelope, LFOs, chorus or 24-bit samples, so GeneralUser GS sounds simpler than in FluidSynth.
- GeneralUser GS's license allows use in software projects, but its author notes that the provenance of some third-party samples cannot be guaranteed 100%. Review this before any commercial distribution.
- Browser sampled instruments use backend-rendered reference notes every 4 semitones, re-pitched in between, and need the local API. Sustaining instruments play for up to about 5 s per held note. Without the API they fall back to an oscillator, and the UI says so.
- The recorder captures only the studio's own audio output, not microphones, other tabs or the screen. WAV capture uses AudioWorklet (ScriptProcessor fallback).
- Compressed recording depends on MediaRecorder: WebM/Opus in Chrome, MP4/AAC in Safari 14.1+. Pausing the compressed stream depends on browser support.
- Safari compatibility was tested with Playwright's WebKit build, not with a shipping Safari release, iOS Safari or Firefox.
- Arrangement clips reference library WAV files on the backend, with up to 8 tracks. Mixdown runs in the browser (OfflineAudioContext) and peak-normalises to −1 dBFS when the sum would exceed it.
- The Mixer still controls the Beat Maker drums only. All workspaces share the master limiter and the recorder, but there is no global cross-workspace mixing console.
- Training is offline; the UI displays recorded history, not live training progress.
- Browser-local storage is not cloud synchronization; removing metadata does not delete backend output files.

## Credits

Sampled instruments: GeneralUser GS v2.0.3 by S. Christian Collins (https://www.schristiancollins.com/generaluser), used under its license (soundfonts/GeneralUser-GS-LICENSE.txt).

Developed as part of the CodeAlpha Artificial Intelligence internship, Task 3. Built with PyTorch, pretty_midi, React, FastAPI and Web Audio API. Use only MIDI material for which you have appropriate rights.

<div align="center">

**SonataAI — Make sound. Make it yours.**

</div>
