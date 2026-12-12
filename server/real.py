"""Real models on the GPU box, reused from dubbing-studio (PYTHONPATH=/opt/dub/code):

    translator  the model of dubbing.stages.real.GemmaTranslator: vezilka-ai/mk-gemma-4-e4b-it
                (+ the LoRA in DUB_MT_ADAPTER when set)
    voice       dubbing.stages.real.OmniVoiceSynthesizer: DUB_TTS_MODEL, default
                h-gajdov/omnivoice-mk-all-full-lr1e-5, cloning the reference clip
                (a <clip>.txt next to the clip with what is said in it helps the cloning)
    check       dubbing.stages.real.VezilkaChecker: Whisper large-v3-turbo + Vezilka's Macedonian
                LoRA re-transcribes each take; garbled takes are voiced again (AJ_CHECK=0: off)

All load once at startup and stay in GPU memory (about 15 + 4 + 2 GB).
"""

from __future__ import annotations

import logging
import os
import threading
from pathlib import Path

log = logging.getLogger("aj")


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
        # The take check: Whisper + Vezilka's Macedonian adapter (~2 GB). Optional: without it
        # (AJ_CHECK=0, or it does not load) every take is used as voiced.
        self.checker = None
        free_gb = torch.cuda.mem_get_info()[0] / 1e9
        if os.environ.get("AJ_CHECK", "1") != "0" and free_gb < 3.2:
            # Gpu.get unloads every other model when short of memory: never let it
            log.warning("take check off: only %.1f GB of GPU memory left", free_gb)
        elif os.environ.get("AJ_CHECK", "1") != "0":
            try:
                checker = real.VezilkaChecker(self.store, self.gpu)
                real._whisper(self.gpu, "checker", real.WHISPER_MK_LORA)
                self.checker = checker
            except Exception:  # noqa: BLE001
                log.exception("take check unavailable; voicing without it")

    def translate_raw(self, messages: list[dict]) -> str:
        torch = self._torch
        prompt = self.tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        enc = self.tok(prompt, return_tensors="pt").to("cuda")
        with torch.inference_mode():
            out = self.model.generate(**enc, max_new_tokens=160, do_sample=False)
        return self.tok.decode(out[0][enc["input_ids"].shape[1]:], skip_special_tokens=True).strip()

    def synthesize(self, text: str, ref: str | None, speed: float, seed: int = 0) -> tuple[Path, float]:
        ref_uri = "file://" + Path(ref).resolve().as_posix() if ref else None
        audio = self.voice.synthesize(text, ref_uri, seed=seed, speed=speed)
        return self.store.path(audio.uri), audio.duration

    def check(self, wav: Path, text: str) -> float | None:
        """Character error rate of the take, as the Macedonian Whisper hears it (0 = word for
        word); None when the check is off."""
        if self.checker is None:
            return None
        return self.checker.check("file://" + Path(wav).resolve().as_posix(), text, None).cer
