from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator
from pathlib import Path
from uuid import uuid4, UUID
from threading import Lock
from typing import Literal
import json
import os
import music
import conditioning
import arranger
import soundengine

app = FastAPI(title="SonataAI Studio")
# Extra local origins (comma separated), e.g. a second dev server: SONATA_CORS_ORIGINS=http://127.0.0.1:5174
ORIGINS = ["http://localhost:5173","http://127.0.0.1:5173"] + [o.strip() for o in os.environ.get("SONATA_CORS_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET","POST"], allow_headers=["*"], expose_headers=["X-Sound-Backend"])
ROOT = Path(__file__).resolve().parent / "studio_outputs"
lock = Lock()

InstrumentId = Literal["piano","electric_piano","guitar","violin","strings","bass","flute","organ","synth_lead","synth_pad"]
# Default level/pan per role so the AI melody stays on top of the rule-based accompaniment.
ROLE_MIX = {"melody": (1.6, 0.0), "harmony": (.75, -.3), "chords": (.6, .25), "bass": (.85, 0.0), "drums": (.8, 0.0)}


class EnvelopeIn(BaseModel):
    attack: float = Field(.01, ge=.001, le=4)
    decay: float = Field(.3, ge=.005, le=6)
    sustain: float = Field(.7, ge=0, le=1)
    release: float = Field(.4, ge=.01, le=6)


class MixIn(BaseModel):
    volume: float = Field(1, ge=0, le=2)
    pan: float = Field(0, ge=-1, le=1)


class Settings(BaseModel):
    # Original fields (unchanged defaults keep the original single-melody behaviour).
    bpm: int = Field(100, ge=30, le=240)
    temperature: float = Field(.9, gt=0, le=3)
    length: int = Field(128, ge=16, le=512)
    program: int = Field(0, ge=0, le=127)
    seed: int = Field(42, ge=0, le=2147483647)
    root: int = Field(0, ge=0, le=11)
    scale: Literal["chromatic","major","minor","pentatonic"] = "chromatic"
    genre: Literal["ambient","classical","electronic","jazz","cinematic","lofi"] | None = None
    # Composition (song mode adds rule-based accompaniment around the AI melody).
    mode: Literal["melody","song"] = "melody"
    instrument: InstrumentId | None = None
    structure: Literal["loop","short","standard"] = "short"
    progression: Literal["pop","doo-wop","canon","jazz","blues","epic","andalusian","melancholy"] = "pop"
    custom_progression: str | None = Field(None, max_length=120)
    harmony: Literal["none","thirds","sixths"] = "thirds"
    bass_style: Literal["none","root","root-fifth","walking","octave"] = "root-fifth"
    drum_style: Literal["none","pop","rock","hiphop","house","ballad","jazz"] = "pop"
    chord_style: Literal["auto","sustain","pulse","arpeggio"] = "auto"
    drum_fills: bool = True
    rhythm_variation: float = Field(.5, ge=0, le=1)
    chord_instrument: InstrumentId = "strings"
    bass_instrument: InstrumentId = "bass"
    harmony_instrument: InstrumentId | None = None
    # Sound engine.
    backend: Literal["auto","soundfont","synth"] = "auto"
    envelope: EnvelopeIn | None = None
    velocity: float = Field(1, ge=.1, le=1.5)
    filter_cutoff: float = Field(20000, ge=200, le=20000)
    filter_resonance: float = Field(.7071, ge=.3, le=12)
    reverb: float = Field(.18, ge=0, le=1)
    stereo_width: float = Field(1, ge=0, le=1.5)
    sustain_pedal: bool = True
    mix: dict[Literal["melody","harmony","chords","bass","drums"], MixIn] = Field(default_factory=dict)

    @field_validator("custom_progression")
    @classmethod
    def _progression(cls, value):
        if value is None or not value.strip():
            return None
        arranger.parse_progression(value)
        return value


@app.get("/health")
def health():
    return {"model_ready": (music.ROOT / "model.pt").is_file(), "conditioned_ready": conditioning.CHECKPOINT.is_file(),
            "sound_engine": soundengine.engine_info()}


@app.get("/engine")
def engine():
    return {**soundengine.engine_info(),
            "instruments": [{"id": k, "label": v[0], "program": v[1], "sustaining": k in soundengine.SUSTAINING}
                            for k, v in soundengine.INSTRUMENTS.items()],
            "progressions": {k: list(v) for k, v in arranger.PROGRESSIONS.items()},
            "structures": {k: [{"name": n, "bars": b} for n, b in v] for k, v in arranger.STRUCTURES.items()},
            "provenance": {"neural": "Lead melody pitches sampled from the trained LSTM checkpoint",
                           "rule-based": "Structure, chords, rhythm variation, harmony, bass and drums are deterministic music-theory rules"}}


def _render(midi, s: Settings, roles: list[str], instrument_keys: list[str | None]):
    mixes = []
    for role, key in zip(roles, instrument_keys):
        volume, pan = ROLE_MIX.get(role, (1, 0))
        if role in s.mix:
            volume, pan = volume * s.mix[role].volume, s.mix[role].pan
        mixes.append(soundengine.TrackMix(volume, pan, key))
    env = soundengine.Envelope(**s.envelope.model_dump()) if s.envelope else None
    settings = soundengine.RenderSettings(backend=s.backend, envelope=env, velocity_scale=s.velocity,
                                          filter_cutoff=s.filter_cutoff, filter_resonance=s.filter_resonance,
                                          reverb=s.reverb, stereo_width=s.stereo_width,
                                          sustain_pedal=s.sustain_pedal, mixes=mixes)
    return soundengine.render_midi(midi, settings)


@app.post("/generate")
def generate(settings: Settings):
    ROOT.mkdir(exist_ok=True)
    key = str(uuid4())
    instrument = settings.instrument or soundengine.instrument_for_program(settings.program)
    program = soundengine.INSTRUMENTS[instrument][1] if settings.instrument else settings.program
    melody_source = f"Genre LSTM ({settings.genre})" if settings.genre else "Original LSTM"
    try:
        soundengine.backend_name(settings.backend)
    except FileNotFoundError as error:
        raise HTTPException(409, str(error))
    with lock:
        if settings.genre and not conditioning.CHECKPOINT.is_file():
            raise HTTPException(409, "Train the genre-conditioned checkpoint first")
        params = settings.model_dump(include={"length","temperature","bpm","seed"}) | {"program": program}
        if settings.mode == "song":
            params["length"] = sum(arranger.melody_steps_needed(settings.structure).values())
        if settings.genre:
            midi, tokens = conditioning.generate(settings.genre, **params)
        else:
            midi, tokens = music.generate(**params)
        meta = {"mode": settings.mode, "melody_source": melody_source}
        if settings.mode == "melody":
            midi, tokens = conditioning.constrain(midi, tokens, settings.root, settings.scale)
            midi.instruments[0].name = f"AI Melody · {melody_source}"
            roles, keys = ["solo"], [instrument]
            meta.update(tracks=[{"name": midi.instruments[0].name, "role": "melody", "source": "neural",
                                 "instrument": instrument, "program": program, "is_drum": False,
                                 "notes": len(midi.instruments[0].notes)}], sections=[], chords=[],
                        max_polyphony=arranger.max_polyphony(midi))
        else:
            parts, offset = {}, 0
            for kind, size in arranger.melody_steps_needed(settings.structure).items():
                parts[kind] = tokens[offset:offset + size]; offset += size
            song = arranger.SongSettings(
                root=settings.root, scale=settings.scale, progression=settings.progression,
                custom_progression=settings.custom_progression, structure=settings.structure,
                harmony=settings.harmony, bass_style=settings.bass_style, drum_style=settings.drum_style,
                chord_style=settings.chord_style, drum_fills=settings.drum_fills,
                rhythm_variation=settings.rhythm_variation, melody_instrument=instrument,
                harmony_instrument=settings.harmony_instrument, chord_instrument=settings.chord_instrument,
                bass_instrument=settings.bass_instrument, sustain_pedal=settings.sustain_pedal)
            midi, song_meta = arranger.arrange(parts, settings.bpm, settings.seed, song, melody_source)
            meta.update(song_meta)
            roles = [t["role"] for t in song_meta["tracks"]]
            keys = [None if t["is_drum"] else t["instrument"] for t in song_meta["tracks"]]
        audio, render_info = _render(midi, settings, roles, keys)
        midi.write(str(ROOT / f"{key}.mid"))
        soundengine.write_wav(ROOT / f"{key}.wav", audio)
        duration = audio.shape[1] / soundengine.SR
        meta.update(render=render_info, instrument=instrument, settings=settings.model_dump(mode="json"))
        (ROOT / f"{key}.json").write_text(json.dumps(meta))
    return {"id": key, "wav": f"/tracks/{key}/wav", "midi": f"/tracks/{key}/mid", "meta": f"/tracks/{key}/json",
            "duration": duration, "midi_duration": midi.get_end_time(), "tokens": tokens, "mode": settings.mode,
            "instrument": instrument, "tracks": meta["tracks"], "sections": meta["sections"],
            "chords": meta["chords"], "max_polyphony": meta["max_polyphony"], "melody_source": melody_source,
            "engine": {k: render_info[k] for k in ("backend", "soundfont")}}


@app.get("/instruments/{name}/note")
def instrument_note(name: InstrumentId, pitch: int = Query(60, ge=12, le=120), velocity: int = Query(100, ge=1, le=127),
                    backend: Literal["auto","soundfont","synth"] = "auto"):
    try:
        data = soundengine.note_sample(name, pitch, velocity, backend)
        used = soundengine.backend_name(backend)
    except FileNotFoundError as error:
        raise HTTPException(409, str(error))
    return Response(data, media_type="audio/wav", headers={"Cache-Control": "public, max-age=86400",
                                                            "X-Sound-Backend": used})


@app.get("/tracks/{key}/{kind}")
def track(key: UUID, kind: str):
    if kind not in ("wav", "mid", "json"):
        raise HTTPException(404)
    path = ROOT / f"{key}.{kind}"
    if not path.is_file():
        raise HTTPException(404)
    return FileResponse(path, media_type={"wav": "audio/wav", "mid": "audio/midi", "json": "application/json"}[kind])


@app.get("/training/history")
def training_history():
    def read(name):
        path = music.ROOT / name
        return json.loads(path.read_text()) if path.is_file() else []
    return {"original": read("history.json"), "conditioned": read("conditioned_history.json")}
