import {useEffect, useId, useRef, useState, type CSSProperties} from 'react';
import {disconnect, engine, type EngineState} from './audio/engine';
import {SAMPLED, onSoundBackend, preload, startVoice, type Envelope, type SampledId, type SoundBackend, type Voice} from './audio/voices';

const presets = [
  {name: 'Velvet Keys', tone: 'sine', color: '#bb91ff', desc: 'Soft, rounded fundamentals', attack: .025, release: .65},
  {name: 'Glass Bell', tone: 'triangle', color: '#59e4db', desc: 'Bright, delicate overtones', attack: .01, release: 1.1},
  {name: 'Retro Lead', tone: 'square', color: '#fcb56e', desc: 'Bold, hollow harmonics', attack: .035, release: .4},
  {name: 'Pulse Synth', tone: 'sawtooth', color: '#f58bb7', desc: 'Sharp, harmonically rich', attack: .045, release: .55},
] as const;
const sampledColors = ['#9ec5ff', '#8ee3c8', '#f2c27d', '#f3a0c4', '#c3a5ff', '#7fd0f0', '#b8e986', '#ffb38a', '#e59cff', '#8fb6ff'];

const notes = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const whites = [0, 2, 4, 5, 7, 9, 11];
const blacks = [1, 3, 6, 8, 10];
const waves = {
  sine: 'M0 30 C15 30 15 9 30 9 S45 30 60 30 S75 51 90 51 S105 30 120 30 S135 9 150 9 S165 30 180 30 S195 51 210 51 S225 30 240 30',
  triangle: 'M0 30 L30 9 90 51 150 9 210 51 240 30',
  square: 'M0 11 H60 V49 H120 V11 H180 V49 H240',
  sawtooth: 'M0 49 L60 11 V49 L120 11 V49 L180 11 V49 L240 11',
};
type Sound = {kind: 'prism'; index: number} | {kind: 'sampled'; id: SampledId};
type Active = {id: number; pitch: number; name: string};
const presetEnvelope = (p: typeof presets[number]): Envelope => ({attack: p.attack, decay: p.release * .7, sustain: .45, release: p.release * .6});

function Dial({label, min, max, step = 1, value, display, onChange}: {
  label: string; min: number; max: number; step?: number; value: number; display: string; onChange: (value: number) => void;
}) {
  const id = useId();
  const sweep = 270 * (value - min) / (max - min);
  return <div className="synth-dial">
    <label htmlFor={id}>{label}</label>
    <div className="synth-dial-control" style={{'--sweep': sweep + 'deg'} as CSSProperties}>
      <span className="synth-dial-cap" aria-hidden="true"><i/></span>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={display}
        onChange={event => onChange(+event.target.value)}/>
    </div>
    <span className="synth-dial-value">{display}</span>
  </div>;
}

function EnvelopeGraph({env, color}: {env: Envelope; color: string}) {
  const hold = .5;
  const total = env.attack + env.decay + hold + env.release;
  const x = (t: number) => 4 + t / total * 232;
  const y = (level: number) => 56 - level * 50;
  const path = `M${x(0)} ${y(0)} L${x(env.attack)} ${y(1)} L${x(env.attack + env.decay)} ${y(env.sustain)} L${x(env.attack + env.decay + hold)} ${y(env.sustain)} L${x(total)} ${y(0)}`;
  return <svg className="adsr-graph" viewBox="0 0 240 60" role="img" aria-label={`Envelope: attack ${env.attack}s, decay ${env.decay}s, sustain ${Math.round(env.sustain * 100)}%, release ${env.release}s`}>
    <path d="M4 56H236" stroke="currentColor" opacity=".25"/>
    <path d={path} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke"/>
  </svg>;
}

export default function Instruments() {
  const [sound, setSound] = useState<Sound>({kind: 'prism', index: 0});
  const [octave, setOctave] = useState(4);
  const [volume, setVolume] = useState(.6);
  const [cutoff, setCutoff] = useState(5000);
  const [resonance, setResonance] = useState(.7);
  const [velocity, setVelocity] = useState(100);
  const [envelope, setEnvelope] = useState<Envelope>(presetEnvelope(presets[0]));
  const [nativeEnvelope, setNativeEnvelope] = useState(true);
  const [hold, setHold] = useState(false);
  const [voices, setVoices] = useState<Active[]>([]);
  const [engineState, setEngineState] = useState<EngineState>(engine.state);
  const [backend, setBackend] = useState<SoundBackend>('unknown');
  const [error, setError] = useState('');
  const analyser = useRef<AnalyserNode | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const serial = useRef(0);
  const mounted = useRef(true);
  const live = useRef(new Map<string, Voice>());
  const down = useRef(new Set<string>());
  const held = useRef<Voice[]>([]);
  const holdRef = useRef(false);
  const prism = sound.kind === 'prism' ? presets[sound.index] : null;
  const sampledIndex = sound.kind === 'sampled' ? SAMPLED.findIndex(s => s.id === sound.id) : -1;
  const label = prism ? prism.name : SAMPLED[sampledIndex].label;
  const color = prism ? prism.color : sampledColors[sampledIndex];
  const usesNative = sound.kind === 'sampled' && nativeEnvelope;
  const sounding = voices.length > 0 && engineState === 'running';
  const latest = voices.at(-1);

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = engine.subscribe(setEngineState);
    const offBackend = onSoundBackend(setBackend);
    const voicesNow = live.current;
    return () => {
      mounted.current = false;
      unsubscribe();
      offBackend();
      voicesNow.forEach(v => v.stop());
      held.current.forEach(v => v.stop());
      disconnect(analyser.current);
    };
  }, []);

  useEffect(() => {
    if (sound.kind === 'sampled' && engine.created) void preload(engine.context(), sound.id, octave * 12 + 12, octave * 12 + 23);
  }, [sound, octave]);

  useEffect(() => {
    const element = canvas.current;
    const graphics = element?.getContext('2d');
    if (!element || !graphics) return;
    const {width, height} = element;
    graphics.clearRect(0, 0, width, height);
    if (!sounding) return;
    const samples = new Float32Array(512);
    let frame = 0;
    function draw() {
      if (!graphics || !analyser.current) return;
      analyser.current.getFloatTimeDomainData(samples);
      graphics.clearRect(0, 0, width, height);
      graphics.strokeStyle = color;
      graphics.lineWidth = 2.5;
      graphics.beginPath();
      samples.forEach((sample, index) => {
        const x = index / (samples.length - 1) * width;
        const y = (1 - sample * 2.5) * height / 2;
        if (index === 0) graphics.moveTo(x, y);
        else graphics.lineTo(x, y);
      });
      graphics.stroke();
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [sounding, color]);

  function choose(next: Sound) {
    setSound(next);
    if (next.kind === 'prism') setEnvelope(presetEnvelope(presets[next.index]));
  }

  async function press(key: string, note: number) {
    if (down.current.has(key)) return;
    down.current.add(key);
    try {
      const audio = await engine.resume();
      if (!mounted.current) return;
      if (!analyser.current) {
        analyser.current = audio.createAnalyser();
        analyser.current.fftSize = 512;
        analyser.current.connect(engine.bus('instruments'));
      }
      const pitch = (octave + 1) * 12 + note;
      const voice = startVoice(audio, {
        source: prism ? prism.tone : (sound as {id: SampledId}).id, pitch, velocity, destination: analyser.current,
        envelope: usesNative ? undefined : envelope, cutoff, resonance, level: volume,
      });
      live.current.set(key, voice);
      if (!down.current.has(key)) lift(key, true); // key already lifted while the engine resumed
      const entry = {id: ++serial.current, pitch, name: notes[note] + octave};
      setVoices(active => [...active, entry]);
      void voice.done.then(() => { if (mounted.current) setVoices(active => active.filter(item => item.id !== entry.id)); });
      setError('');
    } catch (cause) {
      down.current.delete(key);
      if (mounted.current) setError(String(cause));
    }
  }

  function lift(key: string, pending = false) {
    if (!pending) down.current.delete(key);
    const voice = live.current.get(key);
    if (!voice) return;
    live.current.delete(key);
    if (holdRef.current) held.current.push(voice);
    else voice.release();
  }

  function toggleHold() {
    const next = !holdRef.current;
    holdRef.current = next;
    setHold(next);
    if (!next) { held.current.forEach(v => v.release()); held.current = []; }
  }

  const engineLabel = error ? 'Audio unavailable' : engineState === 'running' ? 'Audio engine running'
    : engineState === 'idle' ? 'Audio engine on standby' : engineState === 'unsupported' ? 'Web Audio unsupported' : 'Audio engine paused';
  const sourceLabel = prism ? `${prism.tone} oscillator` : backend === 'soundfont' ? 'SoundFont sample · GeneralUser GS'
    : backend === 'synth' ? 'Engine-synthesized sample' : backend === 'offline' ? 'Backend offline · oscillator fallback' : 'Sampled instrument';
  const setEnv = (key: keyof Envelope) => (value: number) => setEnvelope(old => ({...old, [key]: value}));

  return <section className="instrument-lab" style={{'--voice': color} as CSSProperties}>
    <header className="synth-lab-header">
      <div>
        <h2>Instrument Lab</h2>
        <p>Explore sound. Shape your signature.</p>
      </div>
      <svg viewBox="0 0 240 60" aria-hidden="true"><path d={waves.sine} fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
      <span className="synth-engine" data-running={engineState === 'running' && !error} role="status">{engineLabel}</span>
    </header>

    <section aria-labelledby="synth-collection">
      <h3 id="synth-collection">Sound collection</h3>
      <div className="synth-presets">
        {presets.map((item, i) => <button key={item.name} className="synth-preset"
          aria-pressed={sound.kind === 'prism' && sound.index === i} style={{'--tone': item.color} as CSSProperties} onClick={() => choose({kind: 'prism', index: i})}>
          <svg viewBox="0 0 240 60" aria-hidden="true" preserveAspectRatio="none">
            <path d="M0 30H240" stroke="currentColor" opacity=".2"/>
            <path className="synth-preset-trace" d={waves[item.tone]} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
          </svg>
          <span className="synth-preset-name">{item.name}<i aria-hidden="true"/></span>
          <span className="synth-preset-type">{item.tone}</span>
          <small>{item.desc}</small>
        </button>)}
      </div>
      <h3 className="sampled-heading">Sampled instruments <small>Rendered by the studio sound engine · same voices as exported audio</small></h3>
      <div className="sampled-grid">
        {SAMPLED.map((item, i) => <button key={item.id} aria-pressed={sound.kind === 'sampled' && sound.id === item.id}
          style={{'--tone': sampledColors[i]} as CSSProperties} onClick={() => choose({kind: 'sampled', id: item.id})}>
          <b aria-hidden="true">{item.icon}</b>{item.label}
        </button>)}
      </div>
    </section>

    <div className="synth-deck">
      <section className="synth-module inst-monitor" aria-labelledby="synth-scope">
        <header className="synth-module-heading">
          <div><h3 id="synth-scope">Oscilloscope</h3><small>{label} · {sourceLabel}</small></div>
          <span className="synth-signal">{sounding ? latest?.name : 'Standby'}</span>
        </header>
        <div className="synth-scope">
          <canvas ref={canvas} width="1000" height="280" role="img" aria-label="Live Web Audio waveform"/>
          {!sounding && <span>Play a note to view the signal</span>}
        </div>
      </section>

      <section className="synth-module synth-parameters" aria-labelledby="synth-controls">
        <header className="synth-module-heading"><div><h3 id="synth-controls">Voice controls</h3><small>Apply to newly played notes</small></div></header>
        <div className="synth-dials">
          <Dial label="Output level" min={0} max={1} step={.01} value={volume} display={Math.round(volume * 100) + '%'} onChange={setVolume}/>
          <Dial label="Low-pass filter" min={200} max={10000} step={100} value={cutoff} display={cutoff + ' Hz'} onChange={setCutoff}/>
          <Dial label="Octave" min={1} max={7} value={octave} display={String(octave)} onChange={setOctave}/>
          <Dial label="Resonance" min={.5} max={15} step={.1} value={resonance} display={'Q ' + resonance.toFixed(1)} onChange={setResonance}/>
          <Dial label="Velocity" min={1} max={127} value={velocity} display={String(velocity)} onChange={setVelocity}/>
          <div className="synth-dial synth-hold">
            <span>Sustain pedal</span>
            <button aria-pressed={hold} onClick={toggleHold}>{hold ? 'Held' : 'Off'}</button>
            <span className="synth-dial-value">{hold ? 'Notes ring on' : 'Release on lift'}</span>
          </div>
        </div>
      </section>
    </div>

    <section className="synth-module synth-envelope" aria-labelledby="synth-adsr">
      <header className="synth-module-heading">
        <div><h3 id="synth-adsr">Envelope · ADSR</h3><small>{usesNative ? 'Using the instrument’s recorded envelope' : 'Shapes each note’s amplitude over time'}</small></div>
        {sound.kind === 'sampled' && <label className="composer-check"><input type="checkbox" checked={nativeEnvelope} onChange={e => setNativeEnvelope(e.target.checked)}/> Natural envelope</label>}
      </header>
      <div className="adsr-row" aria-disabled={usesNative}>
        <EnvelopeGraph env={envelope} color={color}/>
        <div className="synth-dials adsr-dials">
          <Dial label="Attack" min={.002} max={2} step={.002} value={envelope.attack} display={envelope.attack.toFixed(3) + ' s'} onChange={setEnv('attack')}/>
          <Dial label="Decay" min={.01} max={3} step={.01} value={envelope.decay} display={envelope.decay.toFixed(2) + ' s'} onChange={setEnv('decay')}/>
          <Dial label="Sustain" min={0} max={1} step={.01} value={envelope.sustain} display={Math.round(envelope.sustain * 100) + '%'} onChange={setEnv('sustain')}/>
          <Dial label="Release" min={.02} max={4} step={.01} value={envelope.release} display={envelope.release.toFixed(2) + ' s'} onChange={setEnv('release')}/>
        </div>
      </div>
    </section>

    <section className="synth-module" aria-labelledby="synth-keyboard">
      <header className="synth-module-heading"><h3 id="synth-keyboard">Performance keyboard</h3><small>C{octave}–B{octave} · press and hold</small></header>
      <div className="synth-lab-keys">
        {notes.map((note, i) => {
          const white = whites.includes(i);
          const position = white ? whites.indexOf(i) : blacks.indexOf(i) + (i < 5 ? 1 : 2);
          const active = voices.some(voice => voice.pitch === (octave + 1) * 12 + i);
          const key = 'k' + i;
          return <button key={note} aria-label={note + octave} data-active={active}
            className={white ? 'synth-key-natural' : 'synth-key-sharp'}
            style={{'--key-position': position} as CSSProperties}
            onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); void press(key, i); }}
            onPointerUp={() => lift(key)} onPointerCancel={() => lift(key)} onLostPointerCapture={() => lift(key)}
            onClick={event => {
              if (event.detail !== 0) return; // pointer presses are handled above; this is keyboard activation
              void press(key, i).then(() => setTimeout(() => lift(key), 400));
            }}>
            {note}<small>{octave}</small>
          </button>;
        })}
      </div>
    </section>
    {error && <p role="alert">{error}</p>}
  </section>;
}
