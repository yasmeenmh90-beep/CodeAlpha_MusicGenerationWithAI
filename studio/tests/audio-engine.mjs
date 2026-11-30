/**
 * Audio QA: verifies real audio, not just UI state.
 *  - full-song generation (stereo WAV, multi-track MIDI, provenance labels)
 *  - studio recorder captures non-silent audio from every audio workspace; pause excludes time
 *  - instrument selection changes the recorded spectrum
 *  - arrangement mixdown WAV honours pan, mute and solo; projects persist track mixes
 *  - one shared AudioContext across all workspaces; visualizer reacts to audio
 *
 *   STUDIO_URL=http://127.0.0.1:5173 VITE_API_URL=http://localhost:8000 CHROME_PATH=... node tests/audio-engine.mjs
 *   BROWSER=webkit node tests/audio-engine.mjs   # Safari-engine compatibility subset
 */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium, webkit} from 'playwright';

const studio = process.env.STUDIO_URL || 'http://127.0.0.1:5173';
const api = process.env.VITE_API_URL || 'http://localhost:8000';
const engineName = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium';

function readWav(buffer) {
  assert.equal(buffer.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buffer.toString('ascii', 8, 12), 'WAVE');
  let offset = 12, fmt, data;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4), size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ') fmt = {format: buffer.readUInt16LE(offset + 8), channels: buffer.readUInt16LE(offset + 10), rate: buffer.readUInt32LE(offset + 12), bits: buffer.readUInt16LE(offset + 22)};
    if (id === 'data') data = buffer.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size & 1);
  }
  assert(fmt && data, 'WAV is missing fmt or data');
  assert.equal(fmt.format, 1);
  assert.equal(fmt.bits, 16);
  const frames = data.length / 2 / fmt.channels;
  const channels = Array.from({length: fmt.channels}, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < fmt.channels; c++) channels[c][i] = data.readInt16LE((i * fmt.channels + c) * 2) / 32768;
  return {...fmt, frames, duration: frames / fmt.rate, channels};
}
const rmsDb = (data, from = 0, to = data.length) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += data[i] * data[i];
  const rms = Math.sqrt(sum / Math.max(1, to - from));
  return rms ? 20 * Math.log10(rms) : -Infinity;
};
const wavRms = wav => Math.max(...wav.channels.map(c => rmsDb(c)));

/** Octave-band energy profile (dB, relative) via a radix-2 FFT of the loudest 16384-sample window. */
function bandProfile(data, rate) {
  const n = 16384;
  let best = 0, bestStart = 0;
  for (let s = 0; s + n <= data.length; s += 4096) { const e = rmsDb(data, s, s + n); if (e > best || best === 0) { best = e; bestStart = s; } }
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n && bestStart + i < data.length; i++) re[i] = data[bestStart + i] * (.5 - .5 * Math.cos(2 * Math.PI * i / n));
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(a * k), wi = Math.sin(a * k), xr = re[i + k + len / 2], xi = im[i + k + len / 2];
      const tr = xr * wr - xi * wi, ti = xr * wi + xi * wr;
      re[i + k + len / 2] = re[i + k] - tr; im[i + k + len / 2] = im[i + k] - ti; re[i + k] += tr; im[i + k] += ti;
    }
  }
  const bands = Array(9).fill(0);
  for (let k = 1; k < n / 2; k++) {
    const f = k * rate / n, b = Math.floor(Math.log2(f / 62.5));
    if (b >= 0 && b < 9) bands[b] += re[k] * re[k] + im[k] * im[k];
  }
  const total = bands.reduce((a, b) => a + b, 0) || 1;
  return bands.map(e => 10 * Math.log10(e / total + 1e-12));
}

(async () => {
  const browser = engineName === 'webkit' ? await webkit.launch() : await chromium.launch({executablePath: process.env.CHROME_PATH, headless: true});
  const report = [];
  try {
    const context = await browser.newContext({viewport: {width: 1440, height: 900}, acceptDownloads: true});
    await context.addInitScript(() => {
      const Native = window.AudioContext || window.webkitAudioContext;
      window.__contexts = 0;
      if (Native) {
        const Counted = class extends Native { constructor(...args) { super(...args); window.__contexts++; } };
        window.AudioContext = Counted;
        if (window.webkitAudioContext) window.webkitAudioContext = Counted;
      }
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.setDefaultTimeout(15000);
    await page.goto(studio);
    const go = async name => {
      await page.getByRole('navigation').getByRole('button', {name, exact: true}).click();
      await page.locator('main > section').waitFor();
    };
    const support = await page.evaluate(() => ({
      mediaRecorder: typeof MediaRecorder !== 'undefined',
      types: typeof MediaRecorder === 'undefined' ? [] : ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].filter(t => MediaRecorder.isTypeSupported(t)),
      worklet: typeof AudioWorkletNode !== 'undefined', offline: typeof OfflineAudioContext !== 'undefined',
    }));
    report.push(`${engineName}: MediaRecorder ${support.mediaRecorder ? support.types.join(', ') || 'no audio types' : 'unsupported'} · AudioWorklet ${support.worklet} · OfflineAudioContext ${support.offline}`);

    const recorderPanel = page.getByRole('dialog', {name: 'Studio recorder'});
    async function record(label, during, {expectSilent = false, minDuration = .8} = {}) {
      if (!await recorderPanel.isVisible()) await page.getByRole('button', {name: 'Studio recorder'}).click();
      const before = await recorderPanel.locator('.rec-take').count();
      await recorderPanel.getByRole('button', {name: '● Start recording'}).click();
      await recorderPanel.getByText('Recording', {exact: true}).waitFor();
      // Close the panel: recording continues and the header button shows the running clock.
      await recorderPanel.getByRole('button', {name: 'Close recorder'}).click();
      await page.locator('.shell-rec.active').waitFor();
      await during();
      await page.getByRole('button', {name: 'Studio recorder'}).click();
      await recorderPanel.getByRole('button', {name: '■ Stop recording'}).click();
      await page.waitForFunction(n => document.querySelectorAll('.rec-take').length > n, before);
      const take = recorderPanel.locator('.rec-take').first();
      const download = page.waitForEvent('download');
      await take.getByRole('button', {name: '↓ WAV'}).click();
      const wav = readWav(await readFile(await (await download).path()));
      assert.equal(wav.channels.length, 2, label + ': stereo');
      assert(wav.duration >= minDuration, `${label}: duration ${wav.duration}`);
      const level = wavRms(wav);
      if (!label.includes('pause')) await recorderPanel.getByRole('button', {name: 'Close recorder'}).click();
      if (expectSilent) assert(level < -70, `${label}: expected silence, got ${level.toFixed(1)} dB`);
      else assert(level > -55, `${label}: recording is silent (${level.toFixed(1)} dBFS RMS)`);
      report.push(`${label}: ${wav.duration.toFixed(2)}s · ${wav.rate} Hz stereo · RMS ${level.toFixed(1)} dBFS`);
      return {wav, take, close: () => recorderPanel.getByRole('button', {name: 'Close recorder'}).click()};
    }

    // ---------------------------------------------------------- AI Composer: full song
    await go('AI Composer');
    await page.getByRole('button', {name: 'Flute', exact: true}).click();
    await page.getByLabel('Drum style').selectOption('rock');
    await page.getByLabel('Bassline').selectOption('walking');
    await page.getByRole('button', {name: 'Generate AI music'}).click();
    await page.getByText('Your generated composition', {exact: true}).waitFor({timeout: 60000});
    const provenance = page.getByRole('list', {name: 'Track provenance'});
    assert.equal(await provenance.getByText('AI · trained LSTM').count(), 1);
    assert.equal(await provenance.getByText('Rule-based').count(), 4);
    for (const section of ['intro', 'verse', 'chorus', 'bridge', 'outro']) await page.locator('.song-map').getByText(section).first().waitFor();
    const library = await page.evaluate(() => JSON.parse(localStorage.getItem('sonata-library-v4')));
    const song = library[0];
    assert.equal(song.mode, 'song');
    const songWav = readWav(Buffer.from(await (await fetch(api + song.wav)).arrayBuffer()));
    assert.equal(songWav.channels.length, 2);
    assert.equal(songWav.rate, 44100);
    assert(wavRms(songWav) > -30);
    const midi = Buffer.from(await (await fetch(api + song.midi)).arrayBuffer());
    assert.equal(midi.toString('ascii', 0, 4), 'MThd');
    const tracks = (midi.toString('latin1').match(/MTrk/g) || []).length;
    assert(tracks >= 6, 'expected tempo track + 5 instrument tracks, got ' + tracks);
    assert(midi.includes(Buffer.from([0x99])) || /\x99/.test(midi.toString('latin1')), 'drum channel (10) note-ons present');
    report.push(`Song: ${song.duration.toFixed(1)}s stereo WAV (${song.engine.backend}${song.engine.soundfont ? ': ' + song.engine.soundfont : ''}), ${tracks - 1} MIDI instrument tracks, max polyphony ${song.max_polyphony}`);

    // Recording composer playback, then pause excludes time
    await record('Recorder · AI Composer playback', async () => {
      await page.getByRole('button', {name: '▶ Play', exact: true}).click();
      await page.getByRole('button', {name: 'Ⅱ Pause', exact: true}).waitFor();
      await page.waitForTimeout(2200);
    });
    const paused = await record('Recorder · pause/resume', async () => {
      await page.waitForTimeout(1000);
      await page.getByRole('button', {name: 'Studio recorder'}).click();
      await recorderPanel.getByRole('button', {name: 'Ⅱ Pause'}).click();
      await page.waitForTimeout(1500);
      await recorderPanel.getByRole('button', {name: '● Resume'}).click();
      await recorderPanel.getByRole('button', {name: 'Close recorder'}).click();
      await page.waitForTimeout(1000);
    });
    assert(paused.wav.duration < 2.9, 'paused time must not be recorded: ' + paused.wav.duration);
    if (support.mediaRecorder && support.types.length) {
      const download = page.waitForEvent('download');
      await paused.take.getByRole('button', {name: /↓ (WEBM|M4A|OGG)/}).click();
      const compressed = await readFile(await (await download).path());
      assert(compressed.length > 1000, 'compressed recording is empty');
      report.push(`Compressed take: ${(await (await download).suggestedFilename())} · ${compressed.length} bytes`);
    }
    await paused.close();
    await page.getByRole('button', {name: 'Ⅱ Pause', exact: true}).click();

    // Second song for the arrangement tests
    await page.getByRole('button', {name: 'Organ', exact: true}).click();
    await page.getByLabel('Song structure').selectOption('loop');
    await page.getByRole('button', {name: 'Generate AI music'}).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('sonata-library-v4') || '[]').length >= 2, null, {timeout: 60000});

    // ---------------------------------------------------------- Piano Studio (sampled piano + sustain)
    await go('Piano Studio');
    await page.getByLabel('Piano sound').selectOption('piano');
    await page.getByRole('button', {name: '○ Sustain pedal'}).click();
    await record('Recorder · Piano Studio (sampled piano)', async () => {
      for (const key of ['a', 'd', 'g', 'j']) { await page.keyboard.down(key); await page.waitForTimeout(300); await page.keyboard.up(key); }
      await page.waitForTimeout(600);
    });
    await page.getByRole('button', {name: '◉ Sustain pedal'}).click();

    // ---------------------------------------------------------- Beat Maker
    await go('Beat Maker');
    await record('Recorder · Beat Maker groove', async () => {
      await page.getByRole('button', {name: 'Play groove'}).click();
      await page.waitForTimeout(1800);
      await page.getByRole('button', {name: '■ Stop'}).click();
    });

    // ---------------------------------------------------------- Instrument Lab: selection changes the sound
    await go('Instruments');
    const profiles = {};
    for (const name of ['Flute', 'Organ', 'Bass']) {
      await page.locator('.sampled-grid').getByRole('button', {name, exact: true}).click();
      const {wav} = await record('Recorder · Instrument Lab ' + name, async () => {
        const key = page.getByRole('button', {name: 'C4', exact: true});
        await key.scrollIntoViewIfNeeded();
        const box = await key.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height - 12);
        await page.mouse.down();
        await page.locator('.inst-monitor').getByText('C4', {exact: true}).waitFor();
        await page.waitForTimeout(900);
        await page.mouse.up();
        await page.waitForTimeout(300);
      });
      profiles[name] = bandProfile(wav.channels[0], wav.rate);
    }
    const distance = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
    for (const [a, b] of [['Flute', 'Organ'], ['Flute', 'Bass'], ['Organ', 'Bass']]) {
      assert(distance(profiles[a], profiles[b]) > 1.5, `${a} and ${b} sound identical`);
    }
    report.push('Instrument selection: flute/organ/bass recordings differ in octave-band spectrum');

    // ---------------------------------------------------------- Arrangement: tracks, playback, mixdown
    await go('Arrangement');
    const addClip = async (index, lane, start) => {
      await page.getByLabel('Source audio').selectOption({index});
      await page.getByLabel('Target track').selectOption(String(lane));
      await page.getByRole('button', {name: 'Add clip'}).click();
      await page.getByLabel('Start (s)').fill(String(start));
      await page.getByLabel('Trim duration').fill('4');
    };
    await addClip(1, 0, 0);
    await addClip(2, 1, 1);
    await page.getByLabel('Audio 02 pan').fill('-1');
    await record('Recorder · Arrangement playback', async () => {
      await page.getByRole('button', {name: 'Play arrangement'}).click();
      await page.getByText('● PLAYING', {exact: true}).waitFor();
      await page.waitForTimeout(1500);
      await page.getByRole('button', {name: '■ Stop', exact: true}).click();
    });
    async function mixdown() {
      const download = page.waitForEvent('download');
      await page.getByRole('button', {name: '↓ Export mixdown WAV'}).click();
      return readWav(await readFile(await (await download).path()));
    }
    const region = (wav, from, to) => wav.channels.map(c => rmsDb(c, Math.floor(from * wav.rate), Math.floor(to * wav.rate)));
    const full = await mixdown();
    assert.equal(full.rate, 44100);
    assert(Math.abs(full.duration - 5.25) < .05, 'mixdown length ' + full.duration);
    const [tailL, tailR] = region(full, 4.1, 4.9); // only the hard-left clip sounds here
    assert(tailL > -45 && tailR < tailL - 30, `pan not applied: L ${tailL} R ${tailR}`);
    await page.getByRole('status').getByText(/Mixdown exported/).waitFor();
    await page.getByRole('button', {name: 'Mute Audio 02'}).click();
    const muted = await mixdown();
    assert(Math.max(...region(muted, 4.1, 4.9)) < -80, 'muted track leaked into mixdown');
    await page.getByRole('button', {name: 'Mute Audio 02'}).click();
    await page.getByRole('button', {name: 'Solo Audio 02'}).click();
    const solo = await mixdown();
    assert(Math.max(...region(solo, .1, .9)) < -80, 'solo did not silence other tracks');
    assert(Math.max(...region(solo, 1.5, 3.5)) > -45, 'soloed track missing');
    await page.getByRole('button', {name: 'Solo Audio 02'}).click();
    for (const lane of ['Audio 01', 'Audio 02']) await page.getByRole('button', {name: 'Mute ' + lane}).click();
    await page.getByRole('button', {name: '↓ Export mixdown WAV'}).click();
    await page.getByRole('status').getByText(/silent/).waitFor();
    report.push(`Mixdown: ${full.duration.toFixed(2)}s stereo · pan, mute, solo verified in rendered audio`);
    await page.getByLabel('Project name').fill('QA session');
    await page.getByRole('button', {name: 'Save project'}).click();
    await page.reload();
    await go('Arrangement');
    await page.getByLabel('Open project').selectOption('QA session');
    assert.equal(await page.getByLabel('Audio 02 pan').inputValue(), '-1');
    assert.equal(await page.getByRole('button', {name: 'Mute Audio 01'}).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.arrangement-lane .clip').count(), 2);

    // ---------------------------------------------------------- Visualizer: audio-reactive, effects
    await go('Visualizer');
    await page.getByLabel('Select library track').selectOption({index: 1});
    await page.getByText('Sound shaping · Effects rack').click();
    await page.locator('.viz-effects input[type=range]').nth(5).fill('0.3'); // reverb
    await page.getByRole('button', {name: 'Play', exact: true}).click();
    await page.getByText('● LIVE SIGNAL').waitFor();
    await page.waitForTimeout(700);
    const frames = [];
    for (let i = 0; i < 2; i++) {
      frames.push(await page.locator('.viz-stage canvas').evaluate(c => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let lit = 0, sum = 0;
        for (let i = 0; i < d.length; i += 16) { const v = d[i] + d[i + 1] + d[i + 2]; if (v > 200) lit++; sum += v; }
        return {lit, sum};
      }));
      await page.waitForTimeout(250);
    }
    assert(frames[0].lit > 200, 'spectrum shows no signal');
    assert.notEqual(frames[0].sum, frames[1].sum, 'visualization is static');
    await page.getByRole('button', {name: 'Pause', exact: true}).click();
    report.push('Visualizer: canvas reacts to live analyser data with effects rack engaged');

    // ---------------------------------------------------------- Silence is reported honestly
    await go('Studio');
    await record('Recorder · nothing playing', async () => { await page.waitForTimeout(1000); }, {expectSilent: true});
    await page.getByRole('button', {name: 'Studio recorder'}).click();
    await recorderPanel.getByText(/silent/).waitFor();

    const contexts = await page.evaluate(() => window.__contexts);
    assert.equal(contexts, 1, 'expected one shared AudioContext, found ' + contexts);
    report.push('Lifecycle: one shared AudioContext across all workspaces in this page session');
    if (errors.length) throw Error(errors.join('\n'));
    console.log(report.map(line => '  ✓ ' + line).join('\n'));
    console.log(`Audio engine QA passed (${engineName})`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
