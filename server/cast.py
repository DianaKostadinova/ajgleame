"""Who says each line, and in which voice.

Subtitles carry no speaker, so a line can get one from:
  * the cue itself: {"speaker": "Kowalski", "gender": "m"} (from the extension, when the
    subtitle names the speaker)
  * a speakers file made ahead of time from the audio (scripts/diarize.py, pyannote):
    speakers/<source>-<title_id>.json = [{"start", "end", "speaker", "gender"}, ...]; a cue
    takes the speaker it overlaps most

A cue may also name its own voice ({"voice": "elena"}); that wins over everything below.

Casting: each speaker keeps one voice for the whole session. A `cast` map in the session sets
voices by hand; everyone else gets a voice of their gender, most talkative speakers first, the
session's own voice going to the main character. Lines with no speaker get the session's voice.
Voice gender comes from voices/voices.json ("gender": "m" or "f"), else from GENDERS below.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path

GENDERS = {"marko": "m", "petar": "m", "elena": "f", "mila": "f"}


def speakers_file(root: Path, source: str, title_id: str) -> Path:
    """A prepared, hand-checked file in the repo (server/speakers/, made by scripts/cast_sheet.py)
    wins over one made on the box by scripts/diarize.py (<root>/speakers/)."""
    name = f"{source}-{re.sub(r'[^A-Za-z0-9_-]', '_', title_id)}.json"
    prepared = Path(__file__).resolve().parent / "speakers" / name
    return prepared if prepared.is_file() else root / "speakers" / name


def label(cues: list[dict], turns: list[dict]) -> int:
    """Give each cue without a speaker the speaker turn it overlaps most. Returns how many got one."""
    n = 0
    for cue in cues:
        if cue.get("speaker"):
            continue
        best, overlap = None, 0.0
        for t in turns:
            o = min(cue["end"], t["end"]) - max(cue["start"], t["start"])
            if o > overlap:
                best, overlap = t, o
        if best is not None:
            cue["speaker"], cue["gender"] = best["speaker"], best.get("gender")
            n += 1
    return n


def assign(cues: list[dict], voices: list[dict], main: str, cast: dict[str, str]) -> dict[str, str]:
    """Set cue["voice"] on every cue; returns the speaker -> voice map."""
    ids = [v["id"] for v in voices]
    gender_of = {v["id"]: v.get("gender") or GENDERS.get(v["id"]) for v in voices}
    lines = Counter(c["speaker"] for c in cues if c.get("speaker"))
    gender = {}
    for c in cues:
        if c.get("speaker") and c.get("gender") in ("m", "f"):
            gender.setdefault(c["speaker"], c["gender"])
    chosen = {s: v for s, v in cast.items() if v in ids}
    used = Counter(chosen.values())
    for speaker, _ in lines.most_common():
        if speaker in chosen:
            continue
        g = gender.get(speaker)
        pool = [v for v in ids if g is None or gender_of[v] in (g, None)] or ids
        if main in pool and used[main] == 0:
            voice = main  # the main character (most lines) of the main voice's gender
        else:
            voice = min(pool, key=lambda v: (used[v], pool.index(v)))
        chosen[speaker] = voice
        used[voice] += 1
    for c in cues:
        if c.get("voice") in ids:
            continue  # the client chose this line's voice (e.g. the demo page's pitch learning)
        c["voice"] = chosen.get(c.get("speaker"), main) if c.get("speaker") else main
    return chosen


def load_turns(root: Path, source: str, title_id: str) -> list[dict]:
    path = speakers_file(root, source, title_id)
    if not path.is_file():
        return []
    return json.loads(path.read_text(encoding="utf-8"))
