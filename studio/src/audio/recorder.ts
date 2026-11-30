/**
 * Studio recorder: captures the post-limiter master output of the shared engine,
 * i.e. exactly what the studio plays (AI Composer, Piano Studio, Beat Maker,
 * Mixer, Instrument Lab, Arrangement, Library and Visualizer playback).
 * It records audio only - it does not capture the screen.
 *
 *  - WAV: 16-bit PCM captured with an AudioWorklet (ScriptProcessor fallback for
 *    older engines). Always available where Web Audio is, and pausable.
 *  - Compressed: MediaRecorder with the first supported type (WebM/Opus in
 *    Chrome and Firefox, MP4/AAC in Safari). Omitted when unsupported.
 */
import {engine, disconnect} from './engine';
import {encodeWav, peakAndRms} from './wav';

export type Take = {
  id: string; created: string; duration: number; sampleRate: number;
  wav: Blob; compressed: Blob | null; compressedType: string | null;
  peakDb: number; rmsDb: number;
};

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];

const WORKLET = `
class SonataPcmTap extends AudioWorkletProcessor {
  constructor() {
    super(); this.l = new Float32Array(4096); this.r = new Float32Array(4096); this.n = 0; this.alive = true;
    this.port.onmessage = event => {
      if (event.data === 'close') { this.alive = false; return; }
      this.port.postMessage({l: this.l.slice(0, this.n), r: this.r.slice(0, this.n), flushed: true}); this.n = 0;
    };
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const l = input[0], r = input[1] || input[0];
      this.l.set(l, this.n); this.r.set(r, this.n); this.n += l.length;
      if (this.n + 128 > 4096) {
        this.port.postMessage({l: this.l.slice(0, this.n), r: this.r.slice(0, this.n)});
        this.n = 0;
      }
    }
    return this.alive; // false lets the engine garbage-collect the node after stop()
  }
}
registerProcessor('sonata-pcm-tap', SonataPcmTap);`;

export function recorderSupport() {
  const media = typeof MediaRecorder !== 'undefined';
  const mimeType = media ? TYPES.find(type => {
    try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
  }) ?? null : null;
  return {
    webAudio: engine.supported,
    worklet: typeof AudioWorkletNode !== 'undefined',
    mediaRecorder: media && mimeType !== null,
    mimeType,
    compressedPause: media && typeof MediaRecorder.prototype.pause === 'function',
    streamDestination: typeof window !== 'undefined' && 'MediaStreamAudioDestinationNode' in window,
  };
}

let workletLoaded: Promise<void> | null = null;

export class StudioRecorder {
  state: 'idle' | 'recording' | 'paused' = 'idle';
  private left: Float32Array[] = [];
  private right: Float32Array[] = [];
  private frames = 0;
  private tap: AudioNode | null = null;
  private sink: GainNode | null = null;
  private stream: MediaStreamAudioDestinationNode | null = null;
  private media: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private capturing = false;
  private sampleRate = 48000;
  private flushed: (() => void) | null = null;

  get seconds() { return this.frames / this.sampleRate; }

  async start() {
    if (this.state !== 'idle') return;
    const ctx = await engine.resume();
    this.sampleRate = ctx.sampleRate;
    this.left = []; this.right = []; this.frames = 0; this.chunks = [];
    this.sink = ctx.createGain();
    this.sink.gain.value = 0; // keeps the capture node pulled without doubling the output
    this.sink.connect(ctx.destination);
    const push = (l: Float32Array, r: Float32Array) => {
      if (!this.capturing) return;
      this.left.push(l); this.right.push(r); this.frames += l.length;
    };
    let tap: AudioNode | null = null;
    if (typeof AudioWorkletNode !== 'undefined' && ctx.audioWorklet) {
      try {
        if (!workletLoaded) {
          const url = URL.createObjectURL(new Blob([WORKLET], {type: 'application/javascript'}));
          workletLoaded = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
        }
        await workletLoaded;
        const node = new AudioWorkletNode(ctx, 'sonata-pcm-tap', {numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
          channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers'});
        node.port.onmessage = event => {
          push(event.data.l, event.data.r);
          if (event.data.flushed) this.flushed?.();
        };
        tap = node;
      } catch {
        workletLoaded = null;
      }
    }
    if (!tap) {
      const node = ctx.createScriptProcessor(4096, 2, 2);
      node.onaudioprocess = event => push(event.inputBuffer.getChannelData(0).slice(0), event.inputBuffer.getChannelData(1).slice(0));
      tap = node;
    }
    this.tap = tap;
    engine.output.connect(tap);
    tap.connect(this.sink);

    const support = recorderSupport();
    if (support.mediaRecorder && support.streamDestination) {
      try {
        this.stream = ctx.createMediaStreamDestination();
        engine.output.connect(this.stream);
        this.media = new MediaRecorder(this.stream.stream, {mimeType: support.mimeType!, audioBitsPerSecond: 192000});
        this.media.ondataavailable = event => { if (event.data.size) this.chunks.push(event.data); };
        this.media.start(250);
      } catch {
        this.media = null;
      }
    }
    this.capturing = true;
    this.state = 'recording';
  }

  pause() {
    if (this.state !== 'recording') return;
    this.capturing = false;
    if (this.media?.state === 'recording' && typeof this.media.pause === 'function') this.media.pause();
    this.state = 'paused';
  }

  resume() {
    if (this.state !== 'paused') return;
    this.capturing = true;
    if (this.media?.state === 'paused') this.media.resume();
    this.state = 'recording';
  }

  async stop(): Promise<Take | null> {
    if (this.state === 'idle') return null;
    if (this.state === 'recording' && this.tap instanceof AudioWorkletNode) {
      const tap = this.tap;
      await new Promise<void>(resolve => {
        this.flushed = resolve;
        tap.port.postMessage('flush');
        setTimeout(resolve, 250);
      });
      this.flushed = null;
    }
    this.capturing = false;
    this.state = 'idle';
    const mediaDone = new Promise<Blob | null>(resolve => {
      const m = this.media;
      if (!m || m.state === 'inactive') return resolve(null);
      m.onstop = () => resolve(this.chunks.length ? new Blob(this.chunks, {type: m.mimeType}) : null);
      try { m.stop(); } catch { resolve(null); }
    });
    const compressed = await mediaDone;
    // Remove the input edges too: node.disconnect() only drops outgoing connections, and a
    // still-connected tap from an earlier take would keep feeding samples into later takes.
    for (const node of [this.tap, this.stream]) {
      if (node) try { engine.output.disconnect(node); } catch { /* already detached */ }
    }
    disconnect(this.tap, this.sink, this.stream);
    if (this.tap instanceof ScriptProcessorNode) this.tap.onaudioprocess = null;
    if (this.tap instanceof AudioWorkletNode) { this.tap.port.postMessage('close'); this.tap.port.onmessage = null; this.tap.port.close(); }
    this.tap = this.sink = this.stream = null;
    this.media = null;
    const join = (parts: Float32Array[]) => {
      const out = new Float32Array(this.frames);
      let offset = 0;
      for (const part of parts) { out.set(part.subarray(0, this.frames - offset), offset); offset += part.length; if (offset >= this.frames) break; }
      return out;
    };
    const channels = [join(this.left), join(this.right)];
    this.left = []; this.right = [];
    if (!this.frames) return null;
    const stats = peakAndRms(channels);
    return {
      id: crypto.randomUUID(), created: new Date().toISOString(), duration: this.frames / this.sampleRate,
      sampleRate: this.sampleRate, wav: encodeWav(channels, this.sampleRate),
      compressed, compressedType: compressed?.type || null, peakDb: stats.peakDb, rmsDb: stats.rmsDb,
    };
  }
}

export const studioRecorder = new StudioRecorder();
