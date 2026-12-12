"""Who speaks when in a demo cartoon, from its own audio, for a voice per character.

Runs on the GPU box, in its own environment (/opt/diar: pyannote.audio 3.3 + yt-dlp, using the
box's PyTorch), with the Hugging Face token from `box.sh hf-login` (pyannote's models are gated):

    /opt/diar/bin/python /opt/aj/scripts/diarize.py cKHfDe6ktxs NZLNuFbh8FY Gq6n2AjhUvU

For each YouTube id: takes /opt/aj/audio/<id>.* (any audio format, copied there by hand: YouTube
refuses downloads from AWS addresses) or else tries to download it (yt-dlp), finds the speakers (pyannote
speaker-diarization-3.1), guesses each speaker's gender from the median pitch of their voice,
and writes /opt/aj/speakers/youtube-<id>.json = [{"start", "end", "speaker", "gender"}, ...].
The server reads that file for every new session of the video (server/cast.py): no restart.
Only timings, speaker numbers and a pitch are kept; the audio stays in /opt/aj/audio.

Runs on the CPU by default: the GPU is nearly full with the server's models.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
from pathlib import Path

import numpy as np

AUDIO = Path("/opt/aj/audio")
OUT = Path("/opt/aj/speakers")
MALE_BELOW = 165.0   # Hz: a speaker whose median pitch is lower counts as male


def _hf_compat() -> None:
    """pyannote 3.x passes `use_auth_token`, which newer huggingface_hub removed: drop it
    (same patch as dubbing-studio's dubbing/stages/real.py)."""
    import importlib
    for name in ("pyannote.audio.core.pipeline", "pyannote.audio.core.model"):
        try:
            mod = importlib.import_module(name)
        except ImportError:
            continue
        orig = getattr(mod, "hf_hub_download", None)
        if orig is None or getattr(orig, "_aj", False):
            continue

        def patched(*a, _orig=orig, **k):
            k.pop("use_auth_token", None)
            return _orig(*a, **k)
        patched._aj = True
        mod.hf_hub_download = patched


def audio(video: str) -> Path:
    """16 kHz mono WAV of the video's sound, downloaded once."""
    wav = AUDIO / f"{video}.wav"
    if wav.is_file():
        return wav
    AUDIO.mkdir(parents=True, exist_ok=True)
    # a file copied here by hand (any format: <id>.m4a, <id>.webm, ...): YouTube refuses
    # downloads from AWS addresses, so the audio usually comes from someone's own computer
    given = next((p for p in AUDIO.glob(f"{video}.*") if p.suffix != ".wav"), None)
    if given:
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(given), "-ac", "1", "-ar", "16000", str(wav)],
                       check=True)
        return wav
    import yt_dlp
    opts = {"format": "bestaudio/best", "outtmpl": str(AUDIO / f"{video}.%(ext)s"), "quiet": True,
            "noprogress": True}
    with yt_dlp.YoutubeDL(opts) as y:
        info = y.extract_info(f"https://www.youtube.com/watch?v={video}", download=True)
        src = Path(y.prepare_filename(info))
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(src), "-ac", "1", "-ar", "16000", str(wav)],
                   check=True)
    src.unlink(missing_ok=True)
    return wav


def pitch(samples: np.ndarray, sr: int) -> float | None:
    import librosa
    f0, voiced, _ = librosa.pyin(samples, fmin=60, fmax=600, sr=sr, frame_length=1024)
    f0 = f0[voiced & ~np.isnan(f0)]
    return float(np.median(f0)) if len(f0) > 20 else None


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("videos", nargs="+", help="YouTube ids")
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--speakers", type=int, help="number of speakers, when known")
    args = ap.parse_args()

    import soundfile as sf
    import torch
    from pyannote.audio import Pipeline
    _hf_compat()
    # PyTorch >= 2.6 loads checkpoints weights-only; allow just the few types pyannote's
    # checkpoints carry (no blanket weights_only=False)
    from pyannote.audio.core.task import Problem, Resolution, Specifications
    torch.serialization.add_safe_globals([torch.torch_version.TorchVersion, Specifications, Problem, Resolution])
    token = (Path(os.environ.get("HF_HOME", "/opt/dub/hf")) / "token").read_text().strip()
    pipe = Pipeline.from_pretrained("pyannote/speaker-diarization-3.1", use_auth_token=token)
    pipe.to(torch.device(args.device))
    OUT.mkdir(parents=True, exist_ok=True)

    for video in args.videos:
        wav = audio(video)
        samples, sr = sf.read(wav, dtype="float32")
        if samples.ndim > 1:
            samples = samples.mean(axis=1)
        kw = {"num_speakers": args.speakers} if args.speakers else {}
        ann = pipe({"waveform": torch.from_numpy(samples)[None], "sample_rate": sr}, **kw)
        turns = [{"start": round(float(s.start), 2), "end": round(float(s.end), 2), "speaker": str(spk)}
                 for s, _, spk in ann.itertracks(yield_label=True)]
        # gender from the median pitch of up to 40 s of each speaker's longest turns
        genders = {}
        for spk in sorted({t["speaker"] for t in turns}):
            mine = sorted((t for t in turns if t["speaker"] == spk), key=lambda t: t["start"] - t["end"])
            parts, total = [], 0.0
            for t in mine:
                if total > 40:
                    break
                parts.append(samples[int(t["start"] * sr):int(t["end"] * sr)])
                total += t["end"] - t["start"]
            f0 = pitch(np.concatenate(parts), sr) if parts else None
            genders[spk] = None if f0 is None else ("m" if f0 < MALE_BELOW else "f")
            talk = sum(t["end"] - t["start"] for t in mine)
            print(f"  {video} {spk}: {len(mine)} turns, {talk:.0f} s, pitch {f0 and round(f0)} Hz -> {genders[spk]}")
        for t in turns:
            t["gender"] = genders[t["speaker"]]
        out = OUT / f"youtube-{video}.json"
        out.write_text(json.dumps(turns, indent=1), encoding="utf-8")
        print(f"{video}: {len(turns)} turns, {len(genders)} speakers -> {out}")


if __name__ == "__main__":
    main()
