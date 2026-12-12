"""Real models on the GPU box, reused from dubbing-studio (PYTHONPATH=/opt/dub/code):

    translator  the model of dubbing.stages.real.GemmaTranslator: vezilka-ai/mk-gemma-4-e4b-it
                (+ the LoRA in DUB_MT_ADAPTER when set)
    voice       dubbing.stages.real.OmniVoiceSynthesizer: DUB_TTS_MODEL, default
                h-gajdov/omnivoice-mk-all-full-lr1e-5, cloning the reference clip
                (a <clip>.txt next to the clip with what is said in it helps the cloning)

Both load once at startup and stay in GPU memory (about 18 + 5 GB of the box's 48 GB).
"""

from __future__ import annotations

import threading
from pathlib import Path


class RealEngine:
    name = "real"
    max_stretch = 0.25   # speak up to 25% faster to fit a line in its slot

    def __init__(self, store: Path) -> None:
        from dubbing.stages import real  # imports torch: only on the box
        from dubbing.storage import LocalStorage

        self.real = real
        self.store = LocalStorage(store)
        self.lock = threading.Lock()
        # part of every cache key, so a different model never serves another model's lines
        self.model_id = f"{real.TRANSLATOR}+{real.MT_ADAPTER or ''}"
        self.tts_id = real.TTS_MODEL

    def load(self) -> None:
        import torch

        if not torch.cuda.is_available():
            raise RuntimeError("no GPU here: run with DUB_FAKE=1")
        real = self.real
        self.gpu = real.Gpu()
        translator = real.GemmaTranslator(self.gpu)
        self.voice = real.OmniVoiceSynthesizer(self.store, self.gpu)
        # need_gb=0: Gpu never unloads anything to make room, so both models stay resident
        self.tok, self.model = self.gpu.get("translator", translator._load, 0)
        self.gpu.get("tts:", lambda: self.voice._load(None), 0)
        self._torch = torch

    def translate_raw(self, messages: list[dict]) -> str:
        torch = self._torch
        prompt = self.tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        enc = self.tok(prompt, return_tensors="pt").to("cuda")
        with torch.inference_mode():
            out = self.model.generate(**enc, max_new_tokens=160, do_sample=False)
        return self.tok.decode(out[0][enc["input_ids"].shape[1]:], skip_special_tokens=True).strip()

    def synthesize(self, text: str, ref: str | None, speed: float) -> tuple[Path, float]:
        ref_uri = "file://" + Path(ref).resolve().as_posix() if ref else None
        audio = self.voice.synthesize(text, ref_uri, seed=0, speed=speed)
        return self.store.path(audio.uri), audio.duration
