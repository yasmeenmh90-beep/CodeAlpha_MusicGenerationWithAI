"""Minimal SoundFont 2 reader and offline sample renderer (numpy only).

Supports the parts of SF2 that matter most for realistic playback: preset and
instrument zones (with global zones), key/velocity ranges, sample root key and
tuning, loop modes, sample address offsets, pan, initial attenuation, the
volume envelope (delay/attack/hold/decay/sustain/release), a static low-pass
filter from initialFilterFc/Q, and the default velocity modulators.

Not implemented: custom modulators (pmod/imod), the modulation envelope and
LFOs, chorus/reverb sends and 24-bit sm24 data. Banks that rely heavily on
those features will sound simpler than in a fully compliant synthesizer.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

# Generator operator ids from the SF2.04 specification.
START_OFS, END_OFS, STARTLOOP_OFS, ENDLOOP_OFS, START_COARSE = 0, 1, 2, 3, 4
END_COARSE, FILTER_FC, FILTER_Q, PAN = 12, 8, 9, 17
DELAY_VOL, ATTACK_VOL, HOLD_VOL, DECAY_VOL, SUSTAIN_VOL, RELEASE_VOL = 33, 34, 35, 36, 37, 38
KEY_TO_HOLD, KEY_TO_DECAY = 39, 40
INSTRUMENT, KEY_RANGE, VEL_RANGE, STARTLOOP_COARSE = 41, 43, 44, 45
KEYNUM, VELOCITY, ATTENUATION, ENDLOOP_COARSE = 46, 47, 48, 50
COARSE_TUNE, FINE_TUNE, SAMPLE_ID, SAMPLE_MODES, SCALE_TUNING, ROOT_KEY = 51, 52, 53, 54, 56, 58

DEFAULTS = {FILTER_FC: 13500, FILTER_Q: 0, PAN: 0, DELAY_VOL: -12000, ATTACK_VOL: -12000,
            HOLD_VOL: -12000, DECAY_VOL: -12000, SUSTAIN_VOL: 0, RELEASE_VOL: -12000,
            ATTENUATION: 0, COARSE_TUNE: 0, FINE_TUNE: 0, SAMPLE_MODES: 0, SCALE_TUNING: 100,
            ROOT_KEY: -1, KEYNUM: -1, VELOCITY: -1, KEY_TO_HOLD: 0, KEY_TO_DECAY: 0}
RANGE_GENS = {KEY_RANGE, VEL_RANGE}
# Generators that are not additive at preset level (spec 8.5).
NON_ADDITIVE = {START_OFS, END_OFS, STARTLOOP_OFS, ENDLOOP_OFS, START_COARSE, END_COARSE,
                STARTLOOP_COARSE, ENDLOOP_COARSE, KEYNUM, VELOCITY, SAMPLE_MODES, ROOT_KEY,
                SAMPLE_ID, INSTRUMENT}


@dataclass
class Sample:
    name: str
    start: int
    end: int
    loop_start: int
    loop_end: int
    rate: int
    root: int
    correction: int


@dataclass
class Zone:
    gens: dict[int, int] = field(default_factory=dict)
    key: tuple[int, int] = (0, 127)
    vel: tuple[int, int] = (0, 127)


@dataclass
class Region:
    """A fully resolved sample region for one key/velocity pair."""
    sample: Sample
    gens: dict[int, int]

    def g(self, op: int) -> int:
        return self.gens.get(op, DEFAULTS.get(op, 0))


def _timecents(tc: int) -> float:
    return 0.0 if tc <= -12000 else float(2.0 ** (tc / 1200))


def _chunks(data: bytes, offset: int, end: int):
    while offset + 8 <= end:
        cid, size = data[offset:offset + 4], struct.unpack_from('<I', data, offset + 4)[0]
        yield cid, offset + 8, size
        offset += 8 + size + (size & 1)


def _zones(bags, gens, first: int, last: int, terminal: int) -> tuple[Zone | None, list[Zone]]:
    zones, global_zone = [], None
    for b in range(first, last):
        zone = Zone()
        for oper, amount in gens[bags[b]:bags[b + 1]]:
            if oper == KEY_RANGE:
                zone.key = (amount & 0xFF, amount >> 8 & 0xFF)
            elif oper == VEL_RANGE:
                zone.vel = (amount & 0xFF, amount >> 8 & 0xFF)
            else:
                zone.gens[oper] = amount - 65536 if amount >= 32768 and oper not in (INSTRUMENT, SAMPLE_ID) else amount
        if terminal not in zone.gens:
            if b == first and global_zone is None:
                global_zone = zone
            continue
        zones.append(zone)
    return global_zone, zones


class SoundFont:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        data = self.path.read_bytes()
        if data[:4] != b'RIFF' or data[8:12] != b'sfbk':
            raise ValueError('Not a SoundFont 2 file')
        self.name = self.path.stem
        pdta = {}
        smpl = None
        for cid, start, size in _chunks(data, 12, len(data)):
            if cid != b'LIST':
                continue
            kind = data[start:start + 4]
            for sub, s2, n2 in _chunks(data, start + 4, start + size):
                if kind == b'sdta' and sub == b'smpl':
                    smpl = np.frombuffer(data, dtype='<i2', count=n2 // 2, offset=s2)
                elif kind == b'pdta':
                    pdta[sub.decode()] = data[s2:s2 + n2]
                elif kind == b'INFO' and sub == b'INAM':
                    self.name = data[s2:s2 + n2].split(b'\0')[0].decode('latin-1').strip() or self.name
        if smpl is None or not pdta:
            raise ValueError('SoundFont is missing sample or preset data')
        self.data = smpl.astype(np.float32) / 32768.0

        def records(name, fmt):
            size = struct.calcsize(fmt)
            raw = pdta[name]
            return [struct.unpack_from(fmt, raw, i) for i in range(0, len(raw) - size + 1, size)]

        def bag_list(name):
            return [r[0] for r in records(name, '<HH')]

        def gen_list(name):
            return [(o, a) for o, a in records(name, '<HH')]

        self.samples: list[Sample] = []
        for r in records('shdr', '<20sIIIIIBbHH')[:-1]:
            self.samples.append(Sample(r[0].split(b'\0')[0].decode('latin-1'), r[1], r[2], r[3], r[4],
                                       r[5] or 44100, r[6], r[7]))
        ibag, igen = bag_list('ibag'), gen_list('igen')
        insts = records('inst', '<20sH')
        self.instruments = []
        for i in range(len(insts) - 1):
            self.instruments.append(_zones(ibag, igen, insts[i][1], insts[i + 1][1], SAMPLE_ID))
        pbag, pgen = bag_list('pbag'), gen_list('pgen')
        phdr = records('phdr', '<20sHHHIII')
        self.presets: dict[tuple[int, int], tuple[str, Zone | None, list[Zone]]] = {}
        for i in range(len(phdr) - 1):
            name, program, bank, bag = phdr[i][:4]
            g, zones = _zones(pbag, pgen, bag, phdr[i + 1][3], INSTRUMENT)
            self.presets[(bank, program)] = (name.split(b'\0')[0].decode('latin-1'), g, zones)
        self._cache: dict[tuple, list[Region]] = {}

    def preset_name(self, bank: int, program: int) -> str | None:
        found = self.presets.get((bank, program))
        return found[0] if found else None

    def regions(self, bank: int, program: int, key: int, velocity: int) -> list[Region]:
        cache_key = (bank, program, key, velocity)
        if cache_key in self._cache:
            return self._cache[cache_key]
        preset = self.presets.get((bank, program)) or self.presets.get((bank, 0)) or self.presets.get((0, program))
        if preset is None:
            preset = self.presets.get((0, 0)) or next(iter(self.presets.values()))
        _, pglobal, pzones = preset
        found = []
        for pz in pzones:
            pkey = pz.key if pz.key != (0, 127) or pglobal is None else pglobal.key
            pvel = pz.vel if pz.vel != (0, 127) or pglobal is None else pglobal.vel
            if not (pkey[0] <= key <= pkey[1] and pvel[0] <= velocity <= pvel[1]):
                continue
            pgens = {**(pglobal.gens if pglobal else {}), **pz.gens}
            index = pgens.get(INSTRUMENT, -1)
            if not 0 <= index < len(self.instruments):
                continue
            iglobal, izones = self.instruments[index]
            for iz in izones:
                ikey = iz.key if iz.key != (0, 127) or iglobal is None else iglobal.key
                ivel = iz.vel if iz.vel != (0, 127) or iglobal is None else iglobal.vel
                if not (ikey[0] <= key <= ikey[1] and ivel[0] <= velocity <= ivel[1]):
                    continue
                gens = {**(iglobal.gens if iglobal else {}), **iz.gens}
                for op, value in pgens.items():
                    if op not in NON_ADDITIVE:
                        gens[op] = gens.get(op, DEFAULTS.get(op, 0)) + value
                sid = gens.get(SAMPLE_ID, -1)
                if 0 <= sid < len(self.samples):
                    found.append(Region(self.samples[sid], gens))
        self._cache[cache_key] = found
        return found

    def render_note(self, bank: int, program: int, key: int, velocity: int, hold: float, sr: int = 44100,
                    envelope: dict | None = None, max_release: float = 2.5) -> np.ndarray:
        """Render one note held for `hold` seconds plus its release, as stereo float32 (2, n)."""
        regions = self.regions(bank, program, key, velocity)
        if not regions:
            return np.zeros((2, 1), dtype=np.float32)
        parts = [self._render_region(r, key, velocity, hold, sr, envelope, max_release) for r in regions]
        size = max(p.shape[1] for p in parts)
        out = np.zeros((2, size), dtype=np.float32)
        for p in parts:
            out[:, :p.shape[1]] += p
        return out

    def _render_region(self, r: Region, key: int, velocity: int, hold: float, sr: int,
                       envelope: dict | None, max_release: float) -> np.ndarray:
        s = r.sample
        start = s.start + r.g(START_OFS) + 32768 * r.g(START_COARSE)
        end = s.end + r.g(END_OFS) + 32768 * r.g(END_COARSE)
        loop_start = s.loop_start + r.g(STARTLOOP_OFS) + 32768 * r.g(STARTLOOP_COARSE)
        loop_end = s.loop_end + r.g(ENDLOOP_OFS) + 32768 * r.g(ENDLOOP_COARSE)
        end = min(max(start + 2, end), len(self.data))
        mode = r.g(SAMPLE_MODES) & 3
        looping = mode in (1, 3) and start <= loop_start < loop_end - 1 <= end

        root = r.g(ROOT_KEY) if r.g(ROOT_KEY) >= 0 else s.root
        if not 0 <= root <= 127:
            root = 60
        playkey = r.g(KEYNUM) if r.g(KEYNUM) >= 0 else key
        cents = (playkey - root) * r.g(SCALE_TUNING) + r.g(COARSE_TUNE) * 100 + r.g(FINE_TUNE) + s.correction
        step = 2.0 ** (cents / 1200) * s.rate / sr

        # Volume envelope (native values unless the caller overrides them).
        if envelope:
            delay, hold_t = 0.0, 0.0
            attack = float(envelope['attack'])
            decay = float(envelope['decay'])
            sustain = float(np.clip(envelope['sustain'], 0.0, 1.0))
            release = float(envelope['release'])
        else:
            delay = _timecents(r.g(DELAY_VOL))
            attack = _timecents(r.g(ATTACK_VOL))
            hold_t = _timecents(r.g(HOLD_VOL) + r.g(KEY_TO_HOLD) * (60 - key))
            decay_full = _timecents(r.g(DECAY_VOL) + r.g(KEY_TO_DECAY) * (60 - key))
            sus_cb = float(np.clip(r.g(SUSTAIN_VOL), 0, 1440))
            sustain = 10 ** (-sus_cb / 200)
            decay = decay_full * sus_cb / 1000  # spec: decay time is for a 100 dB fall
            release = _timecents(r.g(RELEASE_VOL))
        release = min(max(release, 0.006), max_release)
        on_n = int(round(hold * sr))
        if not looping:
            natural = int((end - start) / step)
            on_n = min(on_n, natural)
        total = on_n + int(release * sr)
        if not looping:
            total = min(total, int((end - start) / step))
        total = max(total, 2)

        pos = start + step * np.arange(total, dtype=np.float64)
        if looping:
            length = loop_end - loop_start
            over = pos >= loop_end
            pos[over] = loop_start + np.mod(pos[over] - loop_start, length)
        idx = np.minimum(pos.astype(np.int64), end - 2)
        frac = (pos - idx).astype(np.float32)
        wave = self.data[idx] * (1 - frac) + self.data[idx + 1] * frac

        t = np.arange(total, dtype=np.float32) / sr
        env = np.full(total, sustain, dtype=np.float32)
        a0, a1 = delay, delay + max(attack, 0.001)
        h1 = a1 + hold_t
        d1 = h1 + decay
        env[t < a0] = 0.0
        m = (t >= a0) & (t < a1)
        env[m] = (t[m] - a0) / (a1 - a0)
        env[(t >= a1) & (t < h1)] = 1.0
        if decay > 0:
            m = (t >= h1) & (t < d1)
            # Linear in dB from 0 dB to the sustain level.
            sus_db = 20 * np.log10(max(sustain, 1e-5))
            env[m] = 10 ** ((sus_db * (t[m] - h1) / decay) / 20)
        if on_n < total:
            level = env[max(on_n - 1, 0)]
            rt = t[on_n:] - t[on_n]
            env[on_n:] = level * 10 ** (-5 * rt / release)  # 100 dB over the release time
        env[-min(64, total):] *= np.linspace(1, 0, min(64, total), dtype=np.float32)

        atten_cb = 0.4 * r.g(ATTENUATION)  # EMU/FluidSynth convention
        vel_gain = (velocity / 127.0) ** 2  # default velocity-to-attenuation modulator (approx.)
        gain = vel_gain * 10 ** (-atten_cb / 200)
        mono = wave * env * gain

        fc = r.g(FILTER_FC) - 2400 * (1 - velocity / 127)  # default velocity-to-cutoff modulator
        if r.g(FILTER_FC) < 13500 and fc < 13500:
            hz = 8.176 * 2 ** (fc / 1200)
            q_db = r.g(FILTER_Q) / 10
            mono = lowpass(mono, sr, hz, 10 ** (q_db / 20) * 0.7071)

        pan = float(np.clip(r.g(PAN) / 500, -1, 1))
        left, right = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        return np.stack((mono * left, mono * right)).astype(np.float32)


def lowpass(x: np.ndarray, sr: int, cutoff: float, q: float = 0.7071) -> np.ndarray:
    """Zero-phase biquad low-pass magnitude response applied in the frequency domain."""
    cutoff = float(np.clip(cutoff, 20, sr / 2 - 100))
    n = x.shape[-1]
    size = 1 << int(np.ceil(np.log2(max(n, 2))))
    spec = np.fft.rfft(x, size, axis=-1)
    w0 = 2 * np.pi * cutoff / sr
    alpha = np.sin(w0) / (2 * max(q, 0.1))
    cos = np.cos(w0)
    b = np.array([(1 - cos) / 2, 1 - cos, (1 - cos) / 2])
    a = np.array([1 + alpha, -2 * cos, 1 - alpha])
    z = np.exp(-1j * np.linspace(0, np.pi, spec.shape[-1]))
    h = (b[0] + b[1] * z + b[2] * z * z) / (a[0] + a[1] * z + a[2] * z * z)
    return np.fft.irfft(spec * np.abs(h), size, axis=-1)[..., :n].astype(np.float32)
