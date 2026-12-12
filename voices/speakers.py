"""Which voice fits each line of a demo cartoon, from the pitch of the original speaker.

The subtitles never say who speaks, but the cartoon's own audio does: a man speaks low, a woman
higher, a child higher still. For every subtitle line this measures the median pitch of the
original voice while the line is on screen and picks the voice of ours that fits:

    below MAN_BELOW Hz   -> marko  (a man)
    up to WOMAN_BELOW Hz -> elena  (a woman)
    above                -> mila   (a child or a high voice)

and writes site/videos/<id>.voices.json, {"<start in ms>": "<voice>"}, which the YouTube demo
uses for its "По лик (автоматски)" voice. Lines with no clear voice (music, noise) are left out
and get the default voice. Nothing of the original voice is copied: only its pitch is measured.

Works only where we have the audio, so for the demo cartoons, not for Netflix (its audio is DRM).

    python voices/speakers.py out/audio/<id>.wav site/videos/<id>.vtt
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
MAN_BELOW = 165.0
WOMAN_BELOW = 265.0
VOICES = ("marko", "elena", "mila")


def read_cues(vtt: Path) -> list[tuple[float, float, str]]:
    stamp = r"(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)"
    cues = []
    for m in re.finditer(stamp + r"\s+-->\s+" + stamp + r"[^\n]*\n(.*?)(?:\n\s*\n|\Z)",
                         vtt.read_text(encoding="utf-8"), re.S):
        start = int(m[1] or 0) * 3600 + int(m[2]) * 60 + float(m[3])
        end = int(m[4] or 0) * 3600 + int(m[5]) * 60 + float(m[6])
        cues.append((start, end, " ".join(m[7].split())))
    return cues


def pitch_track(x: np.ndarray, sr: int, frame: float = 0.04, hop: float = 0.01) -> np.ndarray:
    """Pitch per frame in Hz (0 where unvoiced), by normalised autocorrelation in 70..500 Hz."""
    n, h = int(sr * frame), int(sr * hop)
    lo, hi = int(sr / 500), int(sr / 70)
    loud = np.sqrt(np.mean(x ** 2)) * 0.5
    out = []
    win = np.hanning(n)
    for i in range(0, len(x) - n, h):
        f = x[i:i + n]
        if np.sqrt(np.mean(f ** 2)) < loud:
            out.append(0.0)
            continue
        f = (f - f.mean()) * win
        spec = np.fft.rfft(f, 2 * n)
        ac = np.fft.irfft(spec * np.conj(spec))[:n]
        if ac[0] <= 0:
            out.append(0.0)
            continue
        ac = ac / ac[0]
        k = lo + int(np.argmax(ac[lo:hi]))
        out.append(sr / k if ac[k] > 0.45 else 0.0)
    return np.array(out)


def voice_for(f0: float) -> str:
    return "marko" if f0 < MAN_BELOW else "elena" if f0 < WOMAN_BELOW else "mila"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("audio", type=Path)
    ap.add_argument("vtt", type=Path)
    ap.add_argument("--out", type=Path, help="default: site/videos/<vtt name>.voices.json")
    a = ap.parse_args()

    x, sr = sf.read(a.audio, dtype="float32")
    if x.ndim > 1:
        x = x.mean(axis=1)
    if sr > 16000:                       # pitch needs no more; 3x faster
        step = sr // 16000
        x, sr = x[::step], sr // step
    track = pitch_track(x, sr)
    hop = 0.01

    out, counts = {}, {v: 0 for v in VOICES}
    for start, end, text in read_cues(a.vtt):
        seg = track[int(start / hop):int(end / hop)]
        voiced = seg[seg > 0]
        if len(voiced) < 15:             # under 0.15 s of clear voice: music, a noise, a whisper
            print(f"{start:7.1f}      -     (default)  {text[:60]}")
            continue
        f0 = float(np.median(voiced))
        v = voice_for(f0)
        out[str(round(start * 1000))] = v
        counts[v] += 1
        print(f"{start:7.1f} {f0:6.0f} Hz  {v:9}  {text[:60]}")

    dest = a.out or ROOT / "site" / "videos" / (a.vtt.stem + ".voices.json")
    dest.write_text(json.dumps(out, indent=0) + "\n", encoding="utf-8")
    print(f"\n{dest}: " + ", ".join(f"{v} {n}" for v, n in counts.items()))


if __name__ == "__main__":
    sys.exit(main())
