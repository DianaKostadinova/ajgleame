"""Prepared casting for a demo video: who says each subtitle line, checked by a person.

Automatic speaker detection (scripts/diarize.py) is unreliable on cartoons: music under the
dialogue and high cartoon voices. For the demo we prepare the casting by hand instead:

1. make: one row per subtitle line in server/speakers/youtube-<id>.tsv, prefilled with the
   automatic grouping (A, B, C...) where a speakers file from diarize.py is given:

       python scripts/cast_sheet.py make site/videos/<id>.vtt [--auto youtube-<id>.json]

2. Watch the cartoon once and fill the "character" and "gender" (m/f) columns, e.g. in Excel or
   any editor (tab separated). Leave "character" empty or "-" for sound captions (THEY SCREAM).

3. build: turns the sheet into server/speakers/youtube-<id>.json, which the server uses for that
   video's "auto" voice: one voice per character, by gender.

       python scripts/cast_sheet.py build server/speakers/youtube-<id>.tsv

The page should say the casting of the demo cartoons is prepared ahead of time.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "server" / "speakers"
COLUMNS = ["start", "end", "text", "auto", "character", "gender"]


def vtt_cues(path: Path) -> list[tuple[float, float, str]]:
    def secs(t: str) -> float:
        parts = [float(x) for x in t.replace(",", ".").split(":")]
        return sum(x * 60 ** i for i, x in enumerate(reversed(parts)))
    cues, block = [], []
    for line in path.read_text(encoding="utf-8").splitlines() + [""]:
        if line.strip():
            block.append(line.strip())
            continue
        for i, b in enumerate(block):
            if "-->" in b:
                a, z = b.split("-->")
                text = re.sub(r"<[^>]+>", "", " ".join(block[i + 1:]))
                cues.append((secs(a.strip()), secs(z.split()[0]), text))
                break
        block = []
    return cues


def make(vtt: Path, auto: Path | None) -> None:
    turns = json.loads(auto.read_text(encoding="utf-8")) if auto else []
    letters: dict[str, str] = {}
    out = OUT / f"youtube-{vtt.stem}.tsv"
    if out.exists():
        sys.exit(f"{out} exists: it may hold someone's casting; delete it first to start over")
    OUT.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, delimiter="\t")
        w.writerow(COLUMNS)
        for start, end, text in vtt_cues(vtt):
            best, overlap = "", 0.0
            for t in turns:
                o = min(end, t["end"]) - max(start, t["start"])
                if o > overlap:
                    best, overlap = t["speaker"], o
            if best:
                best = letters.setdefault(best, chr(ord("A") + len(letters)))
            sound = text.isupper() and not any(c in text for c in "?!.,")
            w.writerow([f"{start:.3f}", f"{end:.3f}", text, best, "-" if sound else "", ""])
    print(f"{out}: fill the character and gender columns, then run build")


def build(sheet: Path) -> None:
    turns, missing = [], 0
    with sheet.open(encoding="utf-8") as f:
        for row in csv.DictReader(f, delimiter="\t"):
            who = (row.get("character") or "").strip()
            if who in ("", "-"):
                missing += who == ""
                continue
            g = (row.get("gender") or "").strip().lower()[:1]
            turns.append({"start": float(row["start"]), "end": float(row["end"]), "speaker": who,
                          "gender": g if g in ("m", "f") else None})
    out = sheet.with_suffix(".json")
    out.write_text(json.dumps(turns, indent=1, ensure_ascii=False), encoding="utf-8")
    chars = sorted({(t["speaker"], t["gender"]) for t in turns}, key=str)
    print(f"{out}: {len(turns)} lines, {len(chars)} characters: " + ", ".join(f"{c} ({g})" for c, g in chars))
    if missing:
        print(f"  {missing} lines have no character yet (they get the default voice)")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("make")
    m.add_argument("vtt", type=Path)
    m.add_argument("--auto", type=Path, help="speakers file from scripts/diarize.py, to prefill groups")
    b = sub.add_parser("build")
    b.add_argument("sheet", type=Path)
    a = ap.parse_args()
    make(a.vtt, a.auto) if a.cmd == "make" else build(a.sheet)


if __name__ == "__main__":
    main()
