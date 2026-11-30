import {useEffect, useId, useRef, useState, type CSSProperties} from 'react';

const presets = [
  {name: 'Velvet Keys', tone: 'sine', color: '#bb91ff', desc: 'Soft, rounded fundamentals', attack: .025, release: .65},
  {name: 'Glass Bell', tone: 'triangle', color: '#59e4db', desc: 'Bright, delicate overtones', attack: .01, release: 1.1},
  {name: 'Retro Lead', tone: 'square', color: '#fcb56e', desc: 'Bold, hollow harmonics', attack: .035, release: .4},
  {name: 'Pulse Synth', tone: 'sawtooth', color: '#f58bb7', desc: 'Sharp, harmonically rich', attack: .045, release: .55},
] as const;

const notes = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'];
const whites = [0, 2, 4, 5, 7, 9, 11];
const blacks = [1, 3, 6, 8, 10];
const waves = {
  sine: 'M0 30 C15 30 15 9 30 9 S45 30 60 30 S75 51 90 51 S105 30 120 30 S135 9 150 9 S165 30 180 30 S195 51 210 51 S225 30 240 30',
  triangle: 'M0 30 L30 9 90 51 150 9 210 51 240 30',
  square: 'M0 11 H60 V49 H120 V11 H180 V49 H240',
  sawtooth: 'M0 49 L60 11 V49 L120 11 V49 L180 11 V49 L240 11',
};
type Voice = {id: number; pitch: number; name: string};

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

export default function Instruments() {
  const [index, setIndex] = useState(0);
  const [octave, setOctave] = useState(4);
  const [volume, setVolume] = useState(.6);
  const [cutoff, setCutoff] = useState(5000);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [engine, setEngine] = useState<AudioContextState | 'idle'>('idle');
  const [error, setError] = useState('');
  const context = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const serial = useRef(0);
  const mounted = useRef(true);
  const preset = presets[index];
  const sounding = voices.length > 0 && engine === 'running';
  const latest = voices.at(-1);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (context.current) {
        context.current.onstatechange = null;
        void context.current.close();
      }
    };
  }, []);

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
      graphics.strokeStyle = preset.color;
      graphics.lineWidth = 2.5;
      graphics.beginPath();
      samples.forEach((sample, index) => {
        const x = index / (samples.length - 1) * width;
        const y = (1 - sample) * height / 2;
        if (index === 0) graphics.moveTo(x, y);
        else graphics.lineTo(x, y);
      });
      graphics.stroke();
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [sounding, preset.color]);

  async function audition(note: number) {
    try {
      const audio = context.current ?? (context.current = new AudioContext());
      audio.onstatechange = () => setEngine(audio.state);
      await audio.resume();
      if (!mounted.current) return;
      setEngine(audio.state);
      if (!analyser.current) {
        analyser.current = audio.createAnalyser();
        analyser.current.fftSize = 512;
        analyser.current.connect(audio.destination);
      }
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const filter = audio.createBiquadFilter();
      oscillator.type = preset.tone;
      oscillator.frequency.value = 261.626 * 2 ** (note / 12 + octave - 4);
      filter.type = 'lowpass';
      filter.frequency.value = cutoff;
      const now = audio.currentTime;
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(.0001, .16 * volume), now + preset.attack);
      gain.gain.exponentialRampToValueAtTime(.0001, now + preset.release);
      oscillator.connect(filter).connect(gain).connect(analyser.current);
      const voice = {id: ++serial.current, pitch: octave * 12 + note, name: notes[note] + octave};
      oscillator.onended = () => {
        oscillator.disconnect();
        filter.disconnect();
        gain.disconnect();
        if (mounted.current) setVoices(active => active.filter(item => item.id !== voice.id));
      };
      oscillator.start();
      oscillator.stop(now + preset.release + .03);
      setVoices(active => [...active, voice]);
      setError('');
    } catch (cause) {
      if (mounted.current) setError(String(cause));
    }
  }

  const engineLabel = error ? 'Audio unavailable' : engine === 'running' ? 'Audio engine running'
    : engine === 'idle' ? 'Audio engine on standby' : 'Audio engine paused';

  return <section className="instrument-lab" style={{'--voice': preset.color} as CSSProperties}>
    <header className="synth-lab-header">
      <div>
        <h2>Instrument Lab</h2>
        <p>Explore sound. Shape your signature.</p>
      </div>
      <svg viewBox="0 0 240 60" aria-hidden="true"><path d={waves.sine} fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
      <span className="synth-engine" data-running={engine === 'running' && !error} role="status">{engineLabel}</span>
    </header>

    <section aria-labelledby="synth-collection">
      <h3 id="synth-collection">Sound collection</h3>
      <div className="synth-presets">
        {presets.map((item, i) => <button key={item.name} className="synth-preset"
          aria-pressed={index === i} style={{'--tone': item.color} as CSSProperties} onClick={() => setIndex(i)}>
          <svg viewBox="0 0 240 60" aria-hidden="true" preserveAspectRatio="none">
            <path d="M0 30H240" stroke="currentColor" opacity=".2"/>
            <path className="synth-preset-trace" d={waves[item.tone]} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
          </svg>
          <span className="synth-preset-name">{item.name}<i aria-hidden="true"/></span>
          <span className="synth-preset-type">{item.tone}</span>
          <small>{item.desc}</small>
        </button>)}
      </div>
    </section>

    <div className="synth-deck">
      <section className="synth-module inst-monitor" aria-labelledby="synth-scope">
        <header className="synth-module-heading">
          <div><h3 id="synth-scope">Oscilloscope</h3><small>{preset.name} · Time domain</small></div>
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
        </div>
      </section>
    </div>

    <section className="synth-module" aria-labelledby="synth-keyboard">
      <header className="synth-module-heading"><h3 id="synth-keyboard">Performance keyboard</h3><small>C{octave}–B{octave}</small></header>
      <div className="synth-lab-keys">
        {notes.map((note, i) => {
          const white = whites.includes(i);
          const position = white ? whites.indexOf(i) : blacks.indexOf(i) + (i < 5 ? 1 : 2);
          const active = voices.some(voice => voice.pitch === octave * 12 + i);
          return <button key={note} aria-label={note + octave} data-active={active}
            className={white ? 'synth-key-natural' : 'synth-key-sharp'}
            style={{'--key-position': position} as CSSProperties} onClick={() => void audition(i)}>
            {note}<small>{octave}</small>
          </button>;
        })}
      </div>
    </section>
    {error && <p role="alert">{error}</p>}
  </section>;
}
