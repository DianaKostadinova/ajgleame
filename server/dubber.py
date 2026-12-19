"""Dubbing one line, the on-disk cache, and the background queue.

One line:  prep.translation_messages -> translator -> prep.parse_translation
           -> prep.speakable + prep.reference_clip -> voice -> check (Macedonian Whisper hears it;
              garbled takes are voiced again) -> fit.decide_fit: speed up a little, or ask the
              translator once for a shorter line when even that is too long

Cache (one JSON file per key under <cache>/<engine>/):
    tr/     translator answer, keyed by the exact chat messages and the model
    takes/  voiced take {wav, seconds}, keyed by (speakable text, voice, emotion, the clip's content
            (WAV + its .txt), speed)
    refs/   content-addressed copies of the reference clips, which the voice model reads
Keys include the prompt and the clip, so a prompt change in server/prep re-translates by itself.
A second session for the same episode finds everything here and is ready at once.

Queue: one worker thread, one line at a time. Order: lines someone is waiting for, then lines
of sessions being watched (most recently asked about first), only those in the next AHEAD seconds
from the playhead `?at=`, then sessions posted with "whole" (scripts/pregenerate.py), every line.
A viewer who leaves costs at most those few minutes: nothing more is dubbed for a session nobody
has asked about for IDLE seconds, until someone asks again.
"""

from __future__ import annotations

import hashlib
import inspect
import json
import logging
import os
import secrets
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from server import prep

log = logging.getLogger("aj")

try:
    from dubbing.stages.fit import FitAction, decide_fit
except ImportError:  # fake mode without dubbing-studio: same rule as dubbing/stages/fit.py
    from enum import Enum

    class FitAction(str, Enum):
        ok = "ok"
        stretch = "stretch"
        shorten = "shorten"

    @dataclass(frozen=True)
    class _Fit:
        action: FitAction
        tempo: float

    def decide_fit(take_seconds: float, slot_seconds: float, max_stretch: float) -> _Fit:
        if slot_seconds <= 0:
            return _Fit(FitAction.shorten, 1.0)
        ratio = take_seconds / slot_seconds
        if ratio <= 1.0:
            return _Fit(FitAction.ok, 1.0)
        if ratio <= 1.0 + max_stretch:
            return _Fit(FitAction.stretch, round(ratio, 3))
        return _Fit(FitAction.shorten, 1.0)

EMOTIONS = ("neutral", "happy", "angry", "sad", "scared", "whisper")
TRIES = int(os.environ.get("AJ_TRIES", "2"))          # voicings of a line before taking the best
CHECK_MIN_WORDS = 3   # shorter lines are not checked
MAX_CER = float(os.environ.get("AJ_MAX_CER", "0.2"))  # take check: above this, voice it again
LIP_SLOWEST = 0.85  # demo lip sync: a short line is spoken at most this much slower
# "best" sessions (the site's demo cartoons, voiced once and kept): more takes, stricter check
BEST_TRIES, BEST_MIN_WORDS, BEST_MAX_CER = 4, 2, 0.12
QUICK_LINES = 3     # a viewer's first lines are voiced once and not checked, so the video starts sooner
CONTEXT = 2        # neighbouring lines the translator sees on each side
SLOT_EXTRA = 0.6    # a line may run this far past its cue end when the next line starts later
AHEAD = float(os.environ.get("AJ_AHEAD", "300"))  # seconds of the video dubbed ahead of the viewer
IDLE = 180          # a session nobody asked about for this long has no viewer any more


try:
    _TAKES_GENDER = "gender" in inspect.signature(prep.translation_messages).parameters
except (TypeError, ValueError):
    _TAKES_GENDER = False


def _key(*parts: object) -> str:
    return hashlib.sha1(json.dumps(parts, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


class NotCached(Exception):
    pass


class Dubber:
    def __init__(self, engine, cache_dir: Path) -> None:
        self.engine = engine
        self.root = cache_dir / engine.name
        (self.root / "tr").mkdir(parents=True, exist_ok=True)
        (self.root / "takes").mkdir(parents=True, exist_ok=True)
        self._clips: dict[tuple, tuple[str, str]] = {}

    # --- cache ---------------------------------------------------------------------------
    def _get(self, kind: str, key: str) -> dict | None:
        path = self.root / kind / f"{key}.json"
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return None
        if kind == "takes" and not Path(value["wav"]).is_file():
            return None
        return value

    def _put(self, kind: str, key: str, value: dict) -> None:
        path = self.root / kind / f"{key}.json"
        tmp = path.with_suffix(f".{secrets.token_hex(3)}.tmp")
        tmp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)

    # --- one line --------------------------------------------------------------------------
    def raw_translation(self, messages: list[dict], compute: bool = True) -> str:
        key = _key(getattr(self.engine, "model_id", self.engine.name), messages)
        hit = self._get("tr", key)
        if hit is not None:
            return hit["raw"]
        if not compute:
            raise NotCached
        with self.engine.lock:
            raw = self.engine.translate_raw(messages)
        self._put("tr", key, {"raw": raw})
        return raw

    def clip(self, ref: str | None) -> tuple[str | None, str | None]:
        """(content-addressed copy of the reference clip, its hash). The hash covers the WAV and
        the .txt next to it, so re-recording a clip at the same path gives new takes. The copy
        (refs/<hash>.wav + .txt) is what the voice model gets, since dubbing-studio's OmniVoice
        wrapper also caches by the clip's path."""
        if not ref:
            return None, None
        src = Path(ref)
        st = src.stat()
        txt = src.with_suffix(".txt")
        tst = txt.stat() if txt.is_file() else None
        memo = (str(src), st.st_mtime_ns, st.st_size, tst and tst.st_mtime_ns, tst and tst.st_size)
        hit = self._clips.get(memo)
        if hit:
            return hit
        wav_bytes = src.read_bytes()
        txt_bytes = txt.read_bytes() if tst else b""
        digest = hashlib.sha1(wav_bytes + b"\0" + txt_bytes).hexdigest()[:16]
        copy = self.root / "refs" / f"{digest}.wav"
        if not copy.is_file():
            copy.parent.mkdir(parents=True, exist_ok=True)
            if txt_bytes:
                copy.with_suffix(".txt").write_bytes(txt_bytes)
            tmp = copy.with_suffix(f".{secrets.token_hex(3)}.tmp")
            tmp.write_bytes(wav_bytes)
            tmp.replace(copy)
        self._clips[memo] = (str(copy), digest)
        return self._clips[memo]

    def take(self, text: str, voice: str, emotion: str, ref: str | None, speed: float,
             compute: bool = True, seed: int = 0, check: bool = False) -> dict:
        """One voiced take {wav, seconds, speed, seed, cer}. With check, `cer` is how far the
        Macedonian Whisper's transcript is from the text (None: no checker)."""
        ref, clip_hash = self.clip(ref)
        parts = [getattr(self.engine, "tts_id", self.engine.name), text, voice, emotion, clip_hash, round(speed, 3)]
        key = _key(*parts, seed) if seed else _key(*parts)
        hit = self._get("takes", key)
        if hit is not None and (not check or "cer" in hit):
            return hit
        if not compute:
            raise NotCached
        if hit is None:
            with self.engine.lock:
                wav, seconds = self.engine.synthesize(text, ref, speed, seed)
            hit = {"wav": str(wav), "seconds": round(float(seconds), 3), "speed": speed, "seed": seed}
        if check:
            with self.engine.lock:
                cer = self.engine.check(Path(hit["wav"]), text)
            hit["cer"] = None if cer is None else round(float(cer), 4)
        self._put("takes", key, hit)
        return hit

    def voiced(self, text: str, voice: str, emotion: str, ref: str | None, compute: bool,
               best_mode: bool = False, quick: bool = False) -> dict | None:
        """The best checked take of a line at normal speed, or None when OmniVoice cannot voice it.
        A take the check hears as garbled (cer > MAX_CER) is voiced again with another seed, up to
        TRIES times; the plain text (no stress marks) is the last resort. With quick, the first take
        is used as it is; the next session with this line checks it."""
        tries, min_words, max_cer = ((BEST_TRIES, BEST_MIN_WORDS, BEST_MAX_CER) if best_mode
                                     else (TRIES, CHECK_MIN_WORDS, MAX_CER))
        if quick:
            tries = 1
        best = None
        for spoken in dict.fromkeys([prep.speakable(text), text]):
            for seed in range(tries):
                try:
                    # Whisper misjudges very short clips ("Ох!", "Да!"): those skip the check
                    t = self.take(spoken, voice, emotion, ref, 1.0, compute, seed=seed,
                                  check=not quick and len(text.split()) >= min_words)
                except NotCached:
                    raise
                except Exception:  # noqa: BLE001 - OmniVoice now and then makes no audio and raises
                    log.exception("voicing %r (seed %d) failed", spoken, seed)
                    continue
                t = {**t, "spoken": spoken}
                if t.get("cer") is None or t["cer"] <= max_cer:
                    return t
                if best is None or t["cer"] < best["cer"]:
                    best = t
            if best is not None:
                return best
        return best

    def dub(self, line: str, before: list[str], after: list[str], slot: float, voice: str,
            compute: bool = True, gender: str | None = None, best: bool = False,
            fixed: dict | None = None, pitch: float = 0.0, lip: float | None = None,
            quick: bool = False) -> dict:
        """{text, emotion, seconds, wav (path), cer}. With compute=False, raises NotCached unless
        every step is already on disk."""
        # the speaker's gender, for Macedonian past tense and adjectives, once prep takes it
        extra = {"gender": gender} if gender and _TAKES_GENDER else {}
        if fixed is not None:  # checked by hand (server/fixed/): no translator, never rewritten
            messages, raw = None, None
            text, emotion = fixed.get("mk", ""), fixed.get("emotion") or "neutral"
        else:
            messages = prep.translation_messages(line, before, after, **extra)
            raw = self.raw_translation(messages, compute)
            text, emotion = self._parse(raw)
        if not text.strip():
            return {"text": "", "emotion": emotion, "seconds": 0.0, "wav": None}
        ref = prep.reference_clip(voice, emotion)
        take = self.voiced(text, voice, emotion, ref, compute, best, quick)
        if take is None:
            return {"text": text, "emotion": emotion, "seconds": 0.0, "wav": None}
        fit = decide_fit(take["seconds"], slot, self.engine.max_stretch)
        if fit.action == FitAction.shorten and fixed is None:
            # too long even spoken faster: ask the translator once for a shorter line
            words = max(1, int(len(text.split()) * slot / take["seconds"] * 0.9))
            shorter = messages + [
                {"role": "assistant", "content": raw},
                {"role": "user", "content": f"That is too long to say in {slot:.1f} seconds. Give a shorter "
                                            f"version of the same line, at most {words} words, in the same form."}]
            text2, _ = self._parse(self.raw_translation(shorter, compute))
            take2 = self.voiced(text2, voice, emotion, ref, compute, best, quick) if text2.strip() else None
            if take2 is not None and take2["seconds"] < take["seconds"]:
                text, take = text2, take2
                fit = decide_fit(take["seconds"], slot, self.engine.max_stretch)
        if lip:
            # demo cartoons: the line lasts about as long as the English one on screen (lip sync),
            # spoken a bit slower or faster within natural limits; a pitched-up voice is voiced
            # slower first, so after the pitch shift (which shortens it) it lands at that speed
            f = 2 ** (pitch / 12)
            want = min(max(take["seconds"] / f / lip, LIP_SLOWEST), 1.0 + self.engine.max_stretch)
            speed = round(want / f, 2)
            if abs(speed - 1.0) > 0.03:
                try:
                    paced = self.take(take["spoken"], voice, emotion, ref, speed, compute, seed=take.get("seed", 0))
                    take = {**paced, "cer": take.get("cer")}
                except NotCached:
                    raise
                except Exception:  # noqa: BLE001 - keep the normal-speed take
                    log.exception("voicing %r at speed %.2f failed", take["spoken"], speed)
        elif fit.action != FitAction.ok:
            speed = fit.tempo if fit.action == FitAction.stretch else 1.0 + self.engine.max_stretch
            try:
                fast = self.take(take["spoken"], voice, emotion, ref, speed, compute, seed=take.get("seed", 0))
                take = {**fast, "cer": take.get("cer")}
            except NotCached:
                raise
            except Exception:  # noqa: BLE001 - keep the normal-speed take
                log.exception("voicing %r faster failed", take["spoken"])
        wav = _pitched(take["wav"], pitch) if pitch else take["wav"]
        seconds = take["seconds"] / 2 ** (pitch / 12) if wav != take["wav"] else take["seconds"]
        return {"text": text, "emotion": emotion, "seconds": round(seconds, 3), "wav": wav,
                "cer": take.get("cer")}

    def _parse(self, raw: str) -> tuple[str, str]:
        try:
            text, emotion = prep.parse_translation(raw)
        except Exception:  # noqa: BLE001 - a prep bug must not stop the dub
            log.exception("parse_translation failed on %r", raw)
            text, emotion = raw.strip().splitlines()[0] if raw.strip() else "", "neutral"
        return text, emotion if emotion in EMOTIONS else "neutral"


def _pitched(wav: str, semitones: float) -> str:
    """A copy of the take a few semitones higher (a child's voice from Mila's, for the hand-cast demo
    cartoons), made like a faster-played recording: pitch and voice colour go up together and the
    line gets a little shorter. No phase vocoder: that smeared speech and sounded under water.
    Kept next to the take; the take itself is unchanged."""
    out = Path(wav).with_name(f"{Path(wav).stem}.r{semitones:+g}.wav")
    if out.is_file():
        return str(out)
    try:
        import librosa
        import soundfile as sf
        y, sr = sf.read(wav, dtype="float32")
        factor = 2 ** (semitones / 12)
        sf.write(out, librosa.resample(y, orig_sr=sr, target_sr=int(round(sr / factor))), sr)
        return str(out)
    except Exception:  # noqa: BLE001 - the plain take is better than no line
        log.exception("pitch shift of %s failed", wav)
        return wav


@dataclass
class Session:
    id: str
    voice: str
    cues: list[dict]
    created: float = field(default_factory=time.time)
    results: dict[str, dict] = field(default_factory=dict)
    errors: dict[str, str] = field(default_factory=dict)
    running: set[str] = field(default_factory=set)
    waiting: dict[str, float] = field(default_factory=dict)  # cue id -> since when
    focus: float | None = None
    best: bool = False  # demo cartoon: voiced with more care (BEST_*)
    whole: bool = False  # dub every line, with or without a viewer (scripts/pregenerate.py)
    quick: int = 0      # how many more lines to voice without the check (QUICK_LINES)
    seen: float = field(default_factory=time.time)  # last request for this session

    def __post_init__(self) -> None:
        self.index = {c["id"]: i for i, c in enumerate(self.cues)}

    def context(self, i: int) -> tuple[list[str], list[str], float]:
        cue = self.cues[i]
        before = [c["text"] for c in self.cues[max(0, i - CONTEXT):i]]
        after = [c["text"] for c in self.cues[i + 1:i + 1 + CONTEXT]]
        slot = cue["end"] - cue["start"]
        if i + 1 < len(self.cues):
            slot = max(slot, min(self.cues[i + 1]["start"] - 0.05, cue["end"] + SLOT_EXTRA) - cue["start"])
        else:
            slot += SLOT_EXTRA
        return before, after, slot

    def pending(self, cue_id: str) -> bool:
        return cue_id not in self.results and cue_id not in self.errors and cue_id not in self.running

    def window(self) -> list[int]:
        """The lines to have ready now: from the playhead (the first line until we know it) to AHEAD
        seconds later."""
        at = self.focus if self.focus is not None else min((c["start"] for c in self.cues), default=0.0)
        return [i for i, c in enumerate(self.cues) if c["end"] >= at - 0.5 and c["start"] <= at + AHEAD]

    @property
    def ahead(self) -> bool:
        """Every line in the window is ready, so the viewer has nothing to wait for."""
        return all(self.cues[i]["id"] in self.results or self.cues[i]["id"] in self.errors for i in self.window())

    @property
    def done(self) -> int:
        return len(self.results) + len(self.errors)


class Queue:
    """Sessions and the one GPU worker."""

    def __init__(self, dubber: Dubber, ready: threading.Event) -> None:
        self.dubber = dubber
        self.ready = ready
        self.sessions: dict[str, Session] = {}
        self.cond = threading.Condition()
        threading.Thread(target=self._work, name="gpu-worker", daemon=True).start()

    def add(self, voice: str, cues: list[dict], best: bool = False, whole: bool = False,
            at: float | None = None) -> Session:
        s = Session(id="s_" + secrets.token_hex(4), voice=voice, cues=cues, best=best, whole=whole, focus=at,
                    quick=0 if best or whole else QUICK_LINES)
        for i, cue in enumerate(cues):  # whatever is on disk already is ready right away
            before, after, slot = s.context(i)
            try:
                s.results[cue["id"]] = self.dubber.dub(cue["text"], before, after, slot, cue.get("voice") or voice,
                                                       compute=False, gender=cue.get("gender"), best=best,
                                                       fixed=cue.get("fixed"), pitch=cue.get("pitch", 0.0),
                                                       lip=(cue["end"] - cue["start"]) if best else None)
            except NotCached:
                pass
            except Exception:  # noqa: BLE001 - a bad cache entry: dub it again
                log.exception("cache lookup failed for %s", cue["id"])
        with self.cond:
            self.sessions[s.id] = s
            self.cond.notify_all()
        log.info("session %s: %d cues, %d cached", s.id, len(cues), len(s.results))
        return s

    def touch(self, s: Session, cue_id: str | None = None, at: float | None = None) -> None:
        """Any request for a session (a line, its progress) keeps it at the front of the queue."""
        with self.cond:
            s.seen = time.time()
            if at is not None:
                s.focus = at
            if cue_id is not None and s.pending(cue_id):
                s.waiting.setdefault(cue_id, time.time())
            self.cond.notify_all()

    def release(self, s: Session, cue_id: str) -> None:
        with self.cond:
            s.waiting.pop(cue_id, None)

    def _next(self) -> tuple[Session, int] | None:
        # 1. a line someone is waiting for (longest wait first)
        best = None
        for s in self.sessions.values():
            for cid, since in s.waiting.items():
                if s.pending(cid) and (best is None or since < best[0]):
                    best = (since, s, s.index[cid])
        if best:
            return best[1], best[2]
        # 2. sessions being watched (asked about in the last IDLE seconds), most recently used first,
        #    and only the next few minutes of each. A page reload or a closed tab leaves an old
        #    session behind; it soon stops using the GPU.
        now = time.time()
        recent = sorted(self.sessions.values(), key=lambda s: -s.seen)
        for s in recent:
            if now - s.seen < IDLE:
                for i in s.window():
                    if s.pending(s.cues[i]["id"]):
                        return s, i
        # 3. whole episodes dubbed ahead of time, when no viewer needs the GPU
        for s in recent:
            if s.whole:
                for i, c in enumerate(s.cues):
                    if s.pending(c["id"]):
                        return s, i
        return None

    def _work(self) -> None:
        self.ready.wait()
        while True:
            with self.cond:
                job = self._next()
                while job is None:
                    self.cond.wait()
                    job = self._next()
                s, i = job
                cue = s.cues[i]
                s.running.add(cue["id"])
                quick = s.quick > 0
                s.quick -= quick
            before, after, slot = s.context(i)
            try:
                result = self.dubber.dub(cue["text"], before, after, slot, cue.get("voice") or s.voice,
                                         gender=cue.get("gender"), best=s.best, fixed=cue.get("fixed"),
                                         pitch=cue.get("pitch", 0.0),
                                         lip=(cue["end"] - cue["start"]) if s.best else None, quick=quick)
                error = None
            except Exception as e:  # noqa: BLE001 - one bad line must not stop the episode
                log.exception("dubbing %s/%s failed", s.id, cue["id"])
                result, error = None, f"{type(e).__name__}: {e}"
            with self.cond:
                s.running.discard(cue["id"])
                if error is None:
                    s.results[cue["id"]] = result
                else:
                    s.errors[cue["id"]] = error
                s.waiting.pop(cue["id"], None)
                self.cond.notify_all()
