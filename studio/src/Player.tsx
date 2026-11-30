import {useEffect, useRef, useState, type CSSProperties} from 'react';
import {addTrack, load, type SavedTrack} from './Library';
import {disconnect, engine} from './audio/engine';
import {SAMPLED, type SampledId} from './audio/voices';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const KEYS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const GENRES = ['ambient', 'classical', 'electronic', 'jazz', 'cinematic', 'lofi'];
const PROGRESSIONS: Record<string, string> = {
  pop: 'I – V – vi – IV', 'doo-wop': 'I – vi – IV – V', canon: 'Canon · I – V – vi – iii – IV – I – IV – V',
  jazz: 'ii7 – V7 – Imaj7 – vi7', blues: '12-bar blues', epic: 'i – VI – III – VII',
  andalusian: 'i – VII – VI – V', melancholy: 'vi – IV – I – V',
};
const STRUCTURES: Record<string, string> = {loop: 'Loop · 8 bars', short: 'Short song · 18 bars', standard: 'Full song · 52 bars'};
const SECTION_COLORS: Record<string, string> = {intro: '#83aefa', verse: '#59dce6', chorus: '#f08bb1', bridge: '#edbb78', outro: '#b49af4'};

type Envelope = {attack: number; decay: number; sustain: number; release: number};

export default function Player({bpm, temperature, standalone = false, onBpm, onTemperature}: {
  bpm: number; temperature: number; standalone?: boolean; onBpm?: (v: number) => void; onTemperature?: (v: number) => void;
}) {
  const [track, setTrack] = useState<SavedTrack | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [length, setLength] = useState(128);
  const [instrument, setInstrument] = useState<SampledId>('piano');
  const [root, setRoot] = useState(0);
  const [scale, setScale] = useState('chromatic');
  const [genre, setGenre] = useState('');
  const [seed, setSeed] = useState(42);
  const [ready, setReady] = useState(false);
  const [soundfont, setSoundfont] = useState<string | null>(null);
  // Composition
  const [mode, setMode] = useState<'song' | 'melody'>('song');
  const [structure, setStructure] = useState('short');
  const [progression, setProgression] = useState('pop');
  const [custom, setCustom] = useState('');
  const [harmony, setHarmony] = useState('thirds');
  const [bassStyle, setBassStyle] = useState('root-fifth');
  const [drumStyle, setDrumStyle] = useState('pop');
  const [chordStyle, setChordStyle] = useState('auto');
  const [fills, setFills] = useState(true);
  const [variation, setVariation] = useState(.5);
  const [chordInstrument, setChordInstrument] = useState<SampledId>('strings');
  const [bassInstrument, setBassInstrument] = useState<SampledId>('bass');
  // Sound engine
  const [backend, setBackend] = useState('auto');
  const [customEnvelope, setCustomEnvelope] = useState(false);
  const [envelope, setEnvelope] = useState<Envelope>({attack: .01, decay: .4, sustain: .7, release: .5});
  const [velocity, setVelocity] = useState(1);
  const [cutoff, setCutoff] = useState(20000);
  const [resonance, setResonance] = useState(.7);
  const [reverb, setReverb] = useState(.18);
  const [width, setWidth] = useState(1);
  const [pedal, setPedal] = useState(true);
  // Transport
  const [position, setPosition] = useState(0);
  const [volume, setVolume] = useState(.8);
  const [loop, setLoop] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const analyser = useRef<AnalyserNode | null>(null);

  useEffect(() => {
    fetch(BASE + '/health').then(r => r.json()).then(x => {
      setReady(Boolean(x.conditioned_ready));
      setSoundfont(x.sound_engine?.soundfont ?? null);
    }).catch(() => setReady(false));
  }, []);

  useEffect(() => () => {
    engine.release('composer');
    disconnect(analyser.current);
  }, []);

  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const c = canvas.current, a = analyser.current;
      if (c && a) {
        const g = c.getContext('2d');
        if (g) {
          const bins = new Uint8Array(a.frequencyBinCount);
          a.getByteFrequencyData(bins);
          g.clearRect(0, 0, c.width, c.height);
          for (let i = 0; i < 64; i++) {
            const h = bins[i] / 255 * c.height * .9;
            g.fillStyle = 'hsl(' + (180 + i * 3) + ' 90% 65%)';
            g.shadowColor = g.fillStyle;
            g.shadowBlur = 5;
            g.fillRect(i * c.width / 64, (c.height - h) / 2, c.width / 64 - 2, h);
          }
          g.shadowBlur = 0;
        }
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, []);

  async function generate() {
    setBusy(true);
    setError('');
    audio.current?.pause();
    try {
      const body = {
        bpm, temperature, length, root, scale, seed, genre: genre || null, instrument, mode,
        structure, progression, custom_progression: custom.trim() || null, harmony, bass_style: bassStyle,
        drum_style: drumStyle, chord_style: chordStyle, drum_fills: fills, rhythm_variation: variation,
        chord_instrument: chordInstrument, bass_instrument: bassInstrument, backend,
        envelope: customEnvelope ? envelope : null, velocity, filter_cutoff: cutoff, filter_resonance: resonance,
        reverb, stereo_width: width, sustain_pedal: pedal,
      };
      const res = await fetch(BASE + '/generate', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      if (!res.ok) {
        const detail = await res.json().catch(() => null);
        throw Error('Generation failed: ' + res.status + (detail?.detail ? ' · ' + (typeof detail.detail === 'string' ? detail.detail : detail.detail[0]?.msg) : ''));
      }
      const result = await res.json();
      const label = SAMPLED.find(s => s.id === instrument)?.label ?? instrument;
      const saved: SavedTrack = {
        ...result, name: (mode === 'song' ? 'Song ' : 'Composition ') + new Date().toLocaleString(),
        created: new Date().toISOString(), favorite: false, bpm, temperature,
        genre: (genre ? 'Genre LSTM · ' + genre : 'Original LSTM') + ' · ' + label,
      };
      setTrack(saved);
      setPosition(0);
      setPlaying(false);
      try { addTrack(saved); } catch { setError('Track generated but library storage is unavailable.'); }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    try {
      if (!audio.current) return;
      const ctx = await engine.resume();
      if (!analyser.current) {
        analyser.current = ctx.createAnalyser();
        analyser.current.fftSize = 256;
        analyser.current.connect(engine.bus('composer'));
        engine.connectMedia(audio.current, analyser.current);
      }
      engine.claim('composer', () => audio.current?.pause());
    } catch (e) {
      setError(String(e));
    }
  }

  async function toggle() {
    const a = audio.current;
    if (!a) return;
    if (!a.paused) { a.pause(); return; }
    await connect();
    await a.play().catch(e => setError(String(e)));
  }

  const env = (key: keyof Envelope, value: number) => setEnvelope(old => ({...old, [key]: value}));
  const total = track?.duration || 1;
  const instrumentOptions = SAMPLED.map(item => <option key={item.id} value={item.id}>{item.label}</option>);

  if (!standalone) return <section className="engine-panel">
    <button className="generate-button" disabled={busy} onClick={generate}>{busy ? 'Composing…' : 'Generate AI music'}</button>
    {error && <p role="alert">{error}</p>}
  </section>;

  return <section className={'composer-lab composer-premium ' + (busy ? 'generating ' : '') + (playing ? 'performing' : '')}>
    <div className="composer-banner"><div>
      <h2>AI Composer</h2>
      <p>Generate an AI melody with the trained LSTM, then arrange it into a full multi-track song.</p>
      <div className="composer-tags">
        <span>{genre || 'Original LSTM'}</span>
        <span>{mode === 'song' ? 'Full song · rule-based accompaniment' : 'Melody only'}</span>
        <span>{busy ? '● Generating' : track ? '● Composition ready' : '○ Ready to compose'}</span>
      </div>
    </div></div>

    <div className="composer-grid">
      <div className="composer-panel">
        <h3>Generation controls</h3>
        <div className="composer-mode" role="group" aria-label="Composition mode">
          <button aria-pressed={mode === 'song'} onClick={() => setMode('song')}><b>Full song</b><small>AI melody + chords, bass, drums</small></button>
          <button aria-pressed={mode === 'melody'} onClick={() => setMode('melody')}><b>Melody only</b><small>Original single-voice output</small></button>
        </div>
        <div className="composer-tempo">
          <label>Tempo <strong>{bpm} BPM</strong><input type="range" min="30" max="240" value={bpm} onChange={e => onBpm?.(+e.target.value)}/></label>
          <label>Creativity <strong>{temperature.toFixed(1)}</strong><input type="range" min=".1" max="2" step=".1" value={temperature} onChange={e => onTemperature?.(+e.target.value)}/></label>
        </div>
        <h4>Creative direction</h4>
        <div className="mood-cards">
          {([{n: 'Dreamy', s: 'pentatonic', l: 192, p: 'synth_pad'}, {n: 'Energetic', s: 'major', l: 128, p: 'synth_lead'},
            {n: 'Cinematic', s: 'minor', l: 256, p: 'violin'}, {n: 'Warm', s: 'major', l: 96, p: 'electric_piano'}] as const).map(x =>
            <button key={x.n} aria-pressed={scale === x.s && length === x.l && instrument === x.p}
              onClick={() => { setScale(x.s); setLength(x.l); setInstrument(x.p); }}>
              <span>{({Dreamy: '☾', Energetic: 'ϟ', Cinematic: '✧', Warm: '☀'} as Record<string, string>)[x.n]}</span>
              <b>{x.n}</b><small>{x.s} · {x.l} steps</small>
            </button>)}
        </div>
        <p className="composer-note">Presets configure musical parameters, not learned moods.</p>
        <h4>Lead instrument</h4>
        <div className="composer-instruments composer-instruments-all">
          {SAMPLED.map(x => <button key={x.id} aria-pressed={instrument === x.id} onClick={() => setInstrument(x.id)}><b aria-hidden="true">{x.icon}</b>{x.label}</button>)}
        </div>
        <div className="composer-fields">
          {mode === 'melody' && <label>Sequence steps <strong>{length}</strong><input type="range" min="16" max="512" step="16" value={length} onChange={e => setLength(+e.target.value)}/></label>}
          <label>Musical key<select value={root} onChange={e => setRoot(+e.target.value)}>{KEYS.map((n, i) => <option key={n} value={i}>{n}</option>)}</select></label>
          <label>Scale<select value={scale} onChange={e => setScale(e.target.value)}>{['chromatic', 'major', 'minor', 'pentatonic'].map(s => <option key={s}>{s}</option>)}</select></label>
          <label>Random seed<input type="number" min="0" max="2147483647" value={seed} onChange={e => setSeed(Math.max(0, Math.min(2147483647, Math.round(+e.target.value))))}/></label>
        </div>
        <button onClick={() => setSeed(Math.floor(Math.random() * 2147483647))}>↻ Random seed</button>
        <small className="composer-seed-note">Same seed and settings reproduce the same MIDI and audio.</small>
        <label>Generation model<select disabled={!ready} value={genre} onChange={e => setGenre(e.target.value)}><option value="">Original LSTM</option>{GENRES.map(g => <option key={g}>{g}</option>)}</select></label>
        <p>{ready ? 'Genre checkpoint available.' : 'Genre model requires labelled MIDI training.'}</p>

        {mode === 'song' && <details className="composer-section" open>
          <summary>Song arrangement <span className="prov-badge rule">Rule-based</span></summary>
          <div className="composer-fields">
            <label>Structure<select aria-label="Song structure" value={structure} onChange={e => setStructure(e.target.value)}>{Object.entries(STRUCTURES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Chord progression<select aria-label="Chord progression" value={progression} onChange={e => setProgression(e.target.value)}>{Object.entries(PROGRESSIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label>Custom progression<input aria-label="Custom progression" placeholder="e.g. I vi ii7 V7" value={custom} maxLength={120} onChange={e => setCustom(e.target.value)}/></label>
            <label>Harmony voice<select aria-label="Harmony voice" value={harmony} onChange={e => setHarmony(e.target.value)}><option value="none">None</option><option value="thirds">Thirds below</option><option value="sixths">Sixths below</option></select></label>
            <label>Chord style<select aria-label="Chord style" value={chordStyle} onChange={e => setChordStyle(e.target.value)}>{['auto', 'sustain', 'pulse', 'arpeggio'].map(s => <option key={s}>{s}</option>)}</select></label>
            <label>Chord instrument<select aria-label="Chord instrument" value={chordInstrument} onChange={e => setChordInstrument(e.target.value as SampledId)}>{instrumentOptions}</select></label>
            <label>Bassline<select aria-label="Bassline" value={bassStyle} onChange={e => setBassStyle(e.target.value)}>{['none', 'root', 'root-fifth', 'walking', 'octave'].map(s => <option key={s}>{s}</option>)}</select></label>
            <label>Bass instrument<select aria-label="Bass instrument" value={bassInstrument} onChange={e => setBassInstrument(e.target.value as SampledId)}>{instrumentOptions}</select></label>
            <label>Drums<select aria-label="Drum style" value={drumStyle} onChange={e => setDrumStyle(e.target.value)}>{['none', 'pop', 'rock', 'hiphop', 'house', 'ballad', 'jazz'].map(s => <option key={s}>{s}</option>)}</select></label>
            <label>Rhythmic variation <strong>{Math.round(variation * 100)}%</strong><input type="range" min="0" max="1" step=".05" value={variation} onChange={e => setVariation(+e.target.value)}/></label>
            <label className="composer-check"><input type="checkbox" checked={fills} onChange={e => setFills(e.target.checked)}/> Drum fills at section ends</label>
          </div>
        </details>}

        <details className="composer-section">
          <summary>Sound engine · {soundfont ? 'SoundFont samples' : 'built-in synthesis'}</summary>
          <div className="composer-fields">
            <label>Renderer<select aria-label="Renderer" value={backend} onChange={e => setBackend(e.target.value)}>
              <option value="auto">Auto ({soundfont ?? 'synthesized instruments'})</option>
              <option value="soundfont" disabled={!soundfont}>SoundFont samples</option>
              <option value="synth">Built-in synthesizer</option>
            </select></label>
            <label>Velocity <strong>{Math.round(velocity * 100)}%</strong><input type="range" min=".3" max="1.5" step=".05" value={velocity} onChange={e => setVelocity(+e.target.value)}/></label>
            <label>Filter cutoff <strong>{cutoff >= 20000 ? 'Open' : cutoff + ' Hz'}</strong><input aria-label="Filter cutoff" type="range" min="300" max="20000" step="100" value={cutoff} onChange={e => setCutoff(+e.target.value)}/></label>
            <label>Resonance <strong>{resonance.toFixed(1)}</strong><input type="range" min=".5" max="8" step=".1" value={resonance} onChange={e => setResonance(+e.target.value)}/></label>
            <label>Reverb <strong>{Math.round(reverb * 100)}%</strong><input type="range" min="0" max="1" step=".01" value={reverb} onChange={e => setReverb(+e.target.value)}/></label>
            <label>Stereo width <strong>{Math.round(width * 100)}%</strong><input type="range" min="0" max="1.5" step=".05" value={width} onChange={e => setWidth(+e.target.value)}/></label>
            <label className="composer-check"><input type="checkbox" checked={pedal} onChange={e => setPedal(e.target.checked)}/> Sustain pedal (piano, e-piano, guitar chords)</label>
            <label className="composer-check"><input type="checkbox" checked={customEnvelope} onChange={e => setCustomEnvelope(e.target.checked)}/> Custom ADSR envelope</label>
            {customEnvelope && (['attack', 'decay', 'sustain', 'release'] as const).map(k =>
              <label key={k}>{k[0].toUpperCase() + k.slice(1)} <strong>{k === 'sustain' ? Math.round(envelope[k] * 100) + '%' : envelope[k].toFixed(2) + 's'}</strong>
                <input aria-label={'Envelope ' + k} type="range" min={k === 'sustain' ? 0 : .005} max={k === 'sustain' ? 1 : k === 'attack' ? 2 : 4} step=".005" value={envelope[k]} onChange={e => env(k, +e.target.value)}/>
              </label>)}
          </div>
        </details>
        <button className="composer-generate" disabled={busy} onClick={generate}>{busy ? '◌ Composing…' : '✧ Generate AI music'}</button>
        {error && <p role="alert">{error}</p>}
      </div>

      <div className="composer-panel composer-output">
        <h3>Audio output</h3>
        <strong>{track ? 'Your generated composition' : 'Your next melody awaits'}</strong>
        <p>{track ? `Stereo 44.1 kHz WAV · ${track.engine?.backend === 'soundfont' ? 'SoundFont: ' + track.engine.soundfont : 'built-in synthesized instruments'} · saved to library when storage is available` : 'Choose your settings and generate a melody.'}</p>
        <small>LIVE FREQUENCY SPECTRUM</small>
        <canvas ref={canvas} width="640" height="100"/>
        <div className="composer-transport">
          <button disabled={!track} onClick={() => void toggle()}>{playing ? 'Ⅱ Pause' : '▶ Play'}</button>
          <button aria-pressed={loop} onClick={() => setLoop(!loop)}>↻ Loop</button>
          <span>{position.toFixed(1)} / {track?.duration.toFixed(1) ?? '0.0'}s</span>
        </div>
        <input aria-label="Playback position" type="range" min="0" max={total} step=".05" value={position} disabled={!track}
          onChange={e => { if (audio.current) { audio.current.currentTime = +e.target.value; setPosition(+e.target.value); } }}/>
        <label>Volume <input type="range" min="0" max="1" step=".01" value={volume} onChange={e => { setVolume(+e.target.value); if (audio.current) audio.current.volume = +e.target.value; }}/></label>
        {track?.sections && track.sections.length > 0 && <div className="song-map" role="group" aria-label="Song sections timeline">
          {track.sections.map((s, i) => <span key={i} title={s.name + ' · ' + s.bars + ' bars'}
            className={position >= s.start && position < s.end ? 'current' : ''}
            style={{flexGrow: s.end - s.start, '--section': SECTION_COLORS[s.name] ?? '#888'} as CSSProperties}>{s.name}</span>)}
        </div>}
        {track?.chords && track.chords.length > 0 && <div className="chord-strip" role="group" aria-label="Chords by bar">
          {track.chords.map(c => <span key={c.bar} className={position >= c.time && position < c.time + 240 / track.bpm ? 'current' : ''}>{c.name}</span>)}
        </div>}
        {track?.tracks && <ul className="provenance-list" aria-label="Track provenance">
          {track.tracks.map(t => <li key={t.name}>
            <span className={'prov-badge ' + (t.source === 'neural' ? 'ai' : 'rule')}>{t.source === 'neural' ? 'AI · trained LSTM' : 'Rule-based'}</span>
            <b>{t.role}</b><small>{t.is_drum ? 'Drum kit' : SAMPLED.find(s => s.id === t.instrument)?.label ?? t.instrument} · {t.notes} notes</small>
          </li>)}
          {track.max_polyphony !== undefined && <li><small>Up to {track.max_polyphony} simultaneous pitched notes</small></li>}
        </ul>}
        <audio ref={audio} crossOrigin="anonymous" src={track ? BASE + track.wav : undefined} loop={loop}
          onLoadedMetadata={() => { if (audio.current) audio.current.volume = volume; }}
          onTimeUpdate={() => setPosition(audio.current?.currentTime || 0)}
          onPlay={() => { setPlaying(true); void connect(); }} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}/>
        {track && <div className="composer-downloads"><a href={BASE + track.wav} download>↓ WAV audio</a><a href={BASE + track.midi} download>↓ MIDI file</a></div>}
      </div>
    </div>
    <details className="composer-history"><summary>Recent generations</summary>
      {load().length ? load().slice(0, 5).map(t => <p key={t.id}><a href={BASE + t.wav}>{t.name}</a> · {t.bpm} BPM · {t.duration.toFixed(1)}s</p>) : <p>Your generated compositions will appear here.</p>}
    </details>
    <small>Only the lead melody comes from the trained LSTM. Song structure, chords, harmony, bass, drums and rhythmic variation are deterministic rules. The selected instruments are rendered into the WAV audio.</small>
  </section>;
}
