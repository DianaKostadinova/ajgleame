"""Make a test episode from OPUS OpenSubtitles en-mk: English subtitles plus the human Macedonian.

    python scripts/opus_episode.py --imdb tt1526300 --out test-data/merry-madagascar

Reads the v2018 moses zip dubbing-studio already downloaded (its .ids file says which film each
line pair is from) and writes:
    <out>.vtt              the English lines in film order, as WebVTT
    <out>.reference.jsonl  {"id", "en", "mk"} per cue: the human translation, to judge ours by

The moses files have no times, so the timings are made up from line length (about 14 characters
a second, at least 1.2 s, short pauses between lines): close to how subtitles are timed, good
enough to test fitting a line into its slot.

Data: OPUS OpenSubtitles v2018 (opus.nlpl.eu, from opensubtitles.org). For testing only.
"""

from __future__ import annotations

import argparse
import io
import json
import random
import re
import zipfile
from pathlib import Path

DEFAULT_ZIP = Path("D:/dubbing-studio/data/opus/en-mk.v2018.txt.zip")


def film_lines(zpath: Path, imdb: str) -> list[tuple[str, str]]:
    """(en, mk) pairs of the film's first English subtitle file, in order."""
    number = str(int(imdb.lstrip("t")))
    want = re.compile(rf"^en/\d+/{number}/")
    pairs, doc = [], None
    with zipfile.ZipFile(zpath) as z, \
            io.TextIOWrapper(z.open("OpenSubtitles.en-mk.ids"), encoding="utf-8") as ids, \
            io.TextIOWrapper(z.open("OpenSubtitles.en-mk.en"), encoding="utf-8") as en, \
            io.TextIOWrapper(z.open("OpenSubtitles.en-mk.mk"), encoding="utf-8") as mk:
        for link, e, m in zip(ids, en, mk):
            if want.match(link):
                d = link.split("\t", 1)[0]
                if doc is None:
                    doc = d
                if d == doc:
                    pairs.append((e.strip(), m.strip()))
            elif pairs:
                break  # a film's lines are contiguous
    return pairs


def _ts(t: float) -> str:
    h, rest = divmod(t, 3600)
    m, s = divmod(rest, 60)
    return f"{int(h):02d}:{int(m):02d}:{s:06.3f}"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--imdb", required=True, help="IMDb id, e.g. tt1526300")
    ap.add_argument("--out", type=Path, required=True, help="output path without extension")
    ap.add_argument("--zip", type=Path, default=DEFAULT_ZIP)
    ap.add_argument("--limit", type=int, default=0, help="only the first N lines")
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    pairs = film_lines(args.zip, args.imdb)
    if not pairs:
        raise SystemExit(f"no lines for {args.imdb} in {args.zip}")
    if args.limit:
        pairs = pairs[:args.limit]
    rng = random.Random(args.seed)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    t = 5.0
    vtt, ref = ["WEBVTT", ""], []
    for i, (en, mk) in enumerate(pairs, 1):
        length = max(1.2, min(7.0, len(en) / 14 + 0.4))
        vtt += [str(i), f"{_ts(t)} --> {_ts(t + length)}", en, ""]
        ref.append({"id": f"c{i}", "en": en, "mk": mk})
        t += length + rng.choice((0.2, 0.3, 0.5, 0.8, 1.5, 3.0))
    args.out.with_suffix(".vtt").write_text("\n".join(vtt), encoding="utf-8")
    args.out.with_suffix(".reference.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in ref), encoding="utf-8")
    print(f"{len(pairs)} lines, {t / 60:.1f} min -> {args.out}.vtt, {args.out}.reference.jsonl")


if __name__ == "__main__":
    main()
