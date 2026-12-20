# AJgleame

"Ај гледаме" — let's watch. A browser extension that dubs shows and cartoons on streaming sites almost in real time, in your language.

It reads the subtitle track the site already serves (no DRM is touched), translates it, and speaks it with an expressive open-source voice over the original audio, which it turns down.

## Pipeline

1. Capture: read the subtitle cues (WebVTT/TTML) from the page
2. Translate: Vezilka's Macedonian Gemma (`vezilka-ai/mk-gemma-4-e4b-it`)
3. Emotion: tag each line's tone from the text and its neighbours
4. Voice: OmniVoice with the Macedonian LoRA adapter, trained on the Vezilka speech dataset
5. Mix: Web Audio API lowers the original and plays the dub in sync with the video

## Credits

Voices trained on the [Vezilka](https://huggingface.co/vezilka-ai) speech dataset (CC-BY-4.0).
OmniVoice weights are CC-BY-NC: fine for this prototype, not for commercial use.

## License

Copyright © 2026 Diana Kostadinova, Arzu Ismaili, and Jana Stojkovska. **All Rights Reserved.**
This repository is publicly visible for showcase and hackathon evaluation only — no permission is granted to use, run, modify, or redistribute this software. See [LICENSE](LICENSE) for full terms.
