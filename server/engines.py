"""The two models behind the server: a translator and a voice.

    FakeEngine  standard library only: echoes the line in Cyrillic letters and babbles for about
                the right length. Runs on any laptop (DUB_FAKE=1).
    RealEngine  dubbing-studio's Gemma translator and OmniVoice on the GPU (see real.py).

Both are called from one thread at a time (the server holds `lock` around every call).
"""

from __future__ import annotations

import array
import hashlib
import io
import math
import random
import threading
import time
import wave
from pathlib import Path


class FakeEngine:
    name = "fake"
    max_stretch = 0.25

    def __init__(self, store: Path) -> None:
        self.store = store
        self.lock = threading.Lock()
        self.delay = 0.05

    def load(self) -> None:
        time.sleep(0.2)

    def translate_raw(self, messages: list[dict]) -> str:
        time.sleep(self.delay)
        prompt = next((m["content"] for m in messages if "Line to translate:" in m["content"]),
                      messages[-1]["content"])
        words = prompt.split("Line to translate:\n", 1)[-1].split("\n\n", 1)[0].split()
        if len(messages) > 1:  # asked again for a shorter line
            words = words[:max(1, len(words) // 2)]
        return "neutral | " + _cyrillic(" ".join(words))

    def check(self, wav: Path, text: str) -> float | None:
        return None

    def synthesize(self, text: str, ref: str | None, speed: float, seed: int = 0) -> tuple[Path, float]:
        time.sleep(self.delay)
        words = max(1, len(text.split()))
        seconds = round(max(0.5, 0.33 * words + 0.2) / speed, 3)
        key = hashlib.sha1(f"{text}|{ref}|{speed}|{seed}".encode()).hexdigest()[:16]
        path = self.store / "wav" / f"{key}.wav"
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(babble(seconds, seed=key))
        return path, seconds


def babble(seconds: float, seed: str = "", sr: int = 24000) -> bytes:
    """Speech-like noise: voiced syllables with a pitch contour and short pauses, 16-bit mono WAV."""
    rng = random.Random(seed)
    n = int(seconds * sr)
    samples = array.array("h", bytes(2 * n))
    pos = 0
    while pos < n:
        length = int(rng.uniform(0.10, 0.22) * sr)
        f0 = rng.uniform(150, 260)
        for i in range(min(length, n - pos)):
            t = i / sr
            env = math.sin(math.pi * i / length) ** 2
            f = f0 * (1 + 0.08 * math.sin(2 * math.pi * 3 * t))
            v = (math.sin(2 * math.pi * f * t) + 0.5 * math.sin(4 * math.pi * f * t)
                 + 0.25 * math.sin(6 * math.pi * f * t))
            samples[pos + i] = int(9000 * env * v / 1.75)
        pos += length + int(rng.choice((0.02, 0.03, 0.05, 0.12)) * sr)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(samples.tobytes())
    return buf.getvalue()


_LAT = {"a": "а", "b": "б", "c": "к", "d": "д", "e": "е", "f": "ф", "g": "г", "h": "х", "i": "и",
        "j": "џ", "k": "к", "l": "л", "m": "м", "n": "н", "o": "о", "p": "п", "q": "к", "r": "р",
        "s": "с", "t": "т", "u": "у", "v": "в", "w": "в", "x": "кс", "y": "ј", "z": "з"}


def _cyrillic(text: str) -> str:
    out = []
    for ch in text:
        low = _LAT.get(ch.lower())
        out.append(ch if low is None else (low.upper() if ch.isupper() else low))
    return "".join(out)
