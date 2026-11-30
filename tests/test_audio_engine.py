"""Audio-engine QA: real generation, rendering, WAV/MIDI verification and determinism."""
import io
import struct
import wave

import numpy as np
import pretty_midi as pm
import pytest
from fastapi.testclient import TestClient

import api
import arranger
import sf2
import soundengine

client = TestClient(api.app)
HAS_SOUNDFONT = soundengine.soundfont() is not None
SONG = {"mode": "song", "structure": "short", "bpm": 150, "seed": 11, "scale": "major", "root": 2,
        "progression": "pop", "drum_style": "rock", "bass_style": "walking", "harmony": "thirds"}


@pytest.fixture(autouse=True)
def outputs(monkeypatch, tmp_path):
    monkeypatch.setattr(api, "ROOT", tmp_path)
    return tmp_path


def read_wav(data: bytes):
    with wave.open(io.BytesIO(data)) as w:
        assert w.getsampwidth() == 2
        frames = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2")
        return w.getframerate(), w.getnchannels(), frames.reshape(-1, w.getnchannels()).T.astype(np.float32) / 32768


def band_profile(audio: np.ndarray, sr: int) -> np.ndarray:
    """Energy (dB) in octave bands from 63 Hz to 16 kHz, relative to the total."""
    spectrum = np.abs(np.fft.rfft(audio.mean(axis=0))) ** 2
    freqs = np.fft.rfftfreq(audio.shape[1], 1 / sr)
    edges = 44 * 2 ** np.arange(10)
    bands = np.array([spectrum[(freqs >= lo) & (freqs < lo * 2)].sum() for lo in edges])
    return 10 * np.log10(bands / bands.sum() + 1e-12)


def centroid(audio: np.ndarray, sr: int) -> float:
    mono = audio.mean(axis=0)
    spectrum = np.abs(np.fft.rfft(mono))
    freqs = np.fft.rfftfreq(len(mono), 1 / sr)
    return float((spectrum * freqs).sum() / (spectrum.sum() + 1e-12))


def generate(**body):
    response = client.post("/generate", json=body)
    assert response.status_code == 200, response.text
    track = response.json()
    wav = client.get(track["wav"]).content
    midi = client.get(track["midi"]).content
    return track, wav, midi


def test_song_wav_is_stereo_non_silent_and_unclipped():
    track, wav, _ = generate(**SONG)
    assert wav[:4] == b"RIFF" and wav[8:12] == b"WAVE"
    sr, channels, audio = read_wav(wav)
    assert (sr, channels) == (44100, 2)
    rms_db = 20 * np.log10(np.sqrt((audio ** 2).mean()))
    assert rms_db > -35, rms_db
    assert np.abs(audio).max() <= 10 ** (-1 / 20) + 1e-3  # normalised to -1 dBFS
    assert int((np.abs(audio) >= 32767 / 32768).sum()) == 0
    assert not np.allclose(audio[0], audio[1])  # genuine stereo, not duplicated mono
    assert abs(audio.shape[1] / sr - track["duration"]) < .01
    assert track["duration"] >= track["midi_duration"]


def test_song_midi_is_polyphonic_multitrack_with_structure():
    track, _, data = generate(**SONG)
    midi = pm.PrettyMIDI(io.BytesIO(data))
    names = [i.name for i in midi.instruments]
    assert len(midi.instruments) == 5
    assert names[0].startswith("AI Melody") and "LSTM" in names[0]
    assert all("rule-based" in n for n in names[1:])
    assert any(i.is_drum for i in midi.instruments)
    assert arranger.max_polyphony(midi) >= 4
    assert track["max_polyphony"] == arranger.max_polyphony(midi)
    assert [s["name"] for s in track["sections"]] == ["intro", "verse", "chorus", "bridge", "chorus", "outro"]
    assert len(track["chords"]) == 18
    assert track["chords"][2]["name"] == "D"  # bar 3 = verse bar 1 of I-V-vi-IV in D major
    assert {t["source"] for t in track["tracks"]} == {"neural", "rule-based"}
    bass = next(i for i in midi.instruments if i.name.startswith("Bass"))
    assert all(28 <= n.pitch <= 52 for n in bass.notes)
    melody = midi.instruments[0]
    durations = {round(n.end - n.start, 3) for n in melody.notes}
    assert len(durations) >= 3  # rhythmic variety, not a single repeated note length
    drums = next(i for i in midi.instruments if i.is_drum)
    assert {36, 38, 42} <= {n.pitch for n in drums.notes}


def test_song_generation_is_deterministic_for_a_seed():
    a, wav_a, midi_a = generate(**SONG)
    b, wav_b, midi_b = generate(**SONG)
    c, wav_c, _ = generate(**{**SONG, "seed": 12})
    assert a["tokens"] == b["tokens"] and a["chords"] == b["chords"]
    notes = lambda raw: [(i.name, n.pitch, round(n.start, 5), n.velocity)
                         for i in pm.PrettyMIDI(io.BytesIO(raw)).instruments for n in i.notes]
    assert notes(midi_a) == notes(midi_b)
    assert wav_a == wav_b
    assert wav_c != wav_a


@pytest.mark.parametrize("backend", ["synth"] + (["soundfont"] if HAS_SOUNDFONT else []))
def test_instrument_selection_changes_rendered_audio(backend):
    renders = {}
    for name in ("flute", "bass", "organ", "guitar"):
        track, wav, midi = generate(length=48, seed=5, instrument=name, backend=backend, reverb=0)
        assert pm.PrettyMIDI(io.BytesIO(midi)).instruments[0].program == soundengine.INSTRUMENTS[name][1]
        assert track["engine"]["backend"] == backend
        sr, _, audio = read_wav(wav)
        renders[name] = (wav, band_profile(audio, sr))
    wavs = [w for w, _ in renders.values()]
    assert len(set(wavs)) == len(wavs)
    names = list(renders)
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            # Same notes, different instrument: the timbre (octave-band energy) must differ audibly.
            assert np.abs(renders[a][1] - renders[b][1]).mean() > 1.5, (a, b)


def test_filter_envelope_and_velocity_shape_audio():
    base_track, base, _ = generate(length=48, seed=3, instrument="synth_lead", backend="synth", reverb=0)
    _, dark, _ = generate(length=48, seed=3, instrument="synth_lead", backend="synth", reverb=0, filter_cutoff=400)
    _, slow, _ = generate(length=48, seed=3, instrument="synth_lead", backend="synth", reverb=0,
                          envelope={"attack": 1.5, "decay": .2, "sustain": .5, "release": 1})
    sr, _, a = read_wav(base)
    _, _, d = read_wav(dark)
    _, _, s = read_wav(slow)
    assert centroid(d, sr) < centroid(a, sr) * .7
    first = int(.05 * sr)
    assert np.abs(s[:, :first]).max() < np.abs(a[:, :first]).max()


def test_reverb_and_stereo_width():
    _, dry, _ = generate(length=32, seed=8, backend="synth", reverb=0, stereo_width=0)
    _, wet, _ = generate(length=32, seed=8, backend="synth", reverb=.8)
    _, _, mono = read_wav(dry)
    _, _, stereo = read_wav(wet)
    assert np.allclose(mono[0], mono[1], atol=1 / 32768)
    assert stereo.shape[1] > mono.shape[1]  # reverb tail


def test_default_request_keeps_original_single_melody_behaviour():
    track, _, data = generate(length=16, seed=42)
    assert track["mode"] == "melody" and len(track["tokens"]) == 16
    midi = pm.PrettyMIDI(io.BytesIO(data))
    assert len(midi.instruments) == 1 and midi.instruments[0].program == 0
    assert track["melody_source"] == "Original LSTM"


def test_custom_progression_and_validation():
    track, _, _ = generate(**{**SONG, "structure": "loop", "custom_progression": "ii7 V7 Imaj7", "root": 0})
    assert [c["name"] for c in track["chords"][:3]] == ["Dm7", "G7", "Cmaj7"]
    assert client.post("/generate", json={**SONG, "custom_progression": "I Q IV"}).status_code == 422
    assert client.post("/generate", json={**SONG, "drum_style": "polka"}).status_code == 422


def test_chord_theory():
    assert arranger.parse_chord("V7", 0, "major") == (7, (0, 4, 7, 10))
    assert arranger.parse_chord("ii", 0, "major") == (2, (0, 3, 7))
    assert arranger.parse_chord("VI", 9, "minor") == (5, (0, 4, 7))  # F major in A minor
    assert arranger.parse_chord("bVII", 0, "major")[0] == 10


def test_instrument_note_endpoint():
    a = client.get("/instruments/violin/note?pitch=67&velocity=100")
    b = client.get("/instruments/piano/note?pitch=67&velocity=100")
    assert a.status_code == b.status_code == 200
    assert a.headers["content-type"] == "audio/wav"
    assert a.headers["x-sound-backend"] in ("soundfont", "synth")
    sr, channels, audio = read_wav(a.content)
    assert (sr, channels) == (44100, 2) and np.abs(audio).max() > .01
    assert a.content != b.content
    assert client.get("/instruments/kazoo/note").status_code == 422


def test_engine_endpoint_lists_instruments():
    body = client.get("/engine").json()
    assert {i["id"] for i in body["instruments"]} == set(soundengine.INSTRUMENTS)
    assert body["sample_rate"] == 44100 and body["channels"] == 2
    assert "rule-based" in body["provenance"]


def _tiny_soundfont() -> bytes:
    """A one-preset SF2: a looped 440 Hz sine (100-sample period at 44 kHz), root key 69."""
    rate, period = 44000, 100
    samples = (np.sin(2 * np.pi * np.arange(period * 44) / period) * 20000).astype("<i2")

    def chunk(cid, data):
        return cid + struct.pack("<I", len(data)) + data + (b"\0" if len(data) % 2 else b"")

    def lst(kind, *parts):
        return chunk(b"LIST", kind + b"".join(parts))

    info = lst(b"INFO", chunk(b"ifil", struct.pack("<HH", 2, 1)), chunk(b"INAM", b"Tiny Test\0"))
    sdta = lst(b"sdta", chunk(b"smpl", samples.tobytes() + b"\0" * 92))
    phdr = struct.pack("<20sHHHIII", b"Sine", 0, 0, 0, 0, 0, 0) + struct.pack("<20sHHHIII", b"EOP", 0, 0, 1, 0, 0, 0)
    pbag = struct.pack("<HH", 0, 0) + struct.pack("<HH", 1, 0)
    pmod = b"\0" * 10
    pgen = struct.pack("<HH", 41, 0) + struct.pack("<HH", 0, 0)
    inst = struct.pack("<20sH", b"Sine", 0) + struct.pack("<20sH", b"EOI", 1)
    ibag = struct.pack("<HH", 0, 0) + struct.pack("<HH", 2, 0)
    imod = b"\0" * 10
    igen = struct.pack("<HH", 54, 1) + struct.pack("<HH", 53, 0) + struct.pack("<HH", 0, 0)
    shdr = struct.pack("<20sIIIIIBbHH", b"sine", 0, len(samples), period, period * 43, rate, 69, 0, 0, 1)
    shdr += struct.pack("<20sIIIIIBbHH", b"EOS", 0, 0, 0, 0, 0, 0, 0, 0, 0)
    pdta = lst(b"pdta", *(chunk(c, d) for c, d in ((b"phdr", phdr), (b"pbag", pbag), (b"pmod", pmod),
                                                      (b"pgen", pgen), (b"inst", inst), (b"ibag", ibag),
                                                      (b"imod", imod), (b"igen", igen), (b"shdr", shdr))))
    body = b"sfbk" + info + sdta + pdta
    return b"RIFF" + struct.pack("<I", len(body)) + body


def test_sf2_parser_tunes_and_loops_samples(tmp_path):
    path = tmp_path / "tiny.sf2"
    path.write_bytes(_tiny_soundfont())
    font = sf2.SoundFont(path)
    assert font.name == "Tiny Test" and font.preset_name(0, 0) == "Sine"
    audio = font.render_note(0, 0, 81, 127, hold=1.0, sr=44100)  # one octave above the root key
    assert audio.shape[0] == 2 and audio.shape[1] >= 44100  # loop sustains past the 0.1 s sample
    segment = audio[0, 4410:44100]
    peak = np.fft.rfftfreq(len(segment), 1 / 44100)[np.argmax(np.abs(np.fft.rfft(segment)))]
    assert peak == pytest.approx(880, rel=.01)
    assert np.allclose(audio[0], audio[1])  # centre pan


@pytest.mark.skipif(not HAS_SOUNDFONT, reason="GeneralUser GS not installed (scripts/fetch_soundfont.py)")
def test_soundfont_presets_cover_requested_instruments():
    font = soundengine.soundfont()
    for key, (_, program, _) in soundengine.INSTRUMENTS.items():
        assert font.preset_name(0, program), key
        assert np.abs(font.render_note(0, program, 60, 100, .5)).max() > .005, key
    assert font.preset_name(128, 0)
