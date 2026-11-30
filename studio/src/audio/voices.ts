/**
 * Playable instrument voices shared by Piano Studio and the Instrument Lab.
 *
 * Sampled instruments: the local backend renders reference notes with the same
 * sound engine used for exported WAV files (GeneralUser GS SoundFont when
 * installed, otherwise its built-in synthesized models). Notes are cached per
 * instrument at anchors every 4 semitones and re-pitched with playbackRate.
 * Prism synth voices are pure Web Audio oscillators.
 */
import {disconnect} from './engine';

const BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

export const SAMPLED = [
  {id: 'piano', label: 'Piano', icon: '▥', sustaining: false},
  {id: 'electric_piano', label: 'Electric piano', icon: '◫', sustaining: false},
  {id: 'guitar', label: 'Guitar', icon: '♪', sustaining: false},
  {id: 'violin', label: 'Violin', icon: '♬', sustaining: true},
  {id: 'strings', label: 'Strings', icon: '≋', sustaining: true},
  {id: 'bass', label: 'Bass', icon: '◎', sustaining: false},
  {id: 'flute', label: 'Flute', icon: '⌇', sustaining: true},
  {id: 'organ', label: 'Organ', icon: '▦', sustaining: true},
  {id: 'synth_lead', label: 'Synth lead', icon: '∿', sustaining: true},
  {id: 'synth_pad', label: 'Synth pad', icon: '◌', sustaining: true},
] as const;
export type SampledId = typeof SAMPLED[number]['id'];
export type VoiceSource = SampledId | OscillatorType;
export type Envelope = {attack: number; decay: number; sustain: number; release: number};
export type SoundBackend = 'soundfont' | 'synth' | 'offline' | 'unknown';

export const isSampled = (source: VoiceSource): source is SampledId => SAMPLED.some(item => item.id === source);

const anchorFor = (pitch: number) => Math.max(24, Math.min(108, Math.round((pitch - 24) / 4) * 4 + 24));
const cache = new Map<string, Promise<AudioBuffer>>();
let backend: SoundBackend = 'unknown';
const backendListeners = new Set<(value: SoundBackend) => void>();

export function soundBackend() { return backend; }
export function onSoundBackend(listener: (value: SoundBackend) => void) {
  backendListeners.add(listener);
  listener(backend);
  return () => { backendListeners.delete(listener); };
}
function setBackend(value: SoundBackend) {
  if (value === backend) return;
  backend = value;
  backendListeners.forEach(listener => listener(value));
}

function loadSample(ctx: BaseAudioContext, instrument: SampledId, anchor: number): Promise<AudioBuffer> {
  const key = instrument + ':' + anchor + ':' + ctx.sampleRate;
  let pending = cache.get(key);
  if (!pending) {
    pending = fetch(`${BASE}/instruments/${instrument}/note?pitch=${anchor}&velocity=100`).then(async response => {
      if (!response.ok) throw new Error('Sample unavailable: ' + response.status);
      setBackend((response.headers.get('X-Sound-Backend') as SoundBackend | null) ?? 'unknown');
      return ctx.decodeAudioData(await response.arrayBuffer());
    });
    pending.catch(() => { cache.delete(key); setBackend('offline'); });
    cache.set(key, pending);
  }
  return pending;
}

/** Warm the cache for a pitch range so the first key press is instant. */
export function preload(ctx: BaseAudioContext, instrument: VoiceSource, low: number, high: number) {
  if (!isSampled(instrument)) return Promise.resolve();
  const anchors = new Set<number>();
  for (let p = low; p <= high; p++) anchors.add(anchorFor(p));
  return Promise.allSettled([...anchors].map(a => loadSample(ctx, instrument, a))).then(() => undefined);
}

export type VoiceOptions = {
  source: VoiceSource;
  pitch: number;
  velocity: number;            // 1..127
  destination: AudioNode;
  envelope?: Envelope;         // omitted: the instrument's own recorded envelope
  cutoff?: number;             // low-pass Hz
  resonance?: number;          // Q
  level?: number;              // 0..1 output level
};

export type Voice = {pitch: number; release: (at?: number) => void; stop: () => void; done: Promise<void>};

export function startVoice(ctx: AudioContext, options: VoiceOptions): Voice {
  const {source, pitch, velocity, destination} = options;
  const level = options.level ?? .8;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = Math.min(options.cutoff ?? 20000, ctx.sampleRate / 2 - 100);
  filter.Q.value = options.resonance ?? .7071;
  const amp = ctx.createGain();
  filter.connect(amp).connect(destination);
  const sampled = isSampled(source);
  const env: Envelope = options.envelope ?? (sampled
    ? {attack: .003, decay: 30, sustain: 1, release: SAMPLED.find(s => s.id === source)?.sustaining ? .35 : .25}
    : {attack: .015, decay: .3, sustain: .8, release: .25});
  const peak = Math.max(.0001, (velocity / 127) ** 1.5 * level * (sampled ? .9 : .22));
  let node: AudioScheduledSourceNode | null = null;
  let released = false;
  let finished = false;
  let resolveDone!: () => void;
  const done = new Promise<void>(resolve => { resolveDone = resolve; });

  const cleanup = () => {
    if (finished) return;
    finished = true;
    disconnect(node, filter, amp);
    resolveDone();
  };

  const begin = (src: AudioScheduledSourceNode) => {
    if (released) { cleanup(); return; }
    node = src;
    const now = ctx.currentTime;
    amp.gain.setValueAtTime(0, now);
    amp.gain.linearRampToValueAtTime(peak, now + Math.max(env.attack, .002));
    amp.gain.setTargetAtTime(peak * env.sustain, now + env.attack, Math.max(env.decay, .005) / 3);
    src.connect(filter);
    src.onended = cleanup;
    src.start(now);
  };

  if (sampled) {
    const anchor = anchorFor(pitch);
    loadSample(ctx, source, anchor).then(buffer => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = 2 ** ((pitch - anchor) / 12);
      begin(src);
    }).catch(() => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
      begin(osc);
    });
  } else {
    const osc = ctx.createOscillator();
    osc.type = source;
    osc.frequency.value = 440 * 2 ** ((pitch - 69) / 12);
    begin(osc);
  }

  return {
    pitch,
    done,
    release(at?: number) {
      if (released) return;
      released = true;
      if (!node) return; // still loading: begin() will clean up
      const now = Math.max(ctx.currentTime, at ?? 0);
      const g = amp.gain;
      const current = g.value;
      g.cancelScheduledValues(now);
      g.setValueAtTime(current, now);
      g.setTargetAtTime(0, now, Math.max(env.release, .01) / 4);
      try { node.stop(now + Math.max(env.release, .01) * 1.6 + .05); } catch { cleanup(); }
    },
    stop() {
      released = true;
      try { node?.stop(); } catch { /* not started */ }
      cleanup();
    },
  };
}
