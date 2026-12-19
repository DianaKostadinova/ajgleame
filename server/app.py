"""AJgleame server: the dubbing API and the website, in one FastAPI app.

    DUB_FAKE=1 uvicorn server.app:app --port 8000      any laptop, standard library audio
    uvicorn server.app:app --port 8000                 GPU box: Gemma + OmniVoice (server/real.py)

Environment:
    AJ_KEY      demo key; every API call carries it as ?key=, the X-AJ-Key header, or the cookie
                set when a page is opened with ?key=. Unset: no check (local development only).
    DUB_FAKE    1 = fake models
    AJ_CACHE    cache folder (default: <temp>/ajgleame-cache)
    AJ_WAIT     seconds a GET for a line waits for its audio before answering 504 (default 90)
"""

from __future__ import annotations

import asyncio
import base64
import logging
import os
import secrets
import tempfile
import threading
import time
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from server import cast, prep
from server.dubber import Dubber, Queue

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("aj")

ROOT = Path(__file__).resolve().parents[1]
FAKE = os.environ.get("DUB_FAKE", "") not in ("", "0", "false")
KEY = os.environ.get("AJ_KEY", "")
CACHE = Path(os.environ.get("AJ_CACHE") or Path(tempfile.gettempdir()) / "ajgleame-cache")
WAIT = float(os.environ.get("AJ_WAIT", "90"))
COOKIE = "aj_key"

if not KEY:
    log.warning("AJ_KEY is not set: the API is open to anyone who can reach it")

# --- models ----------------------------------------------------------------------------------
if FAKE:
    from server.engines import FakeEngine
    engine = FakeEngine(CACHE / "fake")
else:
    from server.real import RealEngine
    engine = RealEngine(CACHE / "real")

state = {"models": "loading", "error": None}
ready = threading.Event()


def _load() -> None:
    t = time.time()
    try:
        engine.load()
    except Exception as e:  # noqa: BLE001 - reported on /health
        log.exception("model loading failed")
        state.update(models="error", error=f"{type(e).__name__}: {e}")
        return
    state["models"] = "ready"
    ready.set()
    log.info("models ready (%s) in %.0f s", engine.name, time.time() - t)


threading.Thread(target=_load, name="load-models", daemon=True).start()
dubber = Dubber(engine, CACHE)
queue = Queue(dubber, ready)

# --- app -------------------------------------------------------------------------------------
app = FastAPI(title="AJgleame", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"],
                   allow_headers=["X-AJ-Key", "Content-Type"])


def _valid(key: str | None) -> bool:
    return not KEY or (bool(key) and secrets.compare_digest(key, KEY))


def require_key(request: Request) -> None:
    for key in (request.query_params.get("key"), request.headers.get("x-aj-key"), request.cookies.get(COOKIE)):
        if key and _valid(key):
            return
    if not KEY:
        return
    raise HTTPException(401, "missing or wrong key")


@app.middleware("http")
async def remember_key(request: Request, call_next):
    """Opening any page with a valid ?key= stores it in a cookie, so the website's own requests
    (and the extension download link) work without repeating it."""
    response = await call_next(request)
    key = request.query_params.get("key")
    if KEY and key and _valid(key) and request.cookies.get(COOKIE) != key:
        response.set_cookie(COOKIE, key, max_age=7 * 24 * 3600, httponly=True, samesite="lax",
                            secure=request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https")
    return response


class Cue(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    start: float = Field(ge=0)
    end: float = Field(ge=0)
    text: str = Field(max_length=2000)
    speaker: str | None = Field(None, max_length=80)
    gender: Literal["m", "f"] | None = None
    voice: str | None = Field(None, max_length=64)   # this line's voice, chosen by the client


class NewSession(BaseModel):
    source: Literal["netflix", "youtube"]
    title_id: str = Field(max_length=200)
    lang: str = "mk"
    voice: str | None = None
    cast: dict[str, str] = {}   # speaker -> voice id, to set voices by hand
    cues: list[Cue] = Field(min_length=1, max_length=5000)
    at: float | None = Field(None, ge=0)   # where the viewer is, when not at the start
    whole: bool = False   # dub every line now, not just the next few minutes (scripts/pregenerate.py)


class ChatMessage(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str = Field(max_length=20000)


class DebugTranslate(BaseModel):
    text: str = Field("", max_length=2000)
    before: list[str] = []
    after: list[str] = []
    messages: list[ChatMessage] | None = Field(None, min_length=1, max_length=40)


def _voices() -> list[dict]:
    voices_dir = ROOT / "voices"
    listing = voices_dir / "voices.json"
    if listing.is_file():
        import json
        return json.loads(listing.read_text(encoding="utf-8"))
    found = sorted(p.name for p in voices_dir.iterdir() if p.is_dir()) if voices_dir.is_dir() else []
    return [{"id": v, "name": v.replace("_", " ").replace("-", " ").title()} for v in found] or \
        [{"id": "default", "name": "Default"}]


@app.get("/health")
def health() -> dict:
    out = {"models": state["models"], "fake": FAKE}
    if state["error"]:
        out["error"] = state["error"]
    return out


@app.get("/voices", dependencies=[Depends(require_key)])
def voices() -> list[dict]:
    return _voices()


def _apply_fixed(cues: list[dict], source: str, title_id: str, voice_ids: set[str], cast: bool = True) -> int:
    """Lines checked by hand (server/fixed/<source>-<id>.json, a list of {"at": start seconds, "en",
    and any of "mk" + "emotion" (skips the translator), "voice", "pitch" (semitones)}). Without
    cast (the viewer picked one voice), the text is kept but not the per-character voice and pitch."""
    import json
    import re
    path = Path(__file__).resolve().parent / "fixed" / f"{source}-{re.sub(r'[^A-Za-z0-9_-]', '_', title_id)}.json"
    if not path.is_file():
        return 0
    n = 0
    for f in json.loads(path.read_text(encoding="utf-8")):
        cue = min(cues, key=lambda c: abs(c["start"] - f["at"]), default=None)
        if cue is not None and abs(cue["start"] - f["at"]) < 0.05:
            if "mk" in f:
                cue["fixed"] = {"mk": f["mk"], "emotion": f.get("emotion")}
            if cast and f.get("voice") in voice_ids:
                cue["voice"] = f["voice"]
            if cast and f.get("pitch"):
                cue["pitch"] = float(f["pitch"])
            n += 1
    return n


def _demo_ids() -> set[str]:
    """The site's demo cartoons (site/videos/videos.json): voiced with more care, see dubber.BEST_*."""
    import json
    try:
        return {v["youtube"] for v in json.loads((ROOT / "site" / "videos" / "videos.json").read_text(encoding="utf-8"))}
    except (OSError, ValueError, KeyError, TypeError):
        return set()


@app.post("/sessions", dependencies=[Depends(require_key)])
def new_session(body: NewSession) -> dict:
    ids = [c.id for c in body.cues]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "cue ids must be unique")
    cues = prep.clean_cues([c.model_dump() for c in body.cues])
    voices_ = _voices()
    # "auto" (or no voice): a voice per character, from the speakers file (scripts/diarize.py)
    # and any speakers the cues name. A voice picked by hand is used for every line.
    auto = body.voice in (None, "auto")
    voice = voices_[0]["id"] if auto else body.voice
    turns = cast.load_turns(ROOT, body.source, body.title_id) if auto else []
    labelled = cast.label(cues, turns)
    if not auto and not body.cast:
        for c in cues:  # one voice for everyone (the speaker's gender still reaches the translator)
            c.pop("speaker", None)
    # hand-checked demo lines (server/fixed/): their Macedonian, voice and pitch win over the rest
    fixed = _apply_fixed(cues, body.source, body.title_id, {v["id"] for v in voices_}, cast=auto)
    if fixed:
        log.info("%d lines of %s %s are hand-checked", fixed, body.source, body.title_id)
    roles = cast.assign(cues, voices_, voice, body.cast)
    s = queue.add(voice, cues, best=body.source == "youtube" and body.title_id in _demo_ids(),
                  whole=body.whole, at=body.at)
    s.source, s.title_id, s.roles = body.source, body.title_id, roles
    log.info("session %s is %s %s, voice %s, %d speakers (%d lines from the speakers file)",
             s.id, body.source, body.title_id, voice, len(roles), labelled)
    return {"session": s.id, "cached": len(s.results), "cast": roles}


def _session(session: str):
    s = queue.sessions.get(session)
    if s is None:
        raise HTTPException(404, "no such session (the server may have restarted: post it again)")
    return s


@app.get("/sessions/{session}/progress", dependencies=[Depends(require_key)])
def progress(session: str) -> dict:
    s = _session(session)
    queue.touch(s)
    return {"done": s.done, "total": len(s.cues), "failed": len(s.errors), "ahead": s.ahead}


@app.get("/sessions/{session}/cues/{cue_id}", dependencies=[Depends(require_key)])
async def cue(session: str, cue_id: str, at: float | None = None) -> dict:
    s = _session(session)
    if cue_id not in s.index:
        # clean_cues drops lines with nothing to say ([MUSIC], empty): answer them with silence
        return {"text": "", "emotion": "neutral", "seconds": 0.0, "wav": None}
    queue.touch(s, cue_id, at)
    deadline = time.monotonic() + WAIT
    end = s.cues[s.index[cue_id]]["end"]
    try:
        while cue_id not in s.results and cue_id not in s.errors:
            if at is not None and at <= end < s.focus - 0.5 and cue_id not in s.running:
                # the viewer has moved past this line since asking: let the lines ahead go first
                raise HTTPException(504, "the video is past this line")
            if time.monotonic() > deadline:
                raise HTTPException(504, "still dubbing this line; ask again")
            await asyncio.sleep(0.05)
    finally:
        queue.release(s, cue_id)
    if cue_id in s.errors:
        raise HTTPException(500, f"dubbing failed: {s.errors[cue_id]}")
    r = s.results[cue_id]
    wav = None
    if r["wav"]:
        wav = base64.b64encode(await asyncio.to_thread(Path(r["wav"]).read_bytes)).decode()
    c = s.cues[s.index[cue_id]]
    return {"text": r["text"], "emotion": r["emotion"], "seconds": r["seconds"], "wav": wav,
            "speaker": c.get("speaker"), "voice": c.get("voice")}


@app.post("/debug/translate", dependencies=[Depends(require_key)])
def debug_translate(body: DebugTranslate) -> dict:
    """The translator's raw answer for one line, uncached, for tuning the prompt in server/prep.
    With "messages", those exact chat messages go to the model instead of
    prep.translation_messages(text, before, after), so a prompt can be tried without a deploy."""
    if body.messages is None and not body.text.strip():
        raise HTTPException(422, 'give "text" or "messages"')
    if not ready.is_set():
        raise HTTPException(503, f"models are {state['models']}")
    if body.messages is not None:
        messages = [m.model_dump() for m in body.messages]
    else:
        messages = prep.translation_messages(body.text, body.before, body.after)
    t = time.time()
    with engine.lock:
        raw = engine.translate_raw(messages)
    try:
        text, emotion = prep.parse_translation(raw)
        parsed = {"text": text, "emotion": emotion}
    except Exception as e:  # noqa: BLE001 - show the prep error to whoever is tuning it
        parsed = {"error": f"{type(e).__name__}: {e}"}
    return {"raw": raw, "parsed": parsed, "messages": messages, "seconds": round(time.time() - t, 2)}


@app.get("/extension.json")
def extension_version():
    """The extension's version on the server (no key): the installed extension compares it with its
    own and tells the user when a newer one can be downloaded."""
    import json
    manifest = ROOT / "extension" / "dist" / "manifest.json"
    if not manifest.is_file():
        raise HTTPException(404, "no extension on this server")
    return {"version": json.loads(manifest.read_text(encoding="utf-8"))["version"]}


@app.get("/extension.zip", dependencies=[Depends(require_key)])
def extension_zip():
    path = Path(os.environ.get("AJ_EXTENSION_ZIP") or ROOT / "extension.zip")
    if not path.is_file():
        raise HTTPException(404, "extension.zip is built by infra/aws/deploy.sh")
    return FileResponse(path, media_type="application/zip", filename="ajgleame-extension.zip")


SITE = ROOT / "site"
if SITE.is_dir():
    app.mount("/", StaticFiles(directory=SITE, html=True), name="site")
else:
    @app.get("/", response_class=HTMLResponse)
    def placeholder() -> str:
        return "<!doctype html><title>AJgleame</title><h1>AJgleame</h1><p>The website (site/) is not here yet.</p>"
