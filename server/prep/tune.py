"""Tune the translation prompt: send real subtitle lines through POST /debug/translate and look
at what the translator makes of them, side by side with the English and the time on screen.

    python -m server.prep.tune                                  30 lines from site/videos/*.vtt
    python -m server.prep.tune episode.ttml other.srt -n 40     any VTT, SRT or Netflix TTML
    python -m server.prep.tune --again out/tune/<run>.jsonl     the same lines again, after a change

Server and key: --server / --key, or AJ_SERVER / AJ_KEY (default http://localhost:8000), as
for scripts/pregenerate.py. Writes out/tune/<time>.md (a table to read) and .jsonl (to compare
runs); out/ is not committed.

The prompt comes from THIS checkout's translation_messages and goes to the server as ready-made
"messages", so a prompt change shows straight away, with no deploy. --server-prompt uses the
server's own copy instead (to check what is deployed). The answer is parsed here too, with this
checkout's parse_translation.

Standard library only.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from pregenerate import read_cues  # noqa: E402  (VTT, SRT and TTML, from Diana's script)

from server import prep  # noqa: E402

TOO_FAST = 16.0   # characters per second of Macedonian that a voice can still say naturally


def call(server: str, key: str, method: str, path: str, body: dict | None = None, timeout: float = 120) -> dict:
    req = urllib.request.Request(server.rstrip("/") + path, method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"X-AJ-Key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code}: {e.read().decode(errors='replace')[:300]}") from None


def default_files() -> list[Path]:
    listing = ROOT / "site" / "videos" / "videos.json"
    videos = json.loads(listing.read_text(encoding="utf-8"))
    return [ROOT / "site" / v["vtt"] for v in videos]


def pick_lines(files: list[Path], n: int) -> list[dict]:
    """n lines spread evenly over every file, each with 3 lines before and 2 after as context."""
    per_file = []
    for f in files:
        cues = prep.clean_cues(read_cues(f))
        for i, c in enumerate(cues):
            per_file.append({
                "file": f.name, "id": c["id"], "start": c["start"], "slot": round(c["end"] - c["start"], 2),
                "text": c["text"],
                "before": [x["text"] for x in cues[max(0, i - 3):i]],
                "after": [x["text"] for x in cues[i + 1:i + 3]],
            })
    if n >= len(per_file):
        return per_file
    step = len(per_file) / n
    return [per_file[int(i * step)] for i in range(n)]


def run(lines: list[dict], server: str, key: str, local_prompt: bool = True) -> list[dict]:
    out = []
    for i, line in enumerate(lines, 1):
        row = dict(line)
        body = {"text": line["text"], "before": line["before"], "after": line["after"]}
        if local_prompt:
            body["messages"] = prep.translation_messages(line["text"], line["before"], line["after"])
        try:
            r = call(server, key, "POST", "/debug/translate", body)
            row.update(raw=r["raw"], server=r["parsed"], seconds=r["seconds"])
            if i == 1:
                row["prompt"] = r["messages"][-1]["content"]   # the prompt as the server built it
        except Exception as e:  # noqa: BLE001 - one bad line should not stop the run
            row.update(raw="", server={"error": str(e)}, seconds=0)
        try:
            row["text_here"], row["emotion_here"] = prep.parse_translation(row["raw"])
        except Exception as e:  # noqa: BLE001
            row["text_here"], row["emotion_here"] = f"(parse_translation failed: {e})", "neutral"
        mk = row["text_here"]
        row["words"] = f'{len(line["text"].split())}→{len(mk.split())}'
        row["cps"] = round(len(mk) / line["slot"], 1) if line["slot"] > 0 else 0
        out.append(row)
        flag = " FAST" if row["cps"] > TOO_FAST else ""
        print(f'{i:>3}. [{row["emotion_here"]:<7}] {line["text"][:48]:<48} → {mk[:60]}{flag}', flush=True)
    return out


def md_cell(s: str) -> str:
    return str(s).replace("|", "\\|").replace("\n", " ⏎ ")


def report(rows: list[dict], path: Path, server: str, prompt: str) -> None:
    fast = sum(r["cps"] > TOO_FAST for r in rows)
    multi = sum(len([x for x in r["raw"].splitlines() if x.strip()]) > 1 for r in rows)
    no_bar = sum("|" not in r["raw"] for r in rows)
    differ = sum((r["server"].get("text"), r["server"].get("emotion")) != (r["text_here"], r["emotion_here"]) for r in rows)
    emotions: dict[str, int] = {}
    for r in rows:
        emotions[r["emotion_here"]] = emotions.get(r["emotion_here"], 0) + 1
    secs = [r["seconds"] for r in rows if r["seconds"]]
    lines = [
        f"# Prompt tuning, {time.strftime('%Y-%m-%d %H:%M')}",
        "",
        f"Server {server}, {len(rows)} lines. "
        f"Too fast (> {TOO_FAST:g} chars/s): {fast}. Answers with extra lines: {multi}. Without `|`: {no_bar}. "
        f"Parsed differently here than on the server: {differ}. "
        f"Translation time: {sum(secs) / max(1, len(secs)):.2f} s a line.",
        "",
        "Emotions: " + ", ".join(f"{e} {n}" for e, n in sorted(emotions.items(), key=lambda x: -x[1])),
        "",
        "| # | English | Macedonian | Emotion | Words | Slot s | Chars/s | Raw answer |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for i, r in enumerate(rows, 1):
        cps = f'**{r["cps"]}**' if r["cps"] > TOO_FAST else r["cps"]
        lines.append(f'| {i} | {md_cell(r["text"])} | {md_cell(r["text_here"])} | {r["emotion_here"]} | '
                     f'{r["words"]} | {r["slot"]} | {cps} | `{md_cell(r["raw"])[:200]}` |')
    lines += ["", "## Prompt of the first line", "", "```", prompt, "```", ""]
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("subtitles", nargs="*", type=Path, help="VTT, SRT or TTML files (default: site/videos)")
    ap.add_argument("-n", type=int, default=30, help="how many lines (default 30)")
    ap.add_argument("--again", type=Path, help="send the lines of an earlier run's .jsonl again")
    ap.add_argument("--server", default=os.environ.get("AJ_SERVER", "http://localhost:8000"))
    ap.add_argument("--key", default=os.environ.get("AJ_KEY", ""))
    ap.add_argument("--out", type=Path, default=ROOT / "out" / "tune")
    ap.add_argument("--server-prompt", action="store_true",
                    help="let the server build the prompt from its deployed server/prep (default: this checkout's)")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")   # Cyrillic on a Windows console

    try:
        health = call(args.server, args.key, "GET", "/health", timeout=15)
    except Exception as e:  # noqa: BLE001
        sys.exit(f"cannot reach {args.server}: {e}")
    if health.get("models") != "ready":
        sys.exit(f"models are {health.get('models')} on {args.server}; try again in a minute")
    if health.get("fake"):
        print("note: the server is in fake mode, so the 'translations' are only transliterations\n")

    if args.again:
        lines = [json.loads(ln) for ln in args.again.read_text(encoding="utf-8").splitlines() if ln.strip()]
        lines = [{k: r[k] for k in ("file", "id", "start", "slot", "text", "before", "after")} for r in lines]
    else:
        lines = pick_lines(args.subtitles or default_files(), args.n)
    if not lines:
        sys.exit("no subtitle lines found")

    source = "the server's deployed server/prep" if args.server_prompt else "this checkout's server/prep"
    print(f"prompt from {source}\n")
    rows = run(lines, args.server, args.key, local_prompt=not args.server_prompt)
    args.out.mkdir(parents=True, exist_ok=True)
    stem = args.out / time.strftime("%Y%m%d-%H%M%S")
    with open(stem.with_suffix(".jsonl"), "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    prompt = rows[0].get("prompt") or "(the server did not answer the first line)"
    report(rows, stem.with_suffix(".md"), args.server, prompt)
    print(f"\n{stem.with_suffix('.md')}\n{stem.with_suffix('.jsonl')}")


if __name__ == "__main__":
    main()
