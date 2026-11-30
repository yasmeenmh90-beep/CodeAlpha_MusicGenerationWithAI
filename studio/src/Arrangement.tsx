import {useEffect, useRef, useState} from 'react';
import {load} from './Library';
import {disconnect, engine} from './audio/engine';
import {bufferToWav, download, peakAndRms} from './audio/wav';

type Clip = {id: string; track: string; lane: number; start: number; duration: number; offset?: number; gain?: number};
type Lane = {id: string; name: string; volume: number; pan: number; mute: boolean; solo: boolean};
type Project = {name: string; clips: Clip[]; lanes?: Lane[]};
type LiveTrack = {gain: GainNode; pan: StereoPannerNode};

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const colors = ['#ad68ff', '#40dce2', '#f487b5', '#fcb66b', '#83aefa', '#86e7cf', '#edbb78', '#f08bb1'];
const MAX_LANES = 8;
const MIX_RATE = 44100;
const newLane = (i: number): Lane => ({id: crypto.randomUUID(), name: 'Audio ' + String(i + 1).padStart(2, '0'), volume: .8, pan: 0, mute: false, solo: false});
const defaultLanes = () => Array.from({length: 4}, (_, i) => newLane(i));
const audible = (lane: Lane, lanes: Lane[]) => !lane.mute && (!lanes.some(l => l.solo) || lane.solo);

/** Decoded library audio, shared by live playback and offline mixdown (AudioBuffers are context-independent). */
const decoded = new Map<string, Promise<AudioBuffer>>();
function decode(ctx: BaseAudioContext, url: string) {
  let pending = decoded.get(url);
  if (!pending) {
    pending = fetch(url).then(async response => {
      if (!response.ok) throw Error('Audio unavailable (' + response.status + ')');
      return ctx.decodeAudioData(await response.arrayBuffer());
    });
    pending.catch(() => decoded.delete(url));
    decoded.set(url, pending);
  }
  return pending;
}

export default function Arrangement() {
  const [clips, setClips] = useState<Clip[]>([]);
  const [lanes, setLanes] = useState<Lane[]>(defaultLanes);
  const [name, setName] = useState('Untitled session');
  const [selected, setSelected] = useState('');
  const [source, setSource] = useState('');
  const [target, setTarget] = useState(0);
  const [zoom, setZoom] = useState(12);
  const [time, setTime] = useState(0);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [projects, setProjects] = useState<Project[]>(() => {
    try { return JSON.parse(localStorage.getItem('sonata-projects') || '[]'); } catch { return []; }
  });
  const rows = load();
  const nodes = useRef<AudioBufferSourceNode[]>([]);
  const live = useRef<LiveTrack[]>([]);
  const timer = useRef<number>(0);
  const generation = useRef(0);
  const lanesRef = useRef(lanes);
  lanesRef.current = lanes;
  const clip = clips.find(c => c.id === selected);
  const length = Math.max(0, ...clips.map(c => c.start + c.duration));
  const span = Math.max(zoom, length);
  const urlFor = (c: Clip) => { const t = rows.find(y => y.id === c.track); if (!t) throw Error('Missing library track'); return BASE + t.wav; };

  function stop() {
    generation.current++;
    nodes.current.forEach(n => { try { n.stop(); } catch { /* not started */ } });
    nodes.current = [];
    live.current.forEach(t => disconnect(t.gain, t.pan));
    live.current = [];
    clearInterval(timer.current);
    engine.release('arrangement');
    setRunning(false);
  }

  useEffect(() => () => { stop(); }, []);

  // Apply volume / pan / mute / solo changes to the running mix immediately.
  useEffect(() => {
    const ctx = engine.created ? engine.context() : null;
    if (!ctx) return;
    live.current.forEach((t, i) => {
      const lane = lanes[i];
      if (!lane) return;
      t.gain.gain.setTargetAtTime(audible(lane, lanes) ? lane.volume : 0, ctx.currentTime, .015);
      t.pan.pan.setTargetAtTime(lane.pan, ctx.currentTime, .015);
    });
  }, [lanes]);

  function add() {
    const t = rows.find(x => x.id === source);
    if (!t) return;
    const id = crypto.randomUUID();
    const lane = Math.min(target, lanes.length - 1);
    const start = Math.max(0, ...clips.filter(c => c.lane === lane).map(c => c.start + c.duration));
    setClips(v => [...v, {id, track: t.id, lane, start: Math.round(start * 10) / 10, duration: t.duration, offset: 0, gain: 1}]);
    setSelected(id);
  }

  function update(patch: Partial<Clip>) { setClips(v => v.map(c => c.id === selected ? {...c, ...patch} : c)); }
  function updateLane(i: number, patch: Partial<Lane>) { setLanes(v => v.map((l, j) => j === i ? {...l, ...patch} : l)); }

  /** Build the clip -> clip gain -> track gain -> track pan -> destination graph on any context. */
  function schedule(ctx: BaseAudioContext, buffers: AudioBuffer[], destination: AudioNode, origin: number, laneState: Lane[]) {
    const tracks = laneState.map(lane => {
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      gain.gain.value = audible(lane, laneState) ? lane.volume : 0;
      pan.pan.value = lane.pan;
      gain.connect(pan).connect(destination);
      return {gain, pan};
    });
    const sources = clips.map((c, i) => {
      const node = ctx.createBufferSource();
      node.buffer = buffers[i];
      const clipGain = ctx.createGain();
      clipGain.gain.value = c.gain ?? 1;
      node.connect(clipGain).connect(tracks[Math.min(c.lane, tracks.length - 1)].gain);
      const offset = Math.min(c.offset ?? 0, Math.max(0, buffers[i].duration - .01));
      node.start(origin + c.start, offset, Math.max(.01, Math.min(c.duration, buffers[i].duration - offset)));
      node.onended = () => disconnect(clipGain);
      return node;
    });
    return {tracks, sources};
  }

  async function play() {
    stop();
    const token = generation.current;
    setBusy('Loading audio…');
    try {
      const ctx = await engine.resume();
      const buffers = await Promise.all(clips.map(c => decode(ctx, urlFor(c))));
      if (token !== generation.current) return;
      const origin = ctx.currentTime + .1;
      const {tracks, sources} = schedule(ctx, buffers, engine.bus('arrangement'), origin, lanesRef.current);
      live.current = tracks;
      nodes.current = sources;
      engine.claim('arrangement', stop);
      setTime(0);
      setRunning(true);
      setMsg('');
      timer.current = window.setInterval(() => {
        const t = Math.max(0, ctx.currentTime - origin);
        setTime(t);
        if (t >= length + .05) stop();
      }, 50);
    } catch (e) {
      setMsg(String(e));
      stop();
    } finally {
      setBusy('');
    }
  }

  async function mixdown() {
    setBusy('Rendering mixdown…');
    setMsg('');
    try {
      const OfflineCtor = window.OfflineAudioContext ?? (window as unknown as {webkitOfflineAudioContext?: typeof OfflineAudioContext}).webkitOfflineAudioContext;
      if (!OfflineCtor) throw Error('Offline rendering is not supported in this browser');
      const frames = Math.ceil((length + .25) * MIX_RATE);
      const offline = new OfflineCtor(2, frames, MIX_RATE);
      const buffers = await Promise.all(clips.map(c => decode(offline, urlFor(c))));
      schedule(offline, buffers, offline.destination, 0, lanes);
      const rendered = await offline.startRendering();
      const channels = [rendered.getChannelData(0), rendered.getChannelData(1)];
      const before = peakAndRms(channels);
      if (before.peak > .891) { // normalise to -1 dBFS instead of clipping
        const scale = .891 / before.peak;
        channels.forEach(data => { for (let i = 0; i < data.length; i++) data[i] *= scale; });
      }
      const after = peakAndRms(channels);
      if (!Number.isFinite(after.rmsDb) || after.rmsDb < -80) throw Error('Mixdown is silent: check mute and solo states');
      download(bufferToWav(rendered), (name.trim() || 'sonata-session').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-') + '-mixdown.wav');
      setMsg(`Mixdown exported · ${(frames / MIX_RATE).toFixed(1)}s · stereo 44.1 kHz 16-bit WAV · peak ${after.peakDb.toFixed(1)} dBFS${before.peak > .891 ? ' (normalised)' : ''}`);
    } catch (e) {
      setMsg(String(e));
    } finally {
      setBusy('');
    }
  }

  function save() {
    try {
      const next = [{name, clips, lanes}, ...projects.filter(p => p.name !== name)];
      localStorage.setItem('sonata-projects', JSON.stringify(next));
      setProjects(next);
      setMsg('Session saved locally');
    } catch {
      setMsg('Unable to save project');
    }
  }

  function open(p: Project) {
    stop();
    setName(p.name);
    const laneCount = Math.max(4, ...p.clips.map(c => c.lane + 1));
    setLanes(p.lanes?.length ? p.lanes : Array.from({length: Math.min(MAX_LANES, laneCount)}, (_, i) => newLane(i)));
    setClips(p.clips);
    setSelected('');
  }

  return <section className="production-room arrangement-pro">
    <header className="arr-hero">
      <div><h2>Arrangement</h2><p>Layer, arrange, mix and export your compositions.</p></div>
      <div className="arr-stats">
        <span><b>{clips.length}</b> CLIPS</span>
        <span><b>{String(lanes.length).padStart(2, '0')}</b> TRACKS</span>
        <span><b>{length.toFixed(1)}s</b> LENGTH</span>
      </div>
    </header>
    <div className="production-toolbar arr-project">
      <input aria-label="Project name" value={name} onChange={e => setName(e.target.value)}/>
      <button onClick={save}>Save project</button>
      <select aria-label="Open project" value="" onChange={e => { const p = projects.find(x => x.name === e.target.value); if (p) open(p); }}>
        <option value="">Open session</option>{projects.map(p => <option key={p.name}>{p.name}</option>)}
      </select>
      <button onClick={() => { stop(); setName('Untitled session'); setClips([]); setLanes(defaultLanes()); setSelected(''); }}>New</button>
      <button className="arr-export" disabled={!clips.length || Boolean(busy)} onClick={() => void mixdown()}>↓ Export mixdown WAV</button>
    </div>
    <div className="production-toolbar arr-transport">
      <select aria-label="Source audio" value={source} onChange={e => setSource(e.target.value)}>
        <option value="">Choose a library track</option>{rows.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <select aria-label="Target track" value={target} onChange={e => setTarget(+e.target.value)}>
        {lanes.map((l, i) => <option key={l.id} value={i}>→ {l.name}</option>)}
      </select>
      <button disabled={!source || running} onClick={add}>+ Add clip</button>
      <button disabled={!clips.length || running || Boolean(busy)} onClick={() => void play()}>▶ Play arrangement</button>
      <button onClick={stop}>■ Stop</button>
      <button disabled={lanes.length >= MAX_LANES || running} onClick={() => setLanes(v => [...v, newLane(v.length)])}>+ Track</button>
      <label>Timeline span <input type="range" min="4" max="120" value={zoom} onChange={e => setZoom(+e.target.value)}/></label>
    </div>
    <div className="arr-time">
      <span className={running ? 'arr-playing' : ''}>{running ? '● PLAYING' : busy ? '◌ ' + busy.toUpperCase() : '■ STOPPED'}</span>
      <strong>{time.toFixed(2)} <small>SEC</small></strong>
      <span>LINEAR TIMELINE</span>
    </div>
    <div className="arr-scroll"><div className="arr-timeline arr-timeline-mix">
      <div className="arr-ruler-label">TRACKS / {String(lanes.length).padStart(2, '0')}</div>
      <div className="arrangement-ruler">{Array.from({length: 9}, (_, i) => <span key={i}>{(span * i / 8).toFixed(1)}s</span>)}</div>
      {lanes.map((laneInfo, lane) => {
        const color = colors[lane % colors.length];
        const heard = audible(laneInfo, lanes);
        return <div className="arr-lane-row" key={laneInfo.id}>
          <div className={'arr-lane-label' + (heard ? '' : ' silent')} style={{borderLeftColor: color}}>
            <div className="arr-lane-top">
              <input aria-label={'Track ' + (lane + 1) + ' name'} value={laneInfo.name} onChange={e => updateLane(lane, {name: e.target.value})}/>
              <button aria-label={'Mute ' + laneInfo.name} aria-pressed={laneInfo.mute} onClick={() => updateLane(lane, {mute: !laneInfo.mute})}>M</button>
              <button aria-label={'Solo ' + laneInfo.name} aria-pressed={laneInfo.solo} onClick={() => updateLane(lane, {solo: !laneInfo.solo})}>S</button>
            </div>
            <label className="arr-lane-knob"><span>Vol {Math.round(laneInfo.volume * 100)}</span>
              <input aria-label={laneInfo.name + ' volume'} type="range" min="0" max="1.5" step=".01" value={laneInfo.volume} onChange={e => updateLane(lane, {volume: +e.target.value})}/></label>
            <label className="arr-lane-knob"><span>Pan {laneInfo.pan === 0 ? 'C' : (laneInfo.pan < 0 ? 'L' : 'R') + Math.round(Math.abs(laneInfo.pan) * 100)}</span>
              <input aria-label={laneInfo.name + ' pan'} type="range" min="-1" max="1" step=".05" value={laneInfo.pan} onChange={e => updateLane(lane, {pan: +e.target.value})}/></label>
            <small>{clips.filter(c => c.lane === lane).length} clips</small>
          </div>
          <div className="arrangement-lane" onDragOver={e => e.preventDefault()} onDrop={e => {
            e.preventDefault();
            if (running) return;
            const id = e.dataTransfer.getData('text/plain'), box = e.currentTarget.getBoundingClientRect();
            setClips(v => v.map(c => c.id === id ? {...c, lane, start: Math.max(0, Math.round((e.clientX - box.left) / box.width * span * 10) / 10)} : c));
          }}>
            {!clips.some(c => c.lane === lane) && <span className="arr-empty-lane">Drop audio here</span>}
            {clips.filter(c => c.lane === lane).map(c => <button draggable={!running} onDragStart={e => e.dataTransfer.setData('text/plain', c.id)}
              onClick={() => setSelected(c.id)} key={c.id} className={selected === c.id ? 'clip selected' : 'clip'}
              style={{left: 100 * c.start / span + '%', width: 100 * c.duration / span + '%', background: color, opacity: heard ? 1 : .45}}>
              {rows.find(t => t.id === c.track)?.name || 'Missing audio'}
            </button>)}
            <i className="arrangement-head" style={{left: 100 * time / span + '%'}}/>
          </div>
        </div>;
      })}
    </div></div>
    {!clips.length && <div className="arr-empty"><strong>♫ Start your arrangement</strong><span>{rows.length ? 'Select a saved composition above and add your first clip.' : 'Generate a composition in AI Composer first, then return here.'}</span></div>}
    {clip && (() => {
      const sourceLength = rows.find(t => t.id === clip.track)?.duration || clip.duration;
      const offset = clip.offset ?? 0;
      return <div className="production-toolbar arr-inspector">
        <strong>CLIP INSPECTOR</strong>
        <label>Start (s)<input type="number" min="0" step=".1" value={clip.start} disabled={running} onChange={e => update({start: Math.max(0, +e.target.value)})}/></label>
        <label>Source offset (s)<input type="number" min="0" max={Math.max(0, sourceLength - .1)} step=".1" value={offset} disabled={running}
          onChange={e => { const o = Math.max(0, Math.min(sourceLength - .1, +e.target.value)); update({offset: o, duration: Math.min(clip.duration, sourceLength - o)}); }}/></label>
        <label>Trim duration<input type="number" min=".1" max={sourceLength - offset} step=".1" value={clip.duration} disabled={running}
          onChange={e => update({duration: Math.max(.1, Math.min(sourceLength - offset, +e.target.value))})}/></label>
        <label>Clip gain<input type="number" min="0" max="2" step=".05" value={clip.gain ?? 1} disabled={running} onChange={e => update({gain: Math.max(0, Math.min(2, +e.target.value))})}/></label>
        <label>Track<select value={clip.lane} disabled={running} onChange={e => update({lane: +e.target.value})}>{lanes.map((l, i) => <option key={l.id} value={i}>{l.name}</option>)}</select></label>
        <button disabled={running} onClick={() => setClips(v => [...v, {...clip, id: crypto.randomUUID(), start: clip.start + clip.duration}])}>Duplicate</button>
        <button disabled={running} onClick={() => { setClips(v => v.filter(c => c.id !== selected)); setSelected(''); }}>Delete</button>
      </div>;
    })()}
    <p role="status">{msg}</p>
    <small>Up to {MAX_LANES} independent tracks · per-track volume, pan, mute and solo apply to playback and mixdown · projects store references to library WAV files.</small>
  </section>;
}
