"""Text preparation for the dubbing server: cleaning, translation prompt, emotion, speakable text.

Owner: Teammate 3. These are Diana's first-hour stubs: they match the interface in CLAUDE.md
and work well enough for a demo, so replace them freely. The server calls exactly these five
functions and nothing else in this package.

Rules the server relies on:
  * every function is pure Python and fast (no models here; the server owns the GPU)
  * parse_translation returns an emotion from EMOTIONS; anything else is read as "neutral"
  * reference_clip returns a path to an existing WAV, or None (the voice model then uses its
    default voice)
"""

from __future__ import annotations

import re
from pathlib import Path

EMOTIONS = ("neutral", "happy", "angry", "sad", "scared", "whisper")
VOICES_DIR = Path(__file__).resolve().parents[2] / "voices"

_TAGS = re.compile(r"<[^>]+>|\{\\[^}]*\}")              # <i>, <c.yellow>, {\an8}
_SOUND_ONLY = re.compile(r"^\s*[\[(♪][^\])]*[\])♪]?\s*$")  # [MUSIC], (laughs), ♪ ... ♪
_SPEAKER = re.compile(r"^\s*-\s*")                          # "- Where?" dialogue dashes


def clean_cues(cues: list[dict]) -> list[dict]:
    """Strip markup and sound descriptions, drop empty lines, sort by start time.
    Keeps every other field (id, start, end) unchanged."""
    out = []
    for cue in cues:
        lines = [_SPEAKER.sub("", _TAGS.sub("", ln)).strip() for ln in str(cue.get("text", "")).splitlines()]
        lines = [ln for ln in lines if ln and not _SOUND_ONLY.match(ln)]
        text = " ".join(" ".join(lines).split())
        if text:
            out.append({**cue, "text": text})
    return sorted(out, key=lambda c: c["start"])


def translation_messages(line: str, before: list[str], after: list[str]) -> list[dict]:
    """Chat messages for the translator. The model sees the neighbouring lines for context
    and answers with one line: `<emotion> | <Macedonian translation>`."""
    context = ""
    if before:
        context += "Previous lines:\n" + "\n".join(before) + "\n\n"
    if after:
        context += "Next lines:\n" + "\n".join(after) + "\n\n"
    prompt = (
        "You translate cartoon dialogue from English into natural, spoken Macedonian for a "
        "children's dub. Keep it short enough to say in the same time as the original. "
        f"Also pick the tone of the line, one of: {', '.join(EMOTIONS)}.\n\n"
        f"{context}"
        f"Line to translate:\n{line}\n\n"
        "Answer with one line only, in the form: <tone> | <Macedonian translation>"
    )
    return [{"role": "user", "content": prompt}]


def parse_translation(raw: str) -> tuple[str, str]:
    """(Macedonian text, emotion) from the translator's answer."""
    first = next((ln.strip() for ln in raw.strip().splitlines() if ln.strip()), "")
    emotion = "neutral"
    m = re.match(r"^\[?\s*([A-Za-z]+)\s*\]?\s*[|:]\s*(.*)$", first)
    if m and m.group(1).lower() in EMOTIONS:
        emotion, first = m.group(1).lower(), m.group(2)
    return first.strip().strip('"„“”«»').strip(), emotion


def speakable(text: str) -> str:
    """Text as the voice model should read it: numbers and abbreviations in words, stress marks.
    Uses dubbing-studio's Macedonian rules when they are importable (on the GPU box)."""
    try:
        from dubbing.spoken_mk import spoken
    except ImportError:
        return text
    return spoken(text)


def reference_clip(voice: str, emotion: str) -> str | None:
    """voices/<voice>/<emotion>.wav, falling back to voices/<voice>/neutral.wav."""
    if not re.fullmatch(r"[A-Za-z0-9_-]+", voice or ""):
        return None
    for name in (emotion, "neutral"):
        clip = VOICES_DIR / voice / f"{name}.wav"
        if clip.is_file():
            return str(clip)
    return None
