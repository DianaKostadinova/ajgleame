"""Dub a whole episode ahead of time, so it plays instantly in the demo.

    python scripts/pregenerate.py episode.ttml --source netflix --title-id 81234567
    python scripts/pregenerate.py site/videos/abc.vtt --source youtube --title-id abc --voice ana

Reads WebVTT, SRT or Netflix's TTML (DFXP), posts the lines as one session, and waits on
/progress until every line is dubbed. The server caches by content, so when the extension later
sends the same subtitle file, every line is already there.

Server and key: --server / --key, or the AJ_SERVER / AJ_KEY environment variables
(default server http://localhost:8000). Standard library only.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

# --- subtitle files ----------------------------------------------------------------------------

_VTT_TIME = re.compile(r"((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})")


def _clock(s: str) -> float:
    parts = s.replace(",", ".").split(":")
    return sum(float(p) * 60 ** i for i, p in enumerate(reversed(parts)))


def parse_vtt(text: str) -> list[dict]:
    """WebVTT and SRT: a timing line, then text lines until a blank line."""
    cues, lines = [], text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    i = 0
    while i < len(lines):
        m = _VTT_TIME.search(lines[i])
        i += 1
        if not m:
            continue
        body = []
        while i < len(lines) and lines[i].strip():
            body.append(lines[i].strip())
            i += 1
        if body:
            cues.append({"start": _clock(m.group(1)), "end": _clock(m.group(2)), "text": "\n".join(body)})
    return cues


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _attr(el: ET.Element, name: str) -> str | None:
    for k, v in el.attrib.items():
        if _local(k) == name:
            return v
    return None


def _ttml_time(value: str, tick_rate: float, frame_rate: float) -> float:
    value = value.strip()
    if m := re.fullmatch(r"([\d.]+)(h|m|s|ms|f|t)", value):
        n, unit = float(m.group(1)), m.group(2)
        return {"h": n * 3600, "m": n * 60, "s": n, "ms": n / 1000,
                "f": n / frame_rate, "t": n / tick_rate}[unit]
    parts = value.split(":")
    if len(parts) == 4:  # HH:MM:SS:FF
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2]) + float(parts[3]) / frame_rate
    return _clock(value)


def _text(el: ET.Element) -> str:
    out = [el.text or ""]
    for child in el:
        out.append("\n" if _local(child.tag) == "br" else _text(child))
        out.append(child.tail or "")
    return "".join(out)


def parse_ttml(text: str) -> list[dict]:
    """Netflix serves TTML (DFXP) with times in ticks: begin="123456789t", ttp:tickRate=10000000."""
    root = ET.fromstring(text.encode("utf-8") if isinstance(text, str) else text)
    tick_rate = float(_attr(root, "tickRate") or 10_000_000)
    frame_rate = float(_attr(root, "frameRate") or 30)
    cues = []
    for p in root.iter():
        if _local(p.tag) != "p" or _attr(p, "begin") is None:
            continue
        start = _ttml_time(_attr(p, "begin"), tick_rate, frame_rate)
        if (end := _attr(p, "end")) is not None:
            end_s = _ttml_time(end, tick_rate, frame_rate)
        else:
            end_s = start + _ttml_time(_attr(p, "dur") or "2s", tick_rate, frame_rate)
        body = "\n".join(ln.strip() for ln in _text(p).split("\n") if ln.strip())
        if body:
            cues.append({"start": round(start, 3), "end": round(end_s, 3), "text": body})
    return cues


def read_cues(path: Path) -> list[dict]:
    raw = path.read_text(encoding="utf-8-sig")
    cues = parse_ttml(raw) if raw.lstrip().startswith("<") else parse_vtt(raw)
    cues.sort(key=lambda c: c["start"])
    return [{"id": f"c{i + 1}", **c} for i, c in enumerate(cues)]


# --- server ------------------------------------------------------------------------------------

def call(server: str, key: str, method: str, path: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(server.rstrip("/") + path, method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"X-AJ-Key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path}: HTTP {e.code} {e.read().decode(errors='replace')[:300]}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("subtitles", type=Path, help="VTT, SRT or TTML file")
    ap.add_argument("--source", required=True, choices=["netflix", "youtube"])
    ap.add_argument("--title-id", required=True, help="Netflix or YouTube video id")
    ap.add_argument("--voice", help="voice id (default: the server's first voice)")
    ap.add_argument("--server", default=os.environ.get("AJ_SERVER", "http://localhost:8000"))
    ap.add_argument("--key", default=os.environ.get("AJ_KEY", ""))
    args = ap.parse_args()

    cues = read_cues(args.subtitles)
    if not cues:
        sys.exit(f"no subtitle lines found in {args.subtitles}")
    print(f"{len(cues)} lines, {cues[0]['start']:.1f}-{cues[-1]['end']:.1f} s, from {args.subtitles.name}")

    health = call(args.server, args.key, "GET", "/health")
    print(f"server {args.server}: models {health['models']}{' (fake)' if health.get('fake') else ''}")
    body = {"source": args.source, "title_id": args.title_id, "lang": "mk", "cues": cues, "whole": True}
    if args.voice:
        body["voice"] = args.voice
    session = call(args.server, args.key, "POST", "/sessions", body)
    sid = session["session"]
    print(f"session {sid}: {session['cached']} already cached")

    t0, last = time.time(), None
    while True:
        p = call(args.server, args.key, "GET", f"/sessions/{sid}/progress")
        if (p["done"], p.get("failed")) != last:
            last = (p["done"], p.get("failed"))
            rate = p["done"] / max(time.time() - t0, 1e-6)
            eta = (p["total"] - p["done"]) / rate if rate and p["done"] < p["total"] else 0
            print(f"  {p['done']}/{p['total']}  failed {p.get('failed', 0)}  "
                  f"{time.time() - t0:.0f} s{f', ~{eta / 60:.0f} min left' if eta else ''}", flush=True)
        if p["done"] >= p["total"]:
            break
        time.sleep(2)
    if p.get("failed"):
        sys.exit(f"done with {p['failed']} failed lines (see the server log)")
    print(f"done in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
