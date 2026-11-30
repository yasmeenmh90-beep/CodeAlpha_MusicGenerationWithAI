"""SonataAI sound engine: renders multi-track MIDI to stereo 44.1 kHz audio.

Two backends, chosen per render:
  * "soundfont" - sampled instruments from an SF2 bank (GeneralUser GS by
    default, fetched with scripts/fetch_soundfont.py, or SONATA_SOUNDFONT).
  * "synth"     - built-in synthesized instruments (additive, FM, Karplus-Strong
    and subtractive models). Used when no SoundFont is installed or on request.

The selected instrument always changes the rendered audio, not only the MIDI
program number.
"""
from __future__ import annotations

import io
import os
import wave
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import numpy as np
import pretty_midi as pm

import sf2

SR = 44100
ROOT = Path(__file__).resolve().parent
DEFAULT_SOUNDFONT = ROOT / 'soundfonts' / 'GeneralUser-GS.sf2'

# id: (label, GM program, synth model)
INSTRUMENTS: dict[str, tuple[str, int, str]] = {
    'piano': ('Piano', 0, 'piano'),
    'electric_piano': ('Electric piano', 4, 'epiano'),
    'guitar': ('Guitar', 24, 'pluck'),
    'violin': ('Violin', 40, 'bowed'),
    'strings': ('Strings', 48, 'ensemble'),
    'bass': ('Bass', 33, 'bass'),
    'flute': ('Flute', 73, 'flute'),
    'organ': ('Organ', 16, 'organ'),
    'synth_lead': ('Synth lead', 80, 'lead'),
    'synth_pad': ('Synth pad', 89, 'pad'),
}
SUSTAINING = {'violin', 'strings', 'flute', 'organ', 'synth_lead', 'synth_pad'}
PEDAL_INSTRUMENTS = {'piano', 'electric_piano', 'guitar'}


def instrument_for_program(program: int) -> str:
    """Map any GM program number to the closest SonataAI instrument."""
    for key, (_, prog, _) in INSTRUMENTS.items():
        if prog == program:
            return key
    family = program // 8
    return {0: 'piano', 1: 'electric_piano', 2: 'organ', 3: 'guitar', 4: 'bass', 5: 'strings', 6: 'strings',
            7: 'synth_lead', 8: 'synth_lead', 9: 'flute', 10: 'synth_lead', 11: 'synth_pad'}.get(family, 'piano')


@dataclass
class Envelope:
    attack: float = .01
    decay: float = .3
    sustain: float = .7
    release: float = .4

    def as_dict(self):
        return {'attack': self.attack, 'decay': self.decay, 'sustain': self.sustain, 'release': self.release}


@dataclass
class TrackMix:
    volume: float = 1.0
    pan: float = 0.0
    instrument: str | None = None  # overrides the MIDI program mapping


@dataclass
class RenderSettings:
    backend: str = 'auto'               # auto | soundfont | synth
    envelope: Envelope | None = None    # None keeps each instrument's native envelope
    velocity_scale: float = 1.0         # multiplies MIDI velocities (0.1..1.5)
    filter_cutoff: float = 20000.0      # Hz, low-pass on melodic tracks
    filter_resonance: float = .7071     # biquad Q
    reverb: float = .18                 # wet level 0..1
    stereo_width: float = 1.0           # 0 = mono, 1 = natural, up to 1.5
    sustain_pedal: bool = True          # honour MIDI CC64
    mixes: list[TrackMix] = field(default_factory=list)


def soundfont_path() -> Path | None:
    candidate = Path(os.environ.get('SONATA_SOUNDFONT', DEFAULT_SOUNDFONT))
    return candidate if candidate.is_file() else None


@lru_cache(maxsize=2)
def _load_soundfont(path: str) -> sf2.SoundFont:
    return sf2.SoundFont(path)


def soundfont() -> sf2.SoundFont | None:
    path = soundfont_path()
    if path is None:
        return None
    try:
        return _load_soundfont(str(path))
    except (OSError, ValueError):
        return None


def backend_name(requested: str = 'auto') -> str:
    if requested == 'synth':
        return 'synth'
    if soundfont() is not None:
        return 'soundfont'
    if requested == 'soundfont':
        raise FileNotFoundError('No SoundFont installed. Run: python scripts/fetch_soundfont.py')
    return 'synth'


def engine_info() -> dict:
    font = soundfont()
    return {
        'backend': 'soundfont' if font else 'synth',
        'soundfont': font.name if font else None,
        'sample_rate': SR,
        'channels': 2,
        'license': 'GeneralUser GS License v2.0 (soundfonts/GeneralUser-GS-LICENSE.txt)' if font else None,
    }


# ---------------------------------------------------------------- built-in synth

def _adsr(n: int, on: int, env: Envelope, sr: int = SR) -> np.ndarray:
    t = np.arange(n, dtype=np.float32) / sr
    a, d, s, r = max(env.attack, .002), max(env.decay, .005), float(np.clip(env.sustain, 0, 1)), max(env.release, .01)
    out = np.full(n, s, dtype=np.float32)
    out[t < a] = t[t < a] / a
    m = (t >= a) & (t < a + d)
    out[m] = 1 - (1 - s) * (t[m] - a) / d
    if on < n:
        level = out[max(on - 1, 0)]
        out[on:] = level * np.exp(-(t[on:] - t[on]) * 6.9 / r)
    out[-min(64, n):] *= np.linspace(1, 0, min(64, n), dtype=np.float32)
    return out


NATIVE_ENVELOPES = {
    'piano': Envelope(.004, 1.6, .0, .35), 'epiano': Envelope(.003, 1.2, .15, .4),
    'pluck': Envelope(.002, 2.5, .0, .25), 'bowed': Envelope(.09, .2, .85, .35),
    'ensemble': Envelope(.25, .4, .85, .7), 'bass': Envelope(.004, .6, .55, .12),
    'flute': Envelope(.06, .15, .85, .2), 'organ': Envelope(.01, .05, 1.0, .08),
    'lead': Envelope(.01, .2, .75, .2), 'pad': Envelope(.6, .8, .8, 1.2),
}


def synth_note(model: str, pitch: int, velocity: int, hold: float, env: Envelope | None,
               seed: int = 0, sr: int = SR) -> np.ndarray:
    env = env or NATIVE_ENVELOPES[model]
    f = 440.0 * 2 ** ((pitch - 69) / 12)
    on = int(hold * sr)
    n = on + int(min(max(env.release, .01), 2.5) * sr)
    if model in ('piano', 'pluck'):  # natural decay even while held
        n = min(n, int((hold + env.release) * sr))
    n = max(n, 64)
    t = np.arange(n, dtype=np.float32) / sr
    rng = np.random.default_rng(seed)
    vel = velocity / 127
    if model == 'piano':
        y = np.zeros(n, np.float32)
        for k in range(1, 9):
            fk = f * k * np.sqrt(1 + .0004 * k * k)  # string inharmonicity
            if fk > sr / 2:
                break
            y += (np.exp(-t * (1.2 + .9 * k * (f / 261))) * np.sin(2 * np.pi * fk * t) / k ** (1.6 - .6 * vel)).astype(np.float32)
        y += .3 * np.exp(-t * 60) * rng.standard_normal(n).astype(np.float32) * vel  # hammer
    elif model == 'epiano':
        index = (1.5 + 2.5 * vel) * np.exp(-t * 3)
        y = np.sin(2 * np.pi * f * t + index * np.sin(2 * np.pi * f * t)) + .2 * np.sin(2 * np.pi * 14 * f * t) * np.exp(-t * 40)
    elif model == 'pluck':
        period = max(2, int(round(sr / f)))
        y = np.zeros(n + period + 2, np.float32)  # y[0] is a zero lead-in for the two-tap average
        y[1:period + 1] = rng.uniform(-1, 1, period) * (.5 + .5 * vel)
        damp = .996
        for i in range(period + 1, len(y), period):
            j = min(i + period, len(y))
            y[i:j] = .5 * (y[i - period:j - period] + y[i - period - 1:j - period - 1]) * damp
        y = y[1:n + 1]
    elif model in ('bowed', 'ensemble'):
        voices = (0.0,) if model == 'bowed' else (-7.0, 0.0, 6.0)
        y = np.zeros(n, np.float32)
        for cents in voices:
            fv = f * 2 ** (cents / 1200)
            vib = 1 + .004 * np.sin(2 * np.pi * 5.3 * t) * np.minimum(1, t / .4)
            phase = np.cumsum(fv * vib) / sr
            y += (2 * (phase % 1) - 1).astype(np.float32)
        y = sf2.lowpass(y / len(voices), sr, min(f * (5 + 4 * vel), 9000), .9)
    elif model == 'bass':
        y = np.sin(2 * np.pi * f * t) + .35 * (2 * ((f * t) % 1) - 1) * np.exp(-t * 4)
        y = sf2.lowpass(y.astype(np.float32), sr, 900 + 1500 * vel)
    elif model == 'flute':
        vib = 1 + .003 * np.sin(2 * np.pi * 4.8 * t) * np.minimum(1, t / .3)
        phase = np.cumsum(f * vib) / sr
        breath = sf2.lowpass(rng.standard_normal(n).astype(np.float32), sr, min(f * 3, 8000)) * .12
        y = np.sin(2 * np.pi * phase) + .18 * np.sin(4 * np.pi * phase) + breath
    elif model == 'organ':
        y = sum(a * np.sin(2 * np.pi * f * m * t) for m, a in ((.5, .5), (1, 1), (2, .6), (3, .35), (4, .25), (6, .1)) if f * m < sr / 2)
        y = y / 2.2
    elif model == 'lead':
        y = sum((2 * ((f * 2 ** (c / 1200) * t) % 1) - 1) for c in (-9, 0, 9)) / 3
        y = sf2.lowpass(y.astype(np.float32), sr, 1200 + 5000 * vel, 1.4)
    else:  # pad
        y = sum((2 * ((f * 2 ** (c / 1200) * t + p) % 1) - 1) for c, p in ((-12, 0), (-4, .3), (5, .6), (11, .1))) / 4
        y = sf2.lowpass(y.astype(np.float32), sr, 900 + 1800 * vel, .8)
    y = np.asarray(y, np.float32) * _adsr(n, on, env, sr) * (.25 + .75 * vel) * .35
    return y


def synth_drum(key: int, velocity: int, seed: int = 0, sr: int = SR) -> np.ndarray:
    rng = np.random.default_rng(seed)
    vel = velocity / 127
    if key in (35, 36):  # kick
        n = int(.45 * sr); t = np.arange(n) / sr
        freq = 45 + 110 * np.exp(-t * 28)
        y = np.sin(2 * np.pi * np.cumsum(freq) / sr) * np.exp(-t * 7) + .3 * np.exp(-t * 200) * rng.standard_normal(n)
    elif key in (38, 40, 37, 39):  # snare, rim, clap
        n = int(.28 * sr); t = np.arange(n) / sr
        noise = sf2.lowpass(rng.standard_normal(n).astype(np.float32), sr, 7000)
        if key == 39:
            bursts = sum(np.exp(-np.maximum(t - d, 0) * 60) * (t >= d) for d in (0, .011, .022))
            y = noise * bursts * .8
        else:
            y = noise * np.exp(-t * 22) + .6 * np.sin(2 * np.pi * 185 * t) * np.exp(-t * 30)
    elif key in (42, 44, 46, 49, 51, 57, 59):  # hats and cymbals
        length = {42: .06, 44: .05, 46: .35, 49: 1.6, 57: 1.6, 51: .6, 59: .6}[key]
        n = int(length * sr); t = np.arange(n) / sr
        noise = rng.standard_normal(n).astype(np.float32)
        high = noise - sf2.lowpass(noise, sr, 6500 if key in (42, 44, 46) else 3500)
        y = high * np.exp(-t * (5 / length))
    else:  # toms and anything else
        base = {41: 80, 43: 95, 45: 110, 47: 135, 48: 160, 50: 190}.get(key, 140)
        n = int(.4 * sr); t = np.arange(n) / sr
        y = np.sin(2 * np.pi * np.cumsum(base * (1 + .5 * np.exp(-t * 20))) / sr) * np.exp(-t * 9)
    return (np.asarray(y, np.float32) * vel * .5)


# ---------------------------------------------------------------- rendering

def _pedal_intervals(inst: pm.Instrument) -> list[tuple[float, float]]:
    out, down = [], None
    for cc in sorted((c for c in inst.control_changes if c.number == 64), key=lambda c: c.time):
        if cc.value >= 64 and down is None:
            down = cc.time
        elif cc.value < 64 and down is not None:
            out.append((down, cc.time)); down = None
    if down is not None:
        out.append((down, float('inf')))
    return out


def _pedal_end(end: float, pedals: list[tuple[float, float]]) -> float:
    for a, b in pedals:
        if a <= end < b:
            return b if b != float('inf') else end + 2.0
    return end


def _place(buffer: np.ndarray, part: np.ndarray, start: int):
    if start >= buffer.shape[-1]:
        return
    stop = min(buffer.shape[-1], start + part.shape[-1])
    buffer[..., start:stop] += part[..., :stop - start]


def _pan(mono: np.ndarray, pan: float) -> np.ndarray:
    pan = float(np.clip(pan, -1, 1))
    return np.stack((mono * np.cos((pan + 1) * np.pi / 4), mono * np.sin((pan + 1) * np.pi / 4)))


def _apply_pan(stereo: np.ndarray, pan: float) -> np.ndarray:
    if abs(pan) < 1e-3:
        return stereo
    left_gain, right_gain = min(1, 1 - pan), min(1, 1 + pan)
    return np.stack((stereo[0] * left_gain + stereo[1] * max(0, -pan) * .5,
                     stereo[1] * right_gain + stereo[0] * max(0, pan) * .5))


def reverb(stereo: np.ndarray, amount: float, seed: int = 7, sr: int = SR, seconds: float = 1.8) -> np.ndarray:
    """Algorithmic stereo hall: decorrelated, exponentially decaying noise impulse (FFT convolution)."""
    if amount <= 0:
        return stereo
    rng = np.random.default_rng(seed)
    n = int(seconds * sr)
    t = np.arange(n) / sr
    decay = np.exp(-t * 6.9 / seconds) * np.minimum(1, t / .012)
    total = stereo.shape[1] + n
    out = np.zeros((2, total), np.float32)
    size = 1 << int(np.ceil(np.log2(total)))
    for ch in range(2):
        ir = sf2.lowpass((rng.standard_normal(n) * decay).astype(np.float32), sr, 6500)
        ir /= np.sqrt(np.sum(ir ** 2)) + 1e-9
        wet = np.fft.irfft(np.fft.rfft(stereo[ch], size) * np.fft.rfft(ir, size), size)[:total]
        out[ch, :stereo.shape[1]] = stereo[ch]
        out[ch] += amount * .6 * wet
    return out


def master(stereo: np.ndarray, width: float = 1.0, ceiling_db: float = -1.0) -> tuple[np.ndarray, dict]:
    """Stereo width, DC removal and peak normalisation to the ceiling (prevents clipping)."""
    stereo = stereo - stereo.mean(axis=1, keepdims=True)
    mid, side = (stereo[0] + stereo[1]) / 2, (stereo[0] - stereo[1]) / 2 * float(np.clip(width, 0, 1.5))
    stereo = np.stack((mid + side, mid - side))
    peak_in = float(np.abs(stereo).max()) if stereo.size else 0.0
    ceiling = 10 ** (ceiling_db / 20)
    if peak_in > 1e-6:
        stereo = stereo * (ceiling / peak_in)
    return stereo.astype(np.float32), {'peak_before_normalise': round(peak_in, 4), 'peak_dbfs': ceiling_db if peak_in > 1e-6 else None}


def _trim(audio: np.ndarray, midi: pm.PrettyMIDI) -> np.ndarray:
    """Drop trailing silence (below -80 dBFS) after the last MIDI event."""
    end = min(int((midi.get_end_time() + .2) * SR), audio.shape[1])
    loud = np.nonzero(np.abs(audio[:, end:]).max(axis=0) > 1e-4)[0]
    return audio[:, :end + (int(loud[-1]) + 1 if loud.size else 0)]


def render_midi(midi: pm.PrettyMIDI, settings: RenderSettings | None = None) -> tuple[np.ndarray, dict]:
    settings = settings or RenderSettings()
    backend = backend_name(settings.backend)
    font = soundfont() if backend == 'soundfont' else None
    length = int((midi.get_end_time() + 3.0) * SR)
    mixbus = np.zeros((2, max(length, SR)), np.float32)
    used = []
    for index, inst in enumerate(midi.instruments):
        mix = settings.mixes[index] if index < len(settings.mixes) else TrackMix()
        track = np.zeros_like(mixbus)
        pedals = _pedal_intervals(inst) if settings.sustain_pedal else []
        name = 'drums' if inst.is_drum else (mix.instrument or instrument_for_program(inst.program))
        label, program, model = INSTRUMENTS.get(name, ('Drum kit', 0, 'drums'))
        for k, note in enumerate(inst.notes):
            vel = int(np.clip(round(note.velocity * settings.velocity_scale), 1, 127))
            start = int(note.start * SR)
            seed = (index * 7919 + k * 104729 + note.pitch) % (2 ** 32)
            if inst.is_drum:
                part = font.render_note(128, inst.program, note.pitch, vel, .25, SR) if font else _pan(synth_drum(note.pitch, vel, seed), 0)
            else:
                end = _pedal_end(note.end, pedals)
                hold = max(end - note.start, .03)
                env = settings.envelope.as_dict() if settings.envelope else None
                if font:
                    part = font.render_note(0, program, note.pitch, vel, hold, SR, env)
                else:
                    part = _pan(synth_note(model, note.pitch, vel, hold, settings.envelope, seed), 0)
            _place(track, part, start)
        if not inst.is_drum and settings.filter_cutoff < 19000:
            track = sf2.lowpass(track, SR, settings.filter_cutoff, settings.filter_resonance)
        track = _apply_pan(track, mix.pan) * float(np.clip(mix.volume, 0, 2))
        mixbus += track
        used.append({'name': inst.name, 'instrument': name, 'label': label,
                     'preset': (font.preset_name(128 if inst.is_drum else 0, inst.program if inst.is_drum else program)
                                if font else f'built-in {model} model')})
    mixbus = _trim(reverb(_trim(mixbus, midi), settings.reverb), midi)
    out, stats = master(mixbus, settings.stereo_width)
    return out, {'backend': backend, 'soundfont': font.name if font else None, 'tracks': used, **stats}


def wav_bytes(stereo: np.ndarray, sr: int = SR) -> bytes:
    pcm = (np.clip(stereo, -1, 1) * 32767).round().astype('<i2').T.copy()
    buffer = io.BytesIO()
    with wave.open(buffer, 'wb') as w:
        w.setnchannels(stereo.shape[0]); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    return buffer.getvalue()


def write_wav(path: Path, stereo: np.ndarray, sr: int = SR):
    Path(path).write_bytes(wav_bytes(stereo, sr))


@lru_cache(maxsize=256)
def note_sample(instrument: str, pitch: int, velocity: int, backend: str = 'auto') -> bytes:
    """A single held note (no release tail) for the browser sampler."""
    if instrument not in INSTRUMENTS:
        raise KeyError(instrument)
    hold = 5.0 if instrument in SUSTAINING else 3.5
    _, program, model = INSTRUMENTS[instrument]
    font = soundfont() if backend_name(backend) == 'soundfont' else None
    if font:
        data = font.render_note(0, program, pitch, velocity, hold, SR, max_release=.05)
    else:
        data = _pan(synth_note(model, pitch, velocity, hold, None), 0)
    peak = float(np.abs(data).max()) or 1.0
    data = data * min(1.0, .9 / peak) if peak > .9 else data
    return wav_bytes(data.astype(np.float32))
