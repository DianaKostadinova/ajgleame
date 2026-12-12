# AJ Gledame: shared context

We're building AJ Gledame at a hackathon tonight: near-real-time Macedonian dubbing of cartoons. A web page (later also a Chrome extension) plays a YouTube video, sends its English subtitles to our server, and plays Macedonian speech for each line in sync, with the original sound turned down.

The models run on an AWS GPU box (g6e.xlarge, 48 GB GPU): Vezilka's Macedonian Gemma (`vezilka-ai/mk-gemma-4-e4b-it`) translates, and OmniVoice (`h-gajdov/omnivoice-mk-all-full-lr1e-5`) speaks. Judges open a public Cloudflare quick tunnel link to the box.

## Folders and owners

Edit only your own folder.

| Folder | Owner | What |
| --- | --- | --- |
| `server/` | Diana | FastAPI app, models, deploy, tunnel |
| `server/prep/` | Teammate 3 | Cleaning, translation prompt, emotion, speakable text. Diana commits stubs in the first hour; after that it is Teammate 3's. |
| `voices/` | Teammate 3 | Reference clips |
| `demo/` | Teammate 2 | The judges' page |
| `demo/videos/` | Teammate 3 | Subtitle files and `videos.json` |
| `extension/` | Teammate 2 | Stretch goal |

Commit small and push to `main` often. Pull before you push.

## API

Every request carries `?key=<demo key>`.

```
POST /sessions {"lang": "mk", "voice": "<voice id>", "cues": [{"id": "c1", "start": 12.4, "end": 14.9, "text": "Where are you going?"}]}
  -> {"session": "s_8f2a"}
GET /sessions/{session}/cues/{cue_id}
  -> {"text": "<Macedonian line>", "emotion": "neutral", "seconds": 1.8, "wav": "<base64 WAV>"}   (waits until the audio is ready)
GET /health -> {"models": "loading" or "ready", "fake": true or false}
GET /voices -> [{"id": "<voice id>", "name": "..."}]
GET / -> the demo page (demo/ served as static files)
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
