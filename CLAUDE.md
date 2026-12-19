# AJgleame: shared context

We're building AJgleame at a hackathon tonight: Macedonian dubbing for cartoons on Netflix. A Chrome extension reads the subtitle file Netflix already downloads for the episode, sends the lines to our server, and plays a Macedonian voice for each line in sync, with Netflix's own sound turned down. YouTube works the same way. A website offers the extension download and a YouTube demo page that judges can try with nothing installed.

The models run on an AWS GPU box (g6e.xlarge, 48 GB GPU): Vezilka's Macedonian Gemma (`vezilka-ai/mk-gemma-4-e4b-it`) translates, and OmniVoice (`h-gajdov/omnivoice-mk-all-full-lr1e-5`) speaks. One FastAPI server on the box serves the API and the website, and a Cloudflare quick tunnel gives it a public `https://….trycloudflare.com` link.

## Folders and owners

Edit only your own folder.

| Folder | Owner | What |
| --- | --- | --- |
| `server/`, `infra/`, `scripts/` | Diana | FastAPI app, models, background dubbing, cache, deploy, tunnel |
| `server/prep/` | Teammate 3 | Cleaning, translation prompt, emotion, speakable text. Diana commits stubs in the first hour; after that it is Teammate 3's. |
| `voices/` | Teammate 3 | Reference clips, one per emotion per voice |
| `site/` | Teammate 3 | Landing page with the extension download, YouTube demo page, `site/videos/` subtitle files |
| `extension/` | Teammate 2 | Chrome extension in TypeScript: Netflix first, then YouTube. How it is split: `extension/README.md` |

Commit small and push to `main` often. Pull before you push.

## API

Every request carries the demo key, as `?key=<demo key>` or the header `X-AJ-Key`.

```
POST /sessions {"source": "netflix" or "youtube", "title_id": "<Netflix or YouTube video id>",
                "lang": "mk", "voice": "<voice id>",
                "cues": [{"id": "c1", "start": 12.4, "end": 14.9, "text": "Where are you going?"}]}
  -> {"session": "s_8f2a", "cached": 0}
     The server then dubs the next 5 minutes (AJ_AHEAD) from the playhead, moving on as the viewer does,
     and stops when they leave. `"at": <playhead seconds>` starts there instead of at the beginning.
     Add "whole": true to dub every line (scripts/pregenerate.py).
     Lines already dubbed for the same voice come from the cache, so a second viewing is instant.
GET /sessions/{session}/cues/{cue_id}?at=<playhead seconds>
  -> {"text": "<Macedonian line>", "emotion": "neutral", "seconds": 1.8, "wav": "<base64 WAV>"}
     Waits until the audio is ready. `at` moves the cues near the playhead to the front of the queue.
GET /sessions/{session}/progress -> {"done": 120, "total": 340, "failed": 0, "ahead": true}
     `ahead`: every line of those next minutes is ready.
GET /health -> {"models": "loading" or "ready", "fake": true or false}
GET /voices -> [{"id": "<voice id>", "name": "..."}]
GET /extension.zip -> the extension, packed by Diana's deploy script
GET / -> the website (site/ served as static files)
```

Fake mode (`DUB_FAKE=1`) returns babble of the right length and runs on any laptop: `pip install fastapi uvicorn`, then `uvicorn server.app:app --port 8000` from the repo root.

## server/prep interface

Teammate 3 implements `server/prep/__init__.py`; Diana's server calls it.

```python
clean_cues(cues: list[dict]) -> list[dict]
translation_messages(line: str, before: list[str], after: list[str]) -> list[dict]   # chat messages for the translator
parse_translation(raw: str) -> tuple[str, str]   # (Macedonian text, emotion)
speakable(text: str) -> str
reference_clip(voice: str, emotion: str) -> str | None   # path to a WAV in voices/
```

Emotions: neutral, happy, angry, sad, scared, whisper.

## Installing the extension tonight

There is no Chrome Web Store listing yet (review takes days). Download `extension.zip` from the website, unzip it, open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and pick the folder. Nothing to type: Diana's deploy script starts the tunnel first, then builds the extension and writes `config.json` (`{"server": "<tunnel link>", "key": "<demo key>"}`) into the zip. The popup shows both and can override them. `config.json` is never committed.
