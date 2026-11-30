import {useEffect, useState} from 'react';
import {load} from './Library';

const api = import.meta.env.VITE_API_URL || 'http://localhost:8000';
type Health = {model_ready: boolean; conditioned_ready: boolean};
type Signal = Health | 'checking' | 'unavailable';

const tools = [
  ['AI Composer', 'Generate melodies from musical settings.', 'violet', 'wave'],
  ['Arrangement', 'Sequence audio across four lanes.', 'blue', 'timeline'],
  ['Piano Studio', 'Play, record and export MIDI.', 'pink', 'keys'],
  ['Beat Maker', 'Program a 16-step drum pattern.', 'amber', 'pads'],
  ['Mixer', 'Balance drums and shape the output.', 'cyan', 'faders'],
  ['Instruments', 'Explore and shape synth voices.', 'violet', 'oscillator'],
  ['Music Library', 'Browse and export compositions.', 'pink', 'vinyl'],
  ['Visualizer', 'Explore the spectrum of your audio.', 'cyan', 'spectrum'],
  ['Training', 'Inspect checkpoint and loss history.', 'amber', 'network'],
  ['Analytics', 'Review your composition statistics.', 'blue', 'chart'],
] as const;
type ArtworkKind = typeof tools[number][3];

function wavePath(width: number, center: number, amplitude: number, phase: number) {
  return Array.from({length: 121}, (_, index) => {
    const t = index / 120;
    const envelope = Math.sin(Math.PI * t) ** 1.25;
    const y = center + Math.sin(t * 38 + phase) * Math.cos(t * 12 + phase) * envelope * amplitude;
    return `${index ? 'L' : 'M'}${(t * width).toFixed(1)} ${y.toFixed(1)}`;
  }).join(' ');
}

const heroWaves = [wavePath(640, 115, 60, 0), wavePath(640, 115, 75, 1.8), wavePath(640, 115, 44, 3.4)];
const waveBars = Array.from({length: 42}, (_, index) => 3 + 39 * Math.abs(Math.sin(index * .68) * Math.sin(index * Math.PI / 41)));
const network = [[21, 54], [32, 23, 54, 83], [34, 69]];
const artwork = {
  wave: <>
    <path d="M0 54H300" opacity=".25" stroke="currentColor"/>
    {waveBars.map((height, index) => <path key={index} d={`M${6 + index * 7} ${54 - height}v${height * 2}`} stroke="currentColor" strokeWidth="2" opacity={index % 5 === 0 ? .45 : .9}/>)}
  </>,
  timeline: <>
    {[20, 45, 70].map((y, row) => <g key={y}>
      <rect x="15" y={y} width="270" height="19" rx="2" fill="currentColor" opacity=".09"/>
      <rect x={29 + row * 34} y={y + 2} width={101 - row * 12} height="15" rx="2" fill="currentColor" opacity={.55 - row * .11}/>
      <rect x={159 + row * 23} y={y + 2} width={91 - row * 16} height="15" rx="2" fill="currentColor" opacity=".24"/>
    </g>)}
    <path d="M147 13v83" stroke="#e5f0ff"/>
    <path d="M143 13h8l-4 6z" fill="#e5f0ff"/>
  </>,
  keys: <>
    {Array.from({length: 14}, (_, index) => <rect key={index} x={11 + index * 20} y="21" width="18" height="68" rx="2" fill={index === 8 ? 'currentColor' : '#d9e1eb'} opacity={index === 8 ? .95 : .82}/>)}
    {[1, 2, 4, 5, 6, 8, 9, 11, 12, 13].map(index => <rect key={index} x={4 + index * 20} y="20" width="12" height="43" rx="2" fill="#171b23" stroke="#556170" strokeWidth=".7"/>)}
  </>,
  pads: <>
    {Array.from({length: 28}, (_, index) => {
      const active = [0, 3, 7, 11, 15, 16, 18, 22, 24, 27].includes(index);
      return <rect key={index} x={20 + index % 7 * 38} y={13 + Math.floor(index / 7) * 22} width="31" height="16" rx="3" fill="currentColor" fillOpacity={active ? .75 : .12} stroke="currentColor" strokeOpacity={active ? .85 : .24}/>;
    })}
  </>,
  faders: <>
    {[42, 67, 49, 29, 54, 36, 62].map((y, index) => <g key={index} transform={`translate(${28 + index * 40})`}>
      <path d="M0 16v77M13 16v77" stroke="currentColor" opacity=".22" strokeWidth="3"/>
      <path d={`M13 93V${y - 8}`} stroke="currentColor" opacity=".6" strokeWidth="3" strokeDasharray="3 2"/>
      <rect x="-7" y={y} width="14" height="8" rx="1.5" fill="#bcd0dd"/>
      <path d={`M-5 ${y + 4}H5`} stroke="#394a5d"/>
    </g>)}
  </>,
  oscillator: <>
    <path d="M0 54H300" stroke="currentColor" opacity=".25"/>
    <path d={wavePath(300, 54, 40, .6)} fill="none" stroke="currentColor" strokeWidth="2"/>
    <path d="M10 76L57 29v47l47-47v47l47-47v47l47-47v47l47-47v47l45-47" fill="none" stroke="currentColor" opacity=".32"/>
  </>,
  vinyl: <>
    {[112, 175].map((x, index) => <g key={x} transform={`translate(${x} 54)`} opacity={index ? 1 : .42}>
      <circle r="44" fill="#171b25" stroke="currentColor" strokeOpacity=".6"/>
      {[39, 33, 27, 21].map(radius => <circle key={radius} r={radius} fill="none" stroke="currentColor" strokeOpacity=".43"/>)}
      <circle r="13" fill="currentColor"/>
      <circle r="2" fill="#171b25"/>
    </g>)}
  </>,
  spectrum: <>
    <path d="M6 86H294" stroke="currentColor" opacity=".35"/>
    {waveBars.map((height, index) => <rect key={index} x={5 + index * 7} y={86 - height * 1.65} width="4" height={height * 1.65} fill="currentColor" opacity={.25 + height / 65}/>)}
  </>,
  network: <>
    {network.slice(0, -1).flatMap((column, index) => column.flatMap(y => network[index + 1].map(next => <path key={`${index}-${y}-${next}`} d={`M${56 + index * 94} ${y}L${150 + index * 94} ${next}`} stroke="currentColor" opacity=".35"/>)))}
    {network.flatMap((column, index) => column.map(y => <circle key={`${index}-${y}`} cx={56 + index * 94} cy={y} r="5" fill="currentColor"/>))}
  </>,
  chart: <>
    <path d="M15 79h270M15 59h270M15 39h270M15 19h270" stroke="currentColor" opacity=".2"/>
    {[19, 31, 24, 46, 37, 58, 47, 62].map((height, index) => <rect key={index} x={24 + index * 33} y={85 - height} height={height} width="20" rx="2" fill="currentColor" opacity={.25 + height / 100}/>)}
    <path d="M33 56L66 49L99 54L132 32L165 41L198 23L231 32L264 15" fill="none" stroke="#d2e4ff" strokeWidth="1.8"/>
  </>,
} satisfies Record<ArtworkKind, React.JSX.Element>;

function HeroArt() {
  return <svg className="home-hero-art" viewBox="0 0 640 220" aria-hidden="true">
    <g fill="none" stroke="#7897ba" opacity=".21">
      <path d="M16 52H640M16 115H640M16 178H640" strokeDasharray="3 5"/>
      <path d="M200 0V220M290 0V220M380 0V220M470 0V220M560 0V220"/>
    </g>
    <g className="home-record" transform="translate(462 110)">
      <circle r="98" fill="#151a23" stroke="#657390"/>
      <g className="home-record-spin">
        {[91, 88, 84, 80, 75, 70, 66, 62, 57, 52, 48, 43, 38, 33].map((radius, index) => <circle key={radius} r={radius} fill="none" stroke={index % 3 === 0 ? '#8271ae' : '#4c5267'} opacity={index % 3 === 0 ? .64 : .55}/>)}
        <path d="M-77 -47A90 90 0 0 1 18 -88M67 54A87 87 0 0 1 15 86M-49 31A58 58 0 0 1 -57 12" stroke="#76cdd9" strokeWidth="2" opacity=".52" fill="none"/>
        <circle r="26" fill="#7965a8" stroke="#c2a8fa"/>
        <path d="M-25 0A25 25 0 0 1 25 0Z" fill="#65bec9"/>
        <path d="M-16 10H14" stroke="#d7c9ef" strokeWidth="2"/>
        <circle r="3" fill="#1d2532"/>
      </g>
    </g>
    <g className="home-wave-motion" fill="none">
      {heroWaves.map((path, index) => <path key={path} d={path} stroke={['#59dce6', '#b49af4', '#83aefa'][index]} strokeWidth={index ? 1 : 1.8} opacity={index ? .54 : .96}/>)}
    </g>
  </svg>;
}

const metricPaths = [
  'M2 12h4l2-7 4 14 3-9 2 2h5',
  'M5 6h14v13H5zM8 3h11M8 10h8M8 14h8',
  'M12 7v5l4 3M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  'M12 20l-8-8a4.5 4.5 0 0 1 8-4 4.5 4.5 0 0 1 8 4z',
];

function time(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function Album({name}: {name: string}) {
  const hash = Array.from(name).reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 0);
  return <svg className="home-album" viewBox="0 0 42 42" aria-hidden="true">
    <rect width="42" height="42" fill={`hsl(${hash % 360} 35% 24%)`}/>
    {[17, 13, 9].map(radius => <circle key={radius} cx="22" cy="19" r={radius} fill="none" stroke={`hsl(${hash % 360} 58% 68%)`} opacity=".72"/>)}
    <path d={wavePath(42, 23, 10, hash % 10)} stroke="#e2ecf5" fill="none"/>
    <path d="M5 36H15" stroke="#e2ecf5" opacity=".65"/>
  </svg>;
}

export default function StudioHome({go, bpm}: {go: (name: string) => void; bpm: number}) {
  const tracks = load();
  const [health, setHealth] = useState<Signal>('checking');

  useEffect(() => {
    const controller = new AbortController();
    async function checkHealth() {
      try {
        const response = await fetch(api + '/health', {signal: controller.signal});
        if (!response.ok) throw new Error('Health check failed');
        const result = await response.json();
        if (typeof result?.model_ready !== 'boolean' || typeof result?.conditioned_ready !== 'boolean') throw new Error('Invalid health response');
        if (!controller.signal.aborted) setHealth(result);
      } catch {
        if (!controller.signal.aborted) setHealth('unavailable');
      }
    }
    void checkHealth();
    return () => controller.abort();
  }, []);

  const known = typeof health === 'object';
  const canGenerate = known && (health.model_ready || health.conditioned_ready);
  const engineStatus = health === 'checking' ? 'Checking AI engine' : health === 'unavailable' ? 'Engine status unavailable' : canGenerate ? 'Generation available' : 'No model checkpoint available';
  const models = [
    ['Original LSTM', known && health.model_ready, 'Melody generation'],
    ['Genre-conditioned LSTM', known && health.conditioned_ready, 'Genre-conditioned generation'],
  ] as const;
  const metrics = [
    ['Session BPM', bpm, 'cyan'],
    ['Saved compositions', tracks.length, 'violet'],
    ['Total audio duration', time(tracks.reduce((sum, track) => sum + track.duration, 0)), 'blue'],
    ['Favorite compositions', tracks.filter(track => track.favorite).length, 'pink'],
  ] as const;

  return <section className="studio-home">
    <header className="home-hero">
      <HeroArt/>
      <div className="home-hero-copy">
        <div className="home-brand">Sonata<span>AI</span> Studio</div>
        <h1>Make sound. <span>Make it yours.</span></h1>
        <p>Compose with AI, build a groove and bring it into the mix.</p>
        <div className="home-hero-actions">
          <button className="primary" onClick={() => go('AI Composer')}>+ New Composition</button>
          <button onClick={() => go('Music Library')}>Music Library <span aria-hidden="true">↗</span></button>
        </div>
        <div className={`home-status ${canGenerate ? 'is-ready' : ''}`} role="status">{engineStatus}</div>
      </div>
    </header>

    <dl className="home-metrics">
      {metrics.map(([label, value, color], index) => <div key={label} className={color}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={metricPaths[index]} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round"/></svg>
        <dt>{label}</dt><dd>{value}</dd>
      </div>)}
    </dl>

    <section aria-labelledby="home-tools-heading" className="home-gallery">
      <h2 id="home-tools-heading">Creative workspaces</h2>
      <div className="home-tools">
        {tools.map(([name, description, color, kind], index) => (
          <button key={name} className={`home-tool ${color}`} style={{'--card-index': index} as React.CSSProperties} onClick={() => go(name)}>
            <svg viewBox="0 0 300 108" preserveAspectRatio="xMidYMid meet" aria-hidden="true">{artwork[kind]}</svg>
            <span className="home-tool-title">{name}<span aria-hidden="true">↗</span></span>
            <span className="home-tool-detail">{description}</span>
          </button>
        ))}
      </div>
    </section>

    <div className="home-bottom">
      <section className="home-module" aria-labelledby="home-recent-heading">
        <header><h2 id="home-recent-heading">Recent compositions</h2><button onClick={() => go('Music Library')}>Open library <span aria-hidden="true">↗</span></button></header>
        {tracks.length ? <ul className="home-tracks">
          {tracks.slice(0, 5).map(track => <li key={track.id}>
            <button onClick={() => go('Music Library')}>
              <Album name={track.name}/>
              <span className="home-track-name"><strong>{track.name}</strong><small>{track.genre || 'Original LSTM'} · {track.bpm} BPM</small></span>
              <span className={`home-favorite ${track.favorite ? 'is-favorite' : ''}`} role="img" aria-label={track.favorite ? 'Favorite' : 'Unfavorited'}>{track.favorite ? '♥' : '♡'}</span>
              <time className="home-track-time" dateTime={`PT${track.duration}S`}>{time(track.duration)}</time>
            </button>
          </li>)}
        </ul> : <div className="home-empty-library">
          <Album name="SonataAI"/>
          <div><strong>No compositions yet</strong><p>Generate a track to start your library.</p></div>
          <button onClick={() => go('AI Composer')}>Open AI Composer</button>
        </div>}
      </section>

      <section className="home-module" aria-labelledby="home-engine-heading">
        <header><h2 id="home-engine-heading">AI engine</h2><button onClick={() => go('Training')}>Training <span aria-hidden="true">↗</span></button></header>
        <ul className="home-models">
          {models.map(([name, ready, capability]) => <li key={name}>
            <span className={`home-status ${ready ? 'is-ready' : ''}`}>{health === 'checking' ? 'Checking' : !known ? 'Unknown' : ready ? 'Available' : 'Unavailable'}</span>
            <strong>{name}</strong>
            {ready && <small>{capability}</small>}
          </li>)}
        </ul>
      </section>
    </div>
  </section>;
}
