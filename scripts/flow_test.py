"""Full-flow test against a running server, the way the extension uses it.

    python scripts/flow_test.py out/test/merry-madagascar.vtt --reference out/test/merry-madagascar.reference.jsonl
    (AJ_SERVER / AJ_KEY or --server / --key, as for pregenerate.py)

1. cold start   POST a new session; time to the first line's audio
2. playback     plays the episode for --play seconds (at --rate x speed), asking for each line
                --lead seconds before it starts with ?at=<playhead>, as the extension does;
                counts lines whose audio was not there in time
3. seek         jumps to the middle (?at=) and times how long that line takes
4. whole        waits on /progress until every line is dubbed (lines per minute)
5. warm         posts the same episode again: every line should be cached
6. report       <out>.md: English, our Macedonian, the human Macedonian, emotion, fit; a few WAVs;
                chrF against the human lines when sacrebleu is installed

Standard library only (sacrebleu optional).
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import threading
import time
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pregenerate import call, read_cues  # noqa: E402


def wav_seconds(b64: str | None) -> float:
    if not b64:
        return 0.0
    with wave.open(io.BytesIO(base64.b64decode(b64))) as w:
        return w.getnframes() / w.getframerate()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("subtitles", type=Path)
    ap.add_argument("--reference", type=Path, help="jsonl from opus_episode.py")
    ap.add_argument("--source", default="youtube", choices=["netflix", "youtube"])
    ap.add_argument("--title-id", default="flow-test")
    ap.add_argument("--voice")
    ap.add_argument("--play", type=float, default=90, help="seconds of playback to simulate")
    ap.add_argument("--rate", type=float, default=1.0, help="playback speed (fake mode: try 10)")
    ap.add_argument("--lead", type=float, default=3.0, help="ask for a line this early")
    ap.add_argument("--out", type=Path, help="report path without extension (default: next to the subtitles)")
    ap.add_argument("--server", default=os.environ.get("AJ_SERVER", "http://localhost:8000"))
    ap.add_argument("--key", default=os.environ.get("AJ_KEY", ""))
    a = ap.parse_args()
    out = a.out or a.subtitles.with_suffix("")
    out = out.with_name(out.name + ".flow")
    cues = read_cues(a.subtitles)
    by_id = {c["id"]: c for c in cues}
    srv = lambda m, p, b=None: call(a.server, a.key, m, p, b)  # noqa: E731
    get = lambda sid, cid, at: srv("GET", f"/sessions/{sid}/cues/{cid}?at={at:.2f}")  # noqa: E731

    h = srv("GET", "/health")
    print(f"server {a.server}: {h}")
    while h["models"] == "loading":
        time.sleep(5)
        h = srv("GET", "/health")
    if h["models"] != "ready":
        sys.exit(f"models: {h}")

    body = {"source": a.source, "title_id": a.title_id, "lang": "mk", "cues": cues, "whole": True}
    if a.voice:
        body["voice"] = a.voice
    results: dict[str, dict] = {}
    lines = []

    # 1. cold start
    t0 = time.time()
    s = srv("POST", "/sessions", body)
    sid = s["session"]
    post_s = time.time() - t0
    first = cues[0]
    results[first["id"]] = get(sid, first["id"], first["start"])
    first_s = time.time() - t0
    lines.append(f"cold start: POST {post_s:.2f} s ({s['cached']} of {len(cues)} cached), "
                 f"first line's audio after {first_s:.1f} s")
    print(lines[-1])

    # 2. playback from the first line
    start_at = first["start"]
    wall0 = time.time()
    playhead = lambda: start_at + (time.time() - wall0) * a.rate  # noqa: E731
    late, asked, waits = [], 0, []
    for c in cues:
        if c["start"] > start_at + a.play:
            break
        while playhead() < c["start"] - a.lead:
            time.sleep(0.02)
        asked += 1
        t = time.time()
        r = results.get(c["id"]) or get(sid, c["id"], playhead())
        results[c["id"]] = r
        waits.append(time.time() - t)
        if playhead() > c["start"]:
            late.append((c["id"], playhead() - c["start"]))
    msg = f"playback {a.play:.0f} s at {a.rate}x, asking {a.lead} s ahead: {asked} lines, {len(late)} late"
    if late:
        msg += f" (worst {max(x for _, x in late):.1f} s late)"
    if waits:
        msg += f", median wait {sorted(waits)[len(waits) // 2]:.2f} s"
    lines.append(msg)
    print(lines[-1])

    # 3. seek to the middle
    mid = cues[len(cues) // 2]
    t = time.time()
    results[mid["id"]] = get(sid, mid["id"], mid["start"])
    lines.append(f"seek to {mid['start']:.0f} s ({mid['id']}): audio after {time.time() - t:.1f} s")
    print(lines[-1])

    # 4. the whole episode
    t, last = time.time(), -1
    while True:
        p = srv("GET", f"/sessions/{sid}/progress")
        if p["done"] != last and p["done"] % 25 == 0:
            print(f"  {p['done']}/{p['total']}")
        last = p["done"]
        if p["done"] >= p["total"]:
            break
        time.sleep(2)
    total_s = time.time() - t0
    lines.append(f"whole episode: {p['total']} lines in {total_s:.0f} s "
                 f"({p['total'] / total_s * 60:.0f} lines/min), {p.get('failed', 0)} failed")
    print(lines[-1])

    # 5. warm: the same episode again
    t = time.time()
    s2 = srv("POST", "/sessions", {**body, "title_id": a.title_id})
    lines.append(f"second viewing: {s2['cached']} of {p['total']} cached, POST {time.time() - t:.2f} s")
    print(lines[-1])

    # 6. report
    for c in cues:
        if c["id"] not in results:
            results[c["id"]] = get(s2["session"], c["id"], c["start"])
    ref = {}
    if a.reference:
        ref = {r["id"]: r for r in map(json.loads, a.reference.read_text(encoding="utf-8").splitlines())}
    wav_dir = out.with_name(out.name + "-wav")
    wav_dir.mkdir(parents=True, exist_ok=True)
    over, rows, emotions = 0, [], {}
    for i, c in enumerate(cues):
        r = results[c["id"]]
        secs = wav_seconds(r["wav"])
        nxt = cues[i + 1]["start"] if i + 1 < len(cues) else c["end"] + 1
        room = max(c["end"] - c["start"], min(nxt - 0.05, c["end"] + 0.6) - c["start"])
        over += secs > room + 0.05
        emotions[r["emotion"]] = emotions.get(r["emotion"], 0) + 1
        if r["wav"] and i < 20:
            (wav_dir / f"{c['id']}.wav").write_bytes(base64.b64decode(r["wav"]))
        rows.append((c, r, secs, room))
    lines.append(f"fit: {over} of {len(cues)} lines run past their slot; emotions {emotions}")
    print(lines[-1])
    if ref:
        try:
            import sacrebleu
            hyp = [r["text"] for _, r, _, _ in rows]
            refs = [ref.get(c["id"], {}).get("mk", "") for c, _, _, _ in rows]
            lines.append(f"chrF vs the human subtitles: {sacrebleu.corpus_chrf(hyp, [refs]).score:.1f}")
        except ImportError:
            lines.append("chrF: pip install sacrebleu to score against the human subtitles")
        print(lines[-1])

    md = [f"# Flow test: {a.subtitles.name}", "", f"Server {a.server}, health {h}", ""]
    md += [f"- {x}" for x in lines] + ["", f"First 20 WAVs: {wav_dir}", "",
                                       "| id | English | ours | human | emotion | s / slot |",
                                       "| --- | --- | --- | --- | --- | --- |"]
    esc = lambda x: str(x).replace("|", "\\|").replace("\n", " ")  # noqa: E731
    for c, r, secs, room in rows:
        md.append(f"| {c['id']} | {esc(c['text'])} | {esc(r['text'])} | "
                  f"{esc(ref.get(c['id'], {}).get('mk', ''))} | {r['emotion']} | {secs:.1f} / {room:.1f} |")
    out.with_name(out.name + ".md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"report: {out.with_name(out.name + '.md')}")


if __name__ == "__main__":
    main()
