"""Real models on the GPU box (dubbing-studio's Gemma translator and OmniVoice). Coming next."""

from __future__ import annotations

import threading
from pathlib import Path


class RealEngine:
    name = "real"
    max_stretch = 0.25

    def __init__(self, store: Path) -> None:
        self.store = store
        self.lock = threading.Lock()

    def load(self) -> None:
        raise NotImplementedError("real mode is not written yet; run with DUB_FAKE=1")
