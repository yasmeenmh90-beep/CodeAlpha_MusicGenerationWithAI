import {useEffect, useRef, useState} from 'react';
import {engine} from './audio/engine';
import {recorderSupport, studioRecorder, type Take} from './audio/recorder';
import {download} from './audio/wav';

const clock = (s: number) => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');
const extension = (type: string | null) => type?.includes('mp4') ? 'm4a' : type?.includes('ogg') ? 'ogg' : 'webm';
const db = (value: number) => Number.isFinite(value) ? value.toFixed(1) + ' dBFS' : '−∞';

/**
 * Header-mounted studio recorder. Always mounted so a take keeps recording while
 * you move between workspaces. Previews play through plain <audio> elements that
 * bypass the engine, so listening back never ends up inside a new recording.
 */
export default function StudioRecorder({open, onClose, onState}: {open: boolean; onClose: () => void; onState: (label: string) => void}) {
  const [state, setState] = useState(studioRecorder.state);
  const [elapsed, setElapsed] = useState(0);
  const [takes, setTakes] = useState<(Take & {wavUrl: string; compressedUrl: string | null})[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const meter = useRef<HTMLDivElement>(null);
  const support = useRef(recorderSupport()).current;
  const urls = useRef<string[]>([]);

  useEffect(() => () => { urls.current.forEach(URL.revokeObjectURL); }, []);

  useEffect(() => {
    onState(state === 'idle' ? '' : (state === 'paused' ? 'Ⅱ ' : '● ') + clock(elapsed));
  }, [state, elapsed, onState]);

  useEffect(() => {
    if (state === 'idle') return;
    let frame = 0;
    const samples = new Float32Array(1024);
    const tick = () => {
      setElapsed(studioRecorder.seconds);
      if (engine.created && meter.current) {
        engine.analyser.getFloatTimeDomainData(samples);
        let peak = 0;
        for (const s of samples) peak = Math.max(peak, Math.abs(s));
        const level = peak > 0 ? Math.max(0, Math.min(100, (20 * Math.log10(peak) + 60) / 60 * 100)) : 0;
        meter.current.style.setProperty('--level', level + '%');
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [state]);

  async function start() {
    setError('');
    setBusy(true);
    try {
      await studioRecorder.start();
      setElapsed(0);
      setState(studioRecorder.state);
    } catch (cause) {
      setError('Recording unavailable: ' + String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function stop() {
    setBusy(true);
    try {
      const take = await studioRecorder.stop();
      setState(studioRecorder.state);
      if (!take) { setError('Nothing was captured.'); return; }
      const wavUrl = URL.createObjectURL(take.wav);
      const compressedUrl = take.compressed ? URL.createObjectURL(take.compressed) : null;
      urls.current.push(wavUrl, ...(compressedUrl ? [compressedUrl] : []));
      setTakes(old => [{...take, wavUrl, compressedUrl}, ...old]);
      if (take.rmsDb < -70) setError('The last take is silent. Start playback in a workspace while recording.');
    } finally {
      setBusy(false);
    }
  }

  function remove(id: string) {
    setTakes(old => {
      const take = old.find(t => t.id === id);
      if (take) {
        URL.revokeObjectURL(take.wavUrl);
        if (take.compressedUrl) URL.revokeObjectURL(take.compressedUrl);
      }
      return old.filter(t => t.id !== id);
    });
  }

  const recording = state !== 'idle';
  return <section className="studio-recorder" role="dialog" aria-label="Studio recorder" hidden={!open}>
    <header>
      <div>
        <h3>Studio recorder</h3>
        <small>Records the studio's master audio output · audio only, no screen capture</small>
      </div>
      <button onClick={onClose} aria-label="Close recorder">×</button>
    </header>
    {!support.webAudio ? <p role="alert">This browser does not support Web Audio, so recording is unavailable.</p> : <>
      <div className={'rec-deck' + (state === 'recording' ? ' live' : '')}>
        <span className="rec-light" aria-hidden="true"/>
        <strong className="rec-clock" aria-live="off">{clock(elapsed)}</strong>
        <span className="rec-state" role="status">{state === 'recording' ? 'Recording' : state === 'paused' ? 'Paused' : 'Ready'}</span>
        <div className="rec-meter" ref={meter} aria-hidden="true"><i/></div>
      </div>
      <div className="rec-controls">
        {!recording && <button className="rec-start" disabled={busy} onClick={() => void start()}>● Start recording</button>}
        {state === 'recording' && <button onClick={() => { studioRecorder.pause(); setState(studioRecorder.state); }}>Ⅱ Pause</button>}
        {state === 'paused' && <button onClick={() => { studioRecorder.resume(); setState(studioRecorder.state); }}>● Resume</button>}
        {recording && <button disabled={busy} onClick={() => void stop()}>■ Stop recording</button>}
      </div>
      <p className="rec-formats">
        WAV · 16-bit PCM stereo{support.worklet ? '' : ' (ScriptProcessor fallback)'}
        {' · '}{support.mediaRecorder ? 'Compressed · ' + support.mimeType!.split(';')[0] : 'Compressed format unsupported in this browser — WAV only'}
        {support.mediaRecorder && !support.compressedPause && ' · compressed stream cannot pause here'}
      </p>
    </>}
    {error && <p role="alert">{error}</p>}
    <div className="rec-takes">
      {!takes.length && <small>Takes appear here. Start recording, then play in any workspace.</small>}
      {takes.map((take, i) => <article key={take.id} className="rec-take">
        <div><strong>Take {takes.length - i}</strong><small>{take.duration.toFixed(1)}s · peak {db(take.peakDb)} · RMS {db(take.rmsDb)}</small></div>
        <audio controls preload="metadata" src={take.wavUrl} aria-label={'Preview take ' + (takes.length - i)}/>
        <div className="rec-take-actions">
          <button onClick={() => download(take.wav, `sonata-take-${takes.length - i}.wav`)}>↓ WAV</button>
          {take.compressed && <button onClick={() => download(take.compressed!, `sonata-take-${takes.length - i}.${extension(take.compressedType)}`)}>↓ {extension(take.compressedType).toUpperCase()}</button>}
          <button aria-label={'Delete take ' + (takes.length - i)} onClick={() => remove(take.id)}>Delete</button>
        </div>
      </article>)}
    </div>
  </section>;
}
