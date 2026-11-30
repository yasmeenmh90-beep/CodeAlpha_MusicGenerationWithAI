"""Rule-based song arranger around the trained LSTM melody.

Provenance is explicit: only the lead melody pitches come from the trained
neural network (the original LSTM checkpoint, or the optional genre LSTM when
its checkpoint exists). Everything else here - song structure, chord
progressions, chord-tone fitting, rhythmic variation, harmony voice, chord
accompaniment, bassline and drums - is deterministic, seed-driven music theory
rules. It is not learned and makes no claim to be.
"""
from __future__ import annotations

import random
import re
from dataclasses import dataclass

import pretty_midi as pm

import soundengine

STEPS_PER_BAR = 16
MAJOR = (0, 2, 4, 5, 7, 9, 11)
MINOR = (0, 2, 3, 5, 7, 8, 10)
PENTATONIC = {'major': (0, 2, 4, 7, 9), 'minor': (0, 3, 5, 7, 10)}

PROGRESSIONS = {
    'pop': ('I', 'V', 'vi', 'IV'),
    'doo-wop': ('I', 'vi', 'IV', 'V'),
    'canon': ('I', 'V', 'vi', 'iii', 'IV', 'I', 'IV', 'V'),
    'jazz': ('ii7', 'V7', 'Imaj7', 'vi7'),
    'blues': ('I7', 'I7', 'I7', 'I7', 'IV7', 'IV7', 'I7', 'I7', 'V7', 'IV7', 'I7', 'V7'),
    'epic': ('i', 'VI', 'III', 'VII'),
    'andalusian': ('i', 'VII', 'VI', 'V'),
    'melancholy': ('vi', 'IV', 'I', 'V'),
}
BRIDGES = {'major': ('IV', 'V', 'iii', 'vi'), 'minor': ('iv', 'v', 'VI', 'VII')}
STRUCTURES = {
    'loop': (('verse', 8),),
    'short': (('intro', 2), ('verse', 4), ('chorus', 4), ('bridge', 2), ('chorus', 4), ('outro', 2)),
    'standard': (('intro', 4), ('verse', 8), ('chorus', 8), ('verse', 8), ('chorus', 8),
                 ('bridge', 4), ('chorus', 8), ('outro', 4)),
}
BASS_STYLES = ('none', 'root', 'root-fifth', 'walking', 'octave')
DRUM_STYLES = ('none', 'pop', 'rock', 'hiphop', 'house', 'ballad', 'jazz')
HARMONY = ('none', 'thirds', 'sixths')
CHORD_STYLES = ('auto', 'sustain', 'pulse', 'arpeggio')

NUMERAL = re.compile(r'^(b|#)?(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(°|o|\+)?(maj7|7|sus2|sus4)?$')
DEGREES = {'i': 0, 'ii': 1, 'iii': 2, 'iv': 3, 'v': 4, 'vi': 5, 'vii': 6}


@dataclass
class SongSettings:
    root: int = 0
    scale: str = 'major'               # chromatic | major | minor | pentatonic
    progression: str = 'pop'
    custom_progression: str | None = None
    structure: str = 'short'
    harmony: str = 'thirds'
    bass_style: str = 'root-fifth'
    drum_style: str = 'pop'
    chord_style: str = 'auto'
    drum_fills: bool = True
    rhythm_variation: float = .5
    melody_instrument: str = 'piano'
    harmony_instrument: str | None = None
    chord_instrument: str = 'strings'
    bass_instrument: str = 'bass'
    sustain_pedal: bool = True


def mode_of(scale: str, progression: str) -> str:
    if scale == 'minor':
        return 'minor'
    if scale in ('major', 'pentatonic'):
        return 'major'
    return 'minor' if progression in ('epic', 'andalusian') else 'major'


def parse_chord(symbol: str, root: int, mode: str) -> tuple[int, tuple[int, ...]]:
    """Roman numeral -> (root pitch class, intervals). Numerals are relative to the key's mode."""
    match = NUMERAL.match(symbol.strip())
    if not match:
        raise ValueError(f'Unrecognised chord numeral: {symbol!r}')
    accidental, numeral, quality, ext = match.groups()
    scale = MINOR if mode == 'minor' else MAJOR
    pc = (root + scale[DEGREES[numeral.lower()]] + {'b': -1, '#': 1, None: 0}[accidental]) % 12
    if quality in ('°', 'o'):
        triad = (0, 3, 6)
    elif quality == '+':
        triad = (0, 4, 8)
    elif numeral.isupper():
        triad = (0, 4, 7)
    else:
        triad = (0, 3, 7)
    if ext == 'sus2':
        triad = (0, 2, 7)
    elif ext == 'sus4':
        triad = (0, 5, 7)
    elif ext == 'maj7':
        triad = triad + (11,)
    elif ext == '7':
        triad = triad + ((9,) if quality in ('°', 'o') else (10,))
    return pc, triad


def parse_progression(text: str) -> tuple[str, ...]:
    symbols = tuple(s for s in re.split(r'[\s,\-–|]+', text.strip()) if s)
    if not 1 <= len(symbols) <= 16:
        raise ValueError('A progression needs between 1 and 16 chords')
    for s in symbols:
        parse_chord(s, 0, 'major')
    return symbols


NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']


def chord_name(pc: int, intervals: tuple[int, ...]) -> str:
    third = 'm' if 3 in intervals and 6 not in intervals else ('°' if 6 in intervals else '')
    if 8 in intervals and 4 in intervals:
        third = '+'
    suffix = 'maj7' if 11 in intervals else ('7' if 10 in intervals or 9 in intervals and 6 in intervals else '')
    if intervals[:3] == (0, 2, 7):
        third, suffix = '', 'sus2'
    if intervals[:3] == (0, 5, 7):
        third, suffix = '', 'sus4'
    return NAMES[pc] + third + suffix


def _in_range(pitch: int, low: int, high: int) -> int:
    while pitch < low:
        pitch += 12
    while pitch > high:
        pitch -= 12
    return pitch


def _nearest(pitch: int, pcs: set[int]) -> int:
    return min((p for p in range(max(0, pitch - 6), min(127, pitch + 6) + 1) if p % 12 in pcs),
               key=lambda p: (abs(p - pitch), p), default=pitch)


def _voicing(pcs: list[int], previous: list[int] | None, low: int = 52, high: int = 72) -> list[int]:
    """Choose the inversion inside [low, high] with the smoothest voice leading."""
    options = []
    for inversion in range(len(pcs)):
        order = pcs[inversion:] + pcs[:inversion]
        base = _in_range(order[0], low, low + 11)
        notes, last = [base], base
        for pc in order[1:]:
            p = last + ((pc - last) % 12 or 12)
            notes.append(p); last = p
        if notes[-1] <= high + 4:
            options.append(notes)
    if not options:
        options = [[_in_range(pc, low, high) for pc in pcs]]
    if previous is None:
        return min(options, key=lambda v: abs(sum(v) / len(v) - (low + high) / 2))
    return min(options, key=lambda v: sum(min(abs(a - b) for b in previous) for a in v))


@dataclass
class Section:
    name: str
    bars: int
    start_bar: int


def plan(structure: str) -> list[Section]:
    out, bar = [], 0
    for name, bars in STRUCTURES[structure]:
        out.append(Section(name, bars, bar)); bar += bars
    return out


def melody_steps_needed(structure: str) -> dict[str, int]:
    """AI material required per section type (16th-note tokens)."""
    sections = dict(STRUCTURES[structure])
    need = {'verse': sections.get('verse', 0) * STEPS_PER_BAR}
    if 'chorus' in sections:
        need['chorus'] = max(4, sections['chorus'] // 2) * STEPS_PER_BAR  # chorus hook repeats
    if 'bridge' in sections:
        need['bridge'] = sections['bridge'] * STEPS_PER_BAR
    return need


def _tokens_to_notes(tokens: list[int], rng: random.Random, variation: float) -> list[list[int]]:
    """Merge 16th-step tokens into [start_step, length, pitch] with seeded rhythmic variation."""
    notes, start = [], 0
    for k in range(1, len(tokens) + 1):
        if k == len(tokens) or tokens[k] != tokens[start]:
            if tokens[start] < 128:
                notes.append([start, k - start, tokens[start]])
            start = k
    out = []
    for bar in range(0, len(tokens), STEPS_PER_BAR):
        bar_notes = [n for n in notes if bar <= n[0] < bar + STEPS_PER_BAR]
        roll = rng.random()
        for n in bar_notes:
            s, length, p = n
            if roll < variation * .35 and s % 2 == 1 and length == 1:
                continue  # thin out to an 8th-note feel
            if roll > 1 - variation * .3 and s % 4 == 0 and length >= 2 and rng.random() < .5:
                s = max(bar, s - 1)  # syncopated anticipation of the beat
                length += 1
            length = min(length, 8)  # break very long held tokens into singable lengths
            out.append([s, length, p])
        if (bar // STEPS_PER_BAR) % 2 == 1 and out and variation > 0:
            last = out[-1]
            phrase_end = bar + STEPS_PER_BAR
            if last[0] + last[1] >= phrase_end - 2:
                last[1] = max(1, min(last[1], phrase_end - 2 - last[0]))  # breath at phrase ends
    cleaned = []
    for n in sorted(out):
        if cleaned and cleaned[-1][0] + cleaned[-1][1] > n[0]:
            cleaned[-1][1] = n[0] - cleaned[-1][0]
            if cleaned[-1][1] <= 0:
                cleaned.pop()
        cleaned.append(n)
    if not cleaned:  # the model produced only rests; keep something audible
        cleaned = [[0, 4, 72]]
    return cleaned


def _scale_degree_shift(pitch: int, steps: int, root: int, scale: tuple[int, ...]) -> int:
    pcs = sorted((root + s) % 12 for s in scale)
    p = pitch
    direction = 1 if steps > 0 else -1
    moved = 0
    while moved < abs(steps):
        p += direction
        if p % 12 in pcs:
            moved += 1
    return p


def arrange(tokens: dict[str, list[int]], bpm: int, seed: int, song: SongSettings,
            melody_source: str = 'Original LSTM') -> tuple[pm.PrettyMIDI, dict]:
    mode = mode_of(song.scale, song.progression)
    if song.progression in ('epic', 'andalusian') and not song.custom_progression:
        mode = 'minor'  # these progressions are written in minor numerals
    scale = MINOR if mode == 'minor' else MAJOR
    melody_pcs = set((song.root + s) % 12 for s in (PENTATONIC[mode] if song.scale == 'pentatonic' else scale))
    symbols = parse_progression(song.custom_progression) if song.custom_progression else PROGRESSIONS[song.progression]
    bridge_symbols = BRIDGES[mode]
    sections = plan(song.structure)
    step = 60 / bpm / 4
    bar_seconds = step * STEPS_PER_BAR
    rng = {name: random.Random(f'{seed}:{name}') for name in ('melody', 'chords', 'bass', 'drums', 'human')}

    def chord_at(bar: int, section: Section):
        local = bar - section.start_bar
        if section.name == 'bridge':
            symbol = bridge_symbols[local % len(bridge_symbols)]
        elif section.name == 'outro' and local == section.bars - 1:
            symbol = 'i' if mode == 'minor' else 'I'
        else:
            symbol = symbols[local % len(symbols)]
        pc, intervals = parse_chord(symbol, song.root, mode)
        return symbol, pc, intervals

    def ins(name: str, key: str, drum: bool = False) -> pm.Instrument:
        program = 0 if drum else soundengine.INSTRUMENTS[key][1]
        return pm.Instrument(program=program, is_drum=drum, name=name)

    melody = ins(f'AI Melody · {melody_source}', song.melody_instrument)
    harmony = ins('Harmony · rule-based', song.harmony_instrument or song.melody_instrument)
    chords = ins('Chords · rule-based', song.chord_instrument)
    bass = ins('Bass · rule-based', song.bass_instrument)
    drums = ins('Drums · rule-based', 'piano', drum=True)

    def vel(base: int, spread: int = 6) -> int:
        return max(1, min(127, base + rng['human'].randint(-spread, spread)))

    material = {kind: _tokens_to_notes(seq, rng['melody'], song.rhythm_variation) for kind, seq in tokens.items()}
    chord_log, section_log = [], []
    previous_voicing = None
    for section in sections:
        start_time = section.start_bar * bar_seconds
        section_log.append({'name': section.name, 'bars': section.bars, 'start': round(start_time, 4),
                            'end': round((section.start_bar + section.bars) * bar_seconds, 4)})
        energy = {'intro': .45, 'verse': .65, 'chorus': .9, 'bridge': .6, 'outro': .5}[section.name]
        # ---------------- melody (AI pitches, rule-based fitting)
        if section.name in ('verse', 'chorus', 'bridge', 'outro'):
            if section.name == 'outro':
                source = material.get('chorus') or material['verse']
                source_len = 2 * STEPS_PER_BAR
                source = [n for n in source if n[0] < source_len]
            else:
                source = material.get(section.name) or material['verse']
                source_len = max((n[0] + n[1] for n in source), default=STEPS_PER_BAR)
                source_len = -(-source_len // STEPS_PER_BAR) * STEPS_PER_BAR
            low, high = (65, 86) if section.name == 'chorus' else (60, 81)
            total_steps = section.bars * STEPS_PER_BAR
            offset = 0
            while offset < total_steps:
                for s, length, p in source:
                    abs_step = offset + s
                    if abs_step >= total_steps:
                        break
                    length = min(length, total_steps - abs_step)
                    bar = section.start_bar + abs_step // STEPS_PER_BAR
                    _, cpc, civ = chord_at(bar, section)
                    chord_pcs = {(cpc + i) % 12 for i in civ}
                    pitch = _in_range(p, low, high)
                    strong = abs_step % 4 == 0 and length >= 2
                    pitch = _nearest(pitch, chord_pcs if strong else melody_pcs)
                    if section.name == 'outro' and abs_step >= total_steps - STEPS_PER_BAR:
                        continue
                    t0 = start_time + abs_step * step
                    v = vel(int(72 + 22 * energy) + (8 if abs_step % 4 == 0 else -4))
                    melody.notes.append(pm.Note(v, pitch, t0, t0 + length * step * .95))
                    if song.harmony != 'none' and section.name in ('chorus', 'bridge', 'outro'):
                        shift = -2 if song.harmony == 'thirds' else -5
                        hp = _scale_degree_shift(pitch, shift, song.root, scale)
                        harmony.notes.append(pm.Note(max(1, v - 18), hp, t0, t0 + length * step * .95))
                offset += source_len
            if section.name == 'outro':
                tonic = _in_range(song.root + 72, low, high)
                t0 = start_time + (total_steps - STEPS_PER_BAR) * step
                melody.notes.append(pm.Note(vel(80), tonic, t0, t0 + bar_seconds * .98))
        # ---------------- chords, bass, drums per bar
        for local in range(section.bars):
            bar = section.start_bar + local
            symbol, pc, intervals = chord_at(bar, section)
            t_bar = bar * bar_seconds
            chord_log.append({'bar': bar + 1, 'time': round(t_bar, 4), 'numeral': symbol,
                              'name': chord_name(pc, intervals), 'section': section.name})
            voicing = _voicing([(pc + i) % 12 for i in intervals], previous_voicing)
            previous_voicing = voicing
            style = song.chord_style
            if style == 'auto':
                style = {'intro': 'arpeggio', 'verse': 'pulse', 'chorus': 'sustain',
                         'bridge': 'arpeggio', 'outro': 'sustain'}[section.name]
            last_bar = section.name == 'outro' and local == section.bars - 1
            cv = int(48 + 30 * energy)
            if style == 'sustain' or last_bar:
                hold = bar_seconds * (1.9 if last_bar else .98)
                for p in voicing + ([voicing[0] + 12] if section.name == 'chorus' else []):
                    chords.notes.append(pm.Note(vel(cv), p, t_bar, t_bar + hold))
            elif style == 'pulse':
                hits = rng['chords'].choice(((0, 6, 10), (0, 4, 8, 12), (0, 3, 6, 10, 12)))
                for i, h in enumerate(hits):
                    end = hits[i + 1] if i + 1 < len(hits) else STEPS_PER_BAR
                    for p in voicing:
                        chords.notes.append(pm.Note(vel(cv + (6 if h == 0 else 0)), p, t_bar + h * step,
                                                    t_bar + (end - .3) * step))
            else:
                pattern = voicing + [voicing[0] + 12] + voicing[1:][::-1]
                for i in range(8):
                    p = pattern[i % len(pattern)]
                    chords.notes.append(pm.Note(vel(cv - 4), p, t_bar + i * 2 * step, t_bar + (i * 2 + 1.9) * step))
            if song.sustain_pedal and song.chord_instrument in soundengine.PEDAL_INSTRUMENTS:
                chords.control_changes.append(pm.ControlChange(64, 0, t_bar))
                chords.control_changes.append(pm.ControlChange(64, 127, t_bar + .01))

            # bass
            if song.bass_style != 'none':
                root_note = _in_range(pc + 36, 31, 47)
                fifth = root_note + 7 if root_note + 7 <= 50 else root_note - 5
                bv = int(70 + 25 * energy)
                if last_bar or section.name == 'intro' and local == 0:
                    pattern = [(0, 16, root_note)]
                elif song.bass_style == 'root':
                    pattern = [(0, 8, root_note), (8, 8, root_note)]
                elif song.bass_style == 'root-fifth':
                    pattern = [(0, 4, root_note), (4, 4, fifth), (8, 4, root_note), (12, 4, fifth)]
                elif song.bass_style == 'octave':
                    pattern = [(i * 2, 2, root_note + (12 if i % 2 else 0)) for i in range(8)]
                else:  # walking
                    nxt_bar = bar + 1
                    owner = next((s for s in sections if s.start_bar <= nxt_bar < s.start_bar + s.bars), section)
                    _, npc, _ = chord_at(nxt_bar, owner) if nxt_bar < sum(s.bars for s in sections) else (None, pc, None)
                    target = _in_range(npc + 36, 31, 47)
                    third = root_note + intervals[1]
                    approach = target + (1 if rng['bass'].random() < .5 else -1)
                    pattern = [(0, 4, root_note), (4, 4, third), (8, 4, fifth), (12, 4, approach)]
                for s, length, p in pattern:
                    bass.notes.append(pm.Note(vel(bv + (8 if s == 0 else 0)), p, t_bar + s * step,
                                              t_bar + (s + length * .92) * step))

            # drums
            if song.drum_style != 'none':
                _drum_bar(drums, song.drum_style, section, local, t_bar, step, energy, song.drum_fills, vel)

    midi = pm.PrettyMIDI(initial_tempo=bpm)
    tracks = []
    for inst, role, source, key in (
            (melody, 'melody', 'neural', song.melody_instrument),
            (harmony, 'harmony', 'rule-based', song.harmony_instrument or song.melody_instrument),
            (chords, 'chords', 'rule-based', song.chord_instrument),
            (bass, 'bass', 'rule-based', song.bass_instrument),
            (drums, 'drums', 'rule-based', 'drums')):
        if inst.notes:
            inst.notes.sort(key=lambda n: (n.start, n.pitch))
            midi.instruments.append(inst)
            tracks.append({'name': inst.name, 'role': role, 'source': source, 'instrument': key,
                           'program': inst.program, 'is_drum': inst.is_drum, 'notes': len(inst.notes)})
    meta = {'sections': section_log, 'chords': chord_log, 'tracks': tracks, 'mode': mode,
            'max_polyphony': max_polyphony(midi), 'melody_source': melody_source,
            'progression': list(symbols)}
    return midi, meta


DRUMS = {
    'pop': {36: (0, 8, 10), 38: (4, 12), 42: (0, 2, 4, 6, 8, 10, 12, 14)},
    'rock': {36: (0, 6, 8), 38: (4, 12), 42: (0, 2, 4, 6, 8, 10, 12, 14)},
    'hiphop': {36: (0, 3, 10), 38: (4, 12), 42: tuple(range(16))},
    'house': {36: (0, 4, 8, 12), 39: (4, 12), 46: (2, 6, 10, 14), 42: (0, 1, 3, 5, 7, 9, 11, 13, 15)},
    'ballad': {36: (0, 10), 37: (12,), 42: (0, 4, 8, 12)},
    'jazz': {51: (0, 4, 6, 8, 12, 14), 44: (4, 12), 36: (0,)},
}


def _drum_bar(drums, style, section, local, t_bar, step, energy, fills, vel):
    pattern = dict(DRUMS[style])
    last_in_section = local == section.bars - 1
    if section.name == 'intro':
        pattern = {k: v for k, v in pattern.items() if k in (42, 44, 51, 46)}
        if last_in_section:
            pattern[36] = (0,)
    elif section.name == 'bridge':
        pattern = {k: v for k, v in pattern.items() if k not in (38, 39, 37)}
        pattern[38] = (8,)
    elif section.name == 'outro' and last_in_section:
        pattern = {36: (0,), 49: (0,)}
    if section.name == 'chorus' and local == 0 or section.name == 'verse' and local == 0 and section.start_bar > 0:
        pattern[49] = (0,)
    if section.name == 'chorus' and 46 not in pattern and style in ('pop', 'rock'):
        pattern[46] = (14,)
    fill = fills and last_in_section and section.name not in ('outro',) and section.bars > 1
    for key, steps in pattern.items():
        for s in steps:
            if fill and s >= 12 and key in (38, 39, 37, 42, 46):
                continue
            accent = 10 if s % 4 == 0 else (-12 if key in (42, 44) and s % 2 else 0)
            t = t_bar + s * step
            if style == 'jazz' and s % 4 == 2:
                t += step * .33  # swung off-beat (triplet feel)
            base = 100 if key in (36, 38, 39, 49) else 72
            drums.notes.append(pm.Note(vel(int(base * (.75 + .3 * energy)) + accent), key, t, t + step * .9))
    if fill:
        for i, (s, key) in enumerate(((12, 38), (13, 50), (14, 47), (15, 45))):
            drums.notes.append(pm.Note(vel(78 + i * 8), key, t_bar + s * step, t_bar + (s + .9) * step))


def max_polyphony(midi: pm.PrettyMIDI, include_drums: bool = False) -> int:
    events = []
    for inst in midi.instruments:
        if inst.is_drum and not include_drums:
            continue
        for n in inst.notes:
            events.append((n.start, 1)); events.append((n.end, -1))
    events.sort(key=lambda e: (e[0], e[1]))
    level = best = 0
    for _, delta in events:
        level += delta; best = max(best, level)
    return best
