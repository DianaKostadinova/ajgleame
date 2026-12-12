"""Find and prepare the reference clips in voices/ from the Vezilka speech dataset.

The dataset (vezilka-ai/macedonian-speech, CC-BY-4.0) is 236 GB, so this never downloads it:
it asks Hugging Face's dataset viewer for a few rows at a time and fetches only those clips.
It has no gender labels and is mostly calm reading, so the voices are picked by ear:

1. browse: candidate clips (5 to 10 s), a few per speaker, into out/voices/ with a page to
   listen to them all (out/ is not committed)

       python voices/clips.py browse                                   doniraj (read speech)
       python voices/clips.py browse --config parliament --speakers 20
       python voices/clips.py browse --speaker d2874a275fe0 --like "%!%" -n 30   one speaker's lines with "!"

2. pick: one candidate becomes voices/<voice>/<emotion>.wav (24 kHz mono, silence trimmed,
   level evened out) with its words in <emotion>.txt; voices.json and CREDITS.md are updated

       python voices/clips.py pick out/voices/doniraj/d2874a275fe0/doniraj_56d1ea7c.wav ana neutral --name "Ана"

Leave an emotion out rather than fake it: the server falls back to neutral.wav.

Needs numpy and soundfile (pip install numpy soundfile).
"""

from __future__ import annotations

import argparse
import html
import io
import json
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

import numpy as np
import soundfile as sf

DATASET = "vezilka-ai/macedonian-speech"
VIEWER = "https://datasets-server.huggingface.co"
RATE = 24000
EMOTIONS = ("neutral", "happy", "angry", "sad", "scared", "whisper")
HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CANDIDATES = ROOT / "out" / "voices"


# ---- dataset viewer -----------------------------------------------------------------------------

def get_json(url: str, tries: int = 6) -> dict:
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "ajgleame-voices"}), timeout=60) as r:
                data = json.loads(r.read())
        except urllib.error.HTTPError as e:
            data = {"error": e.read().decode(errors="replace")}
        err = str(data.get("error", ""))
        if "loading" in err or "retry" in err.lower():
            print("  the dataset viewer is still indexing this part; waiting 20 s…", flush=True)
            time.sleep(20)
            continue
        if err:
            sys.exit(f"dataset viewer: {err[:300]}")
        return data
    sys.exit("the dataset viewer is still indexing; try again in a few minutes (or another --config)")


def rows(config: str, split: str, where: str, offset: int, length: int = 100) -> tuple[list[dict], int]:
    q = urllib.parse.urlencode({"dataset": DATASET, "config": config, "split": split,
                                "where": where, "offset": offset, "length": length})
    data = get_json(f"{VIEWER}/filter?{q}")
    return [r["row"] for r in data.get("rows", [])], data.get("num_rows_total", 0)


def fetch_audio(row: dict) -> tuple[np.ndarray, int]:
    audio = row["audio"]
    src = (audio[0] if isinstance(audio, list) else audio)["src"]
    with urllib.request.urlopen(urllib.request.Request(src, headers={"User-Agent": "ajgleame-voices"}), timeout=120) as r:
        raw = r.read()
    data, rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
    return data.mean(axis=1), rate


# ---- audio --------------------------------------------------------------------------------------

def resample(x: np.ndarray, rate: int, to: int = RATE) -> np.ndarray:
    """FFT resampling: exact for band-limited speech, no extra dependencies."""
    if rate == to or not len(x):
        return x
    n = int(round(len(x) * to / rate))
    spectrum = np.fft.rfft(x)
    out = np.zeros(n // 2 + 1, dtype=complex)
    k = min(len(spectrum), len(out))
    out[:k] = spectrum[:k]
    return (np.fft.irfft(out, n) * (n / len(x))).astype(np.float32)


def trim(x: np.ndarray, rate: int = RATE, pad: float = 0.12, floor_db: float = -40) -> np.ndarray:
    """Cut leading and trailing silence (quieter than floor_db below the loudest 20 ms)."""
    frame = int(rate * 0.02)
    if len(x) < frame * 3:
        return x
    energy = np.array([np.sqrt(np.mean(x[i:i + frame] ** 2) + 1e-12) for i in range(0, len(x) - frame, frame)])
    loud = np.where(20 * np.log10(energy / energy.max()) > floor_db)[0]
    if not len(loud):
        return x
    start = max(0, loud[0] * frame - int(pad * rate))
    end = min(len(x), (loud[-1] + 1) * frame + int(pad * rate))
    return x[start:end]


def level(x: np.ndarray, rms_db: float = -20, peak_db: float = -1) -> np.ndarray:
    """Even out loudness: RMS to rms_db, never above peak_db."""
    rms = np.sqrt(np.mean(x ** 2)) + 1e-9
    gain = min(10 ** (rms_db / 20) / rms, 10 ** (peak_db / 20) / (np.abs(x).max() + 1e-9))
    return (x * gain).astype(np.float32)


def save_wav(path: Path, x: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), x, RATE, subtype="PCM_16")


# ---- browse -------------------------------------------------------------------------------------

def browse(args: argparse.Namespace) -> None:
    where = f'"duration">={args.min} AND "duration"<={args.max}'
    if args.speaker:
        where += f" AND \"speaker_id\"='{args.speaker}'"
    if args.like:
        where += f" AND \"transcript\" LIKE '{args.like.replace(chr(39), chr(39) * 2)}'"
    per_speaker = args.n if args.speaker else args.per_speaker
    picked: dict[str, list[dict]] = defaultdict(list)
    offset, total = args.offset, None
    # walk the matching rows a page at a time until enough speakers have enough clips
    while True:
        page, total = rows(args.config, args.split, where, offset)
        if not page:
            break
        for row in page:
            spk = row.get("speaker_id") or "unknown"
            if spk not in picked and len(picked) >= (1 if args.speaker else args.speakers):
                continue
            if len(picked[spk]) < per_speaker:
                picked[spk].append(row)
        offset += len(page)
        full = [s for s in picked if len(picked[s]) >= per_speaker]
        if len(full) >= (1 if args.speaker else args.speakers) or offset >= min(total, args.offset + args.scan):
            break
    print(f"{total} matching clips in {args.config}/{args.split}; taking {sum(map(len, picked.values()))} "
          f"from {len(picked)} speakers (scanned {offset - args.offset})")

    out = CANDIDATES / args.config
    for spk, clips in picked.items():
        for row in clips:
            wav = out / spk / f"{row['id']}.wav"
            if not wav.exists():
                try:
                    x, rate = fetch_audio(row)
                except Exception as e:  # noqa: BLE001 - skip one broken clip
                    print(f"  skip {row['id']}: {e}")
                    continue
                save_wav(wav, level(resample(x, rate)))
            meta = {k: row.get(k) for k in ("id", "transcript", "speaker_id", "duration", "gender", "age_group",
                                            "recording_condition", "original_license")}
            meta["config"] = args.config
            wav.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
            print(f"  {spk}  {row['duration']:4.1f}s  {row['transcript'][:70]}")
    page = write_index()
    print(f"\nListen: {page}")


def write_index() -> Path:
    """One page with every candidate downloaded so far, grouped by source and speaker."""
    parts = ["<!doctype html><meta charset=utf-8><title>Voice candidates</title>",
             "<style>body{font:15px system-ui;margin:24px;max-width:1100px}h2{margin-top:32px}"
             ".c{display:grid;grid-template-columns:300px 1fr;gap:10px;align-items:center;padding:6px 0;"
             "border-bottom:1px solid #eee}code{font-size:12px;color:#777;user-select:all}</style>",
             "<h1>Voice candidates</h1><p>Pick one female and one male speaker, then the closest clip per "
             "emotion. Copy the command under a clip to use it.</p>"]
    groups: dict[tuple[str, str], list[Path]] = defaultdict(list)
    for meta_path in sorted(CANDIDATES.glob("*/*/*.json")):
        groups[(meta_path.parent.parent.name, meta_path.parent.name)].append(meta_path)
    for (config, spk), metas in groups.items():
        parts.append(f"<h2>{html.escape(config)} · speaker {html.escape(spk)} ({len(metas)})</h2>")
        for m in metas:
            meta = json.loads(m.read_text(encoding="utf-8"))
            wav = m.with_suffix(".wav")
            rel = wav.relative_to(CANDIDATES).as_posix()
            cmd = f"python voices/clips.py pick {wav.relative_to(ROOT).as_posix()} VOICE EMOTION"
            parts.append(f"<div class=c><audio controls preload=none src='{html.escape(rel)}'></audio>"
                         f"<div>{html.escape(meta['transcript'])} <small>({meta['duration']:.1f} s)</small>"
                         f"<br><code>{html.escape(cmd)}</code></div></div>")
    page = CANDIDATES / "index.html"
    page.parent.mkdir(parents=True, exist_ok=True)
    page.write_text("\n".join(parts), encoding="utf-8")
    return page


# ---- pick ---------------------------------------------------------------------------------------

def pick(args: argparse.Namespace) -> None:
    src = Path(args.candidate)
    meta_path = src.with_suffix(".json")
    if not src.is_file() or not meta_path.is_file():
        sys.exit(f"{src}: not a candidate from browse (needs the .wav and its .json)")
    if args.emotion not in EMOTIONS:
        sys.exit(f"emotion must be one of {', '.join(EMOTIONS)}")
    if not re.fullmatch(r"[a-z0-9_-]+", args.voice):
        sys.exit("voice id: lowercase letters, digits, - and _ only (it is a folder name and an API id)")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))

    x, rate = sf.read(str(src), dtype="float32", always_2d=True)
    x = resample(x.mean(axis=1), rate)
    if args.cut:
        a, b = args.cut
        x = x[int(a * RATE):int(b * RATE) if b > 0 else None]
    x = level(trim(x))
    seconds = len(x) / RATE
    if not 3 <= seconds <= 12:
        print(f"warning: {seconds:.1f} s after trimming; 5 to 10 s works best")

    folder = HERE / args.voice
    save_wav(folder / f"{args.emotion}.wav", x)
    text = args.text or meta["transcript"]
    (folder / f"{args.emotion}.txt").write_text(text.strip() + "\n", encoding="utf-8")
    if args.cut and not args.text:
        print("warning: you cut the clip, so check that the .txt still matches what is said")

    listing = HERE / "voices.json"
    voices = json.loads(listing.read_text(encoding="utf-8")) if listing.is_file() else []
    entry = next((v for v in voices if v["id"] == args.voice), None)
    if entry is None:
        entry = {"id": args.voice, "name": args.name or args.voice.title()}
        voices.append(entry)
    elif args.name:
        entry["name"] = args.name
    listing.write_text(json.dumps(voices, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    credits = load_credits()
    credits[(args.voice, args.emotion)] = (meta["id"], meta.get("config", ""), meta.get("speaker_id", ""),
                                           meta.get("original_license") or "CC-BY-4.0")
    write_credits(credits)
    print(f"voices/{args.voice}/{args.emotion}.wav  {seconds:.1f} s  „{text.strip()}“")


CREDITS_HEAD = f"""# Voice credits

The reference clips in this folder come from the [Vezilka Macedonian Speech Collection](https://huggingface.co/datasets/{DATASET})
by [Vezilka](https://huggingface.co/vezilka-ai), licensed [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/).
They were trimmed, resampled from 16 kHz to 24 kHz mono and evened out in loudness; the words are
the dataset's transcripts. Made with `voices/clips.py`, which updates this table.

| Voice | Emotion | Dataset row | Source | Speaker | License |
|---|---|---|---|---|---|
"""


def load_credits() -> dict:
    path = HERE / "CREDITS.md"
    out = {}
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) == 6 and cells[1] in EMOTIONS:
                out[(cells[0], cells[1])] = tuple(c.strip("`") for c in cells[2:])
    return out


def write_credits(credits: dict) -> None:
    lines = [f"| {v} | {e} | `{r}` | {c} | `{s}` | {lic} |"
             for (v, e), (r, c, s, lic) in sorted(credits.items(), key=lambda kv: (kv[0][0], EMOTIONS.index(kv[0][1])))]
    (HERE / "CREDITS.md").write_text(CREDITS_HEAD + "\n".join(lines) + "\n", encoding="utf-8")


# ---- main ---------------------------------------------------------------------------------------

def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)

    b = sub.add_parser("browse", help="download candidate clips to listen to")
    b.add_argument("--config", default="doniraj", help="dataset part: doniraj (read speech), parliament, finki-lectures, …")
    b.add_argument("--split", default="train")
    b.add_argument("--speakers", type=int, default=12, help="how many speakers")
    b.add_argument("--per-speaker", type=int, default=3, help="clips per speaker")
    b.add_argument("--speaker", help="only this speaker_id (then -n clips)")
    b.add_argument("-n", type=int, default=20, help="clips when --speaker is given")
    b.add_argument("--like", help="SQL LIKE on the transcript, e.g. '%%!%%' for exclamations")
    b.add_argument("--min", type=float, default=5.0)
    b.add_argument("--max", type=float, default=10.0)
    b.add_argument("--offset", type=int, default=0, help="start further into the dataset")
    b.add_argument("--scan", type=int, default=3000, help="look at most this many rows")

    p = sub.add_parser("pick", help="make a candidate voices/<voice>/<emotion>.wav")
    p.add_argument("candidate")
    p.add_argument("voice", help="voice id, e.g. ana or marko")
    p.add_argument("emotion", choices=EMOTIONS)
    p.add_argument("--name", help="name shown in the voice menu, e.g. Ана")
    p.add_argument("--cut", type=float, nargs=2, metavar=("START", "END"), help="keep only START..END seconds (END 0 = to the end)")
    p.add_argument("--text", help="the words, if you cut the clip")

    args = ap.parse_args()
    browse(args) if args.cmd == "browse" else pick(args)


if __name__ == "__main__":
    main()
