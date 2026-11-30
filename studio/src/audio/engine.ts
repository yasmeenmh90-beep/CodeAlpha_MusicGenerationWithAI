/**
 * Unified studio audio engine.
 *
 * One AudioContext for the whole studio (browsers cap the number of contexts,
 * and per-workspace contexts leaked and could not be recorded together).
 *
 *   workspace nodes -> bus(name) -> master gain -> compressor -> soft clipper -> output
 *                                                                   |-> analyser (meters)
 *                                                                   |-> recorder taps
 *                                                                   '-> destination
 *
 * Workspaces never close the context; they disconnect their own nodes on unmount.
 * `claim()` gives one workspace the transport at a time so two players never
 * double up, and the limiter stage prevents digital clipping on the master.
 */
export type BusName = 'composer' | 'piano' | 'drums' | 'instruments' | 'arrangement' | 'library' | 'visualizer';
type Listener = (state: EngineState) => void;
export type EngineState = AudioContextState | 'idle' | 'interrupted' | 'unsupported';

type Ctor = typeof AudioContext;
const AudioCtor: Ctor | undefined = typeof window === 'undefined' ? undefined
  : (window.AudioContext ?? (window as unknown as {webkitAudioContext?: Ctor}).webkitAudioContext);

class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private buses = new Map<BusName, GainNode>();
  private media = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private listeners = new Set<Listener>();
  private owner: {id: string; stop: () => void} | null = null;
  private masterGain!: GainNode;
  private limiter!: DynamicsCompressorNode;
  private clipper!: WaveShaperNode;
  /** Post-limiter output: what the speakers hear and what the recorder captures. */
  output!: GainNode;
  analyser!: AnalyserNode;

  get supported() { return Boolean(AudioCtor); }
  get state(): EngineState {
    if (!AudioCtor) return 'unsupported';
    return (this.ctx?.state as EngineState | undefined) ?? 'idle';
  }
  get created() { return this.ctx !== null; }

  /** Lazily create the shared context and master chain. */
  context(): AudioContext {
    if (this.ctx && this.ctx.state !== 'closed') return this.ctx;
    if (!AudioCtor) throw new Error('Web Audio is not supported in this browser');
    const c = new AudioCtor({latencyHint: 'interactive'});
    this.ctx = c;
    this.buses.clear();
    this.masterGain = c.createGain();
    this.masterGain.gain.value = .85;
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -6;
    this.limiter.knee.value = 4;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = .003;
    this.limiter.release.value = .12;
    this.clipper = c.createWaveShaper();
    this.clipper.curve = softClipCurve();
    this.clipper.oversample = '2x';
    this.output = c.createGain();
    this.analyser = c.createAnalyser();
    this.analyser.fftSize = 2048;
    this.masterGain.connect(this.limiter).connect(this.clipper).connect(this.output);
    this.output.connect(this.analyser);
    this.output.connect(c.destination);
    c.onstatechange = () => this.emit();
    this.emit();
    return c;
  }

  /** Resume after a user gesture. Safari can report 'interrupted' after calls or tab switches. */
  async resume(): Promise<AudioContext> {
    const c = this.context();
    if (c.state !== 'running') await c.resume();
    this.emit();
    return c;
  }

  bus(name: BusName): GainNode {
    const c = this.context();
    let node = this.buses.get(name);
    if (!node) {
      node = c.createGain();
      node.connect(this.masterGain);
      this.buses.set(name, node);
    }
    return node;
  }

  /**
   * Route an <audio> element through the engine. createMediaElementSource may only be
   * called once per element, so the source is cached and re-pointed on later calls.
   */
  connectMedia(element: HTMLMediaElement, destination: AudioNode): MediaElementAudioSourceNode {
    const c = this.context();
    let source = this.media.get(element);
    if (!source) {
      source = c.createMediaElementSource(element);
      this.media.set(element, source);
    } else {
      source.disconnect();
    }
    source.connect(destination);
    return source;
  }

  /** Take the transport. The previous owner (if different) is stopped first. */
  claim(id: string, stop: () => void) {
    if (this.owner && this.owner.id !== id) {
      const previous = this.owner;
      this.owner = null;
      try { previous.stop(); } catch { /* owner already torn down */ }
    }
    this.owner = {id, stop};
  }

  release(id: string) {
    if (this.owner?.id === id) this.owner = null;
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    listener(this.state);
    return () => { this.listeners.delete(listener); };
  }

  private emit() {
    const state = this.state;
    this.listeners.forEach(listener => listener(state));
  }
}

function softClipCurve() {
  const curve = new Float32Array(2048);
  for (let i = 0; i < curve.length; i++) {
    const x = i / (curve.length - 1) * 2 - 1;
    // Transparent below about -3 dBFS, smooth saturation above, never exceeds +-0.98.
    curve[i] = Math.abs(x) < .7 ? x : Math.sign(x) * (.7 + .28 * Math.tanh((Math.abs(x) - .7) / .28));
  }
  return curve;
}

export const engine = new StudioAudioEngine();

/** Disconnect nodes without throwing if they were never connected. */
export function disconnect(...nodes: (AudioNode | null | undefined)[]) {
  for (const node of nodes) {
    try { node?.disconnect(); } catch { /* already disconnected */ }
  }
}
