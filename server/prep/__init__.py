"""Text preparation for the dubbing server: cleaning, translation prompt, emotion, speakable text.

Owner: Teammate 3. The server calls exactly these five functions and nothing else in this package:

    clean_cues(cues) -> cues
    translation_messages(line, before, after) -> chat messages for the translator
    parse_translation(raw) -> (Macedonian text, emotion)
    speakable(text) -> text for the voice model
    reference_clip(voice, emotion) -> path to a WAV in voices/, or None

Rules the server relies on:
  * every function is pure Python 3.10, standard library only, and fast (no models here)
  * parse_translation returns an emotion from EMOTIONS; anything else is read as "neutral"
  * reference_clip returns a path to an existing WAV, or None (the voice model then uses its
    default voice)
  * clean_cues keeps the id of the first cue when it merges two; the server answers the ids it
    dropped or merged away with silence
"""

from __future__ import annotations

import re
from pathlib import Path

EMOTIONS = ("neutral", "happy", "angry", "sad", "scared", "whisper")
VOICES_DIR = Path(__file__).resolve().parents[2] / "voices"

# ---------------------------------------------------------------------------------------------
# clean_cues

MERGE_GAP = 0.3          # seconds: two cues closer than this may be one sentence
MERGE_MAX_CHARS = 160    # never build a line longer than this by merging
MERGE_MAX_SECONDS = 8.0  # ... or longer than this

_TAGS = re.compile(r"<[^>]+>|\{\\[^}]*\}")                       # <i>, <c.yellow>, {\an8}
_SOUND = re.compile(r"\[[^\]]*\]|\([^)]*\)")                      # [music], (laughs), anywhere
_NOTES = "♪♫♬♩#"
_SONG = re.compile(rf"^[{_NOTES}].*$|^.*[{_NOTES}]$")             # sung lines: ♪ la la ♪
_SPEAKER_DASH = re.compile(r"^\s*[-–—]+\s*")                     # "- Where?" dialogue dashes
_SPEAKER_NAME = re.compile(r"^[A-Z][A-Z0-9 .'&-]{0,24}:\s+")      # "SPONGEBOB: Hi" (all caps only)
_CAPS_SOUND = re.compile(r"^(?:[A-Z][A-Z']{3,}|[A-Z][A-Z']*(?: [A-Z][A-Z']*)+)$")  # BBC style: THEY SCREAM, CRUNCH ("HELP!", "OK" stay)
_END = re.compile(r"""[.!?…]["'”’»)]*$""")
_ELLIPSIS_END = re.compile(r"(\.\.\.|…)\s*$")
_ELLIPSIS_START = re.compile(r"^\s*(\.\.\.|…)\s*")


def _clean_line(line: str) -> str:
    line = _TAGS.sub("", line)
    line = line.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
    line = line.strip()
    if _SONG.match(line):
        return ""
    line = _SPEAKER_DASH.sub("", line)
    line = _SOUND.sub(" ", line)
    line = _SPEAKER_DASH.sub("", line.strip())   # "(laughs) - Hi" leaves a dash behind
    line = _SPEAKER_NAME.sub("", line)
    line = " ".join(line.split())
    if _CAPS_SOUND.match(line):
        return ""
    return "" if not re.search(r"\w", line) else line


def _continues(prev: dict, nxt: dict) -> bool:
    """Does `nxt` finish the sentence `prev` started?"""
    if nxt["start"] - prev["end"] >= MERGE_GAP:
        return False
    if len(prev["text"]) + 1 + len(nxt["text"]) > MERGE_MAX_CHARS:
        return False
    if nxt["end"] - prev["start"] > MERGE_MAX_SECONDS:
        return False
    a, b = prev["text"], nxt["text"]
    if _ELLIPSIS_END.search(a):
        # "I was going to..." + "...the park" or "the park": a trailing ellipsis alone is a pause
        return bool(_ELLIPSIS_START.match(b) or b[:1].islower())
    return not _END.search(a)


def clean_cues(cues: list[dict]) -> list[dict]:
    """Strip markup, sound descriptions ([music], (laughs), THEY GASP), sung lines (♪ ... ♪), speaker dashes
    and ALL-CAPS speaker names; drop empty cues; sort by start; merge a sentence split across two
    cues (less than MERGE_GAP apart). Every other field of a cue is kept; a merged cue keeps the
    first cue's fields and takes the last cue's end."""
    out: list[dict] = []
    for cue in sorted(cues, key=lambda c: float(c["start"])):
        lines = [_clean_line(ln) for ln in str(cue.get("text") or "").splitlines()]
        text = " ".join(ln for ln in lines if ln)
        if not text:
            continue
        cue = {**cue, "text": text, "start": float(cue["start"]), "end": float(cue["end"])}
        if out and _continues(out[-1], cue):
            prev = out[-1]
            a = _ELLIPSIS_END.sub("", prev["text"]).rstrip()
            b = _ELLIPSIS_START.sub("", cue["text"])
            prev["text"] = f"{a} {b}"
            prev["end"] = max(prev["end"], cue["end"])
        else:
            out.append(cue)
    return out


# ---------------------------------------------------------------------------------------------
# translation_messages

_EMOTION_HINTS = {
    "neutral": "ordinary talk, questions, statements. Most lines are neutral",
    "happy": "clearly cheerful: cheering, laughing, excited good news",
    "angry": "shouting at someone, annoyed, cross",
    "sad": "upset, crying, disappointed",
    "scared": "afraid, panicking, a scream, a warning shout like \"Look out!\"",
    "whisper": "a secret or a very quiet line",
}

# Few-shot examples, sent as earlier turns of the chat (inline examples got copied into answers
# for short lines). Chosen so none is likely to match a real line word for word.
_EXAMPLES = (
    ("Where are you going?", "neutral | Каде одиш?"),
    ("That's not a rock, it's a turtle.", "neutral | Тоа не е камен, тоа е желка."),
    ("Yay, we did it!", "happy | Јупи, успеавме!"),
    ("Get back here right now!", "angry | Веднаш врати се тука!"),
    ("Aaaah!", "scared | Аааа!"),
    ("Huh?", "neutral | А?"),
    ("Well, I guess we'll just have to go home then.", "neutral | Тогаш ќе одиме дома."),
    ("Watch your step!", "scared | Внимавај каде газиш!"),
    ("I lost my balloon...", "sad | Го изгубив балонот..."),
    ("Shh, don't wake the dragon.", "whisper | Шшш, не го будите змејот."),
)

_RULES = """You write the Macedonian dub of a children's cartoon. For each line of English dialogue, \
answer with the line in natural, spoken Macedonian, the way a voice actor would say it to kids: \
simple everyday words, Cyrillic script.

Rules:
- Translate only the line under "Line to translate", never the context lines, and take no \
names or facts from them. Keep its meaning exactly, every "not" included, and add nothing that \
is not in it.
- Sounds stay sounds: screams, gasps and noises (Aaargh!, Eeek!, Huh?, Whoa!) become the \
Macedonian sound (Ааа!, Иии!, А?, Леле!), not words. A stretched sound has at most three letters.
- A warning or a command stays words: "Look out!" is "Внимавај!", not a sound.
- It must fit the same time on screen: as short as the English or shorter. Drop filler \
(well, I guess, just, kind of) before you drop meaning.
- Names stay as they sound, written in Cyrillic.

Tone, exactly one of:
{tones}
Pick a tone other than neutral only when the line clearly shows it.

Answer with exactly one line and nothing else, in the form:
<tone> | <Macedonian translation>"""


def _ask(line: str, context: str = "") -> str:
    words = len(line.split())
    return f"{context}Line to translate:\n{line}\n\n(about {words} word{'s' if words != 1 else ''})"


def translation_messages(line: str, before: list[str], after: list[str]) -> list[dict]:
    """Chat messages for the translator: the rules, the examples as earlier question-and-answer
    turns, then the line with its neighbours as context. Gemma folds no system turn, so the rules
    open the first user turn. The answer is one line: `<emotion> | <Macedonian translation>`.
    Keep "Line to translate:\\n<line>\\n\\n" in the last message: fake mode reads the line from it."""
    tones = "\n".join(f"- {e}: {h}" for e, h in _EMOTION_HINTS.items())
    messages: list[dict] = []
    for i, (en, mk) in enumerate(_EXAMPLES):
        ask = _ask(en)
        if i == 0:
            ask = _RULES.format(tones=tones) + "\n\n" + ask
        messages += [{"role": "user", "content": ask}, {"role": "assistant", "content": mk}]
    context = ""
    if before:
        context += "Lines just before (context only, do not translate):\n" + "\n".join(before[-3:]) + "\n\n"
    if after:
        context += "Lines just after (context only, do not translate):\n" + "\n".join(after[:2]) + "\n\n"
    messages.append({"role": "user", "content": _ask(line, context)})
    return messages


# ---------------------------------------------------------------------------------------------
# parse_translation

_EMOTION_WORDS = {
    "neutral": "neutral calm normal неутрално неутрален смирено мирно",
    "happy": "happy excited joyful cheerful joy glad laughing среќно среќен весело весел возбудено радосно",
    "angry": "angry mad annoyed furious shouting лут луто налутено гневно",
    "sad": "sad upset crying disappointed тажно тажен плачејќи",
    "scared": "scared afraid fear fearful frightened nervous panicked terrified исплашено исплашен уплашено уплашен",
    "whisper": "whisper whispering whispered quiet шепот шепоти тивко",
}
_EMOTION_OF = {w: e for e, ws in _EMOTION_WORDS.items() for w in ws.split()}
_QUOTES = "\"'„“”«»‚‘’`"
_LABEL = re.compile(r"^(answer|translation|macedonian|превод|одговор|tone|emotion|тон|емоција)\s*:\s*", re.I)


def _emotion(word: str) -> str | None:
    w = word.strip().strip("[](){}*_<>" + _QUOTES).strip().lower()
    return _EMOTION_OF.get(w)


def _unquote(text: str) -> str:
    text = text.strip().strip("*").strip()
    while len(text) >= 2 and text[0] in _QUOTES and text[-1] in _QUOTES:
        text = text[1:-1].strip()
    if text[:1] in _QUOTES and not any(q in text[1:] for q in _QUOTES):
        text = text[1:]            # an opening quote that never closes
    if text[-1:] in _QUOTES and not any(q in text[:-1] for q in _QUOTES):
        text = text[:-1]           # a closing quote that never opened
    return text.strip()


_RUN = re.compile(r"(\w)\1{3,}", re.I)


def parse_translation(raw: str) -> tuple[str, str]:
    """(Macedonian text, emotion) from the translator's answer. Copes with quotes, code fences,
    labels ("Translation:"), extra lines, the emotion on either side of the bar, emotion names in
    Macedonian, and a missing emotion (neutral)."""
    lines = []
    for ln in (raw or "").replace("\r", "").split("\n"):
        ln = ln.strip()
        if not ln or ln.startswith("```"):
            continue
        ln = re.sub(r"^(answer|одговор)\s*:\s*", "", ln, flags=re.I)
        lines.append(ln)
    if not lines:
        return "", "neutral"

    # prefer the first line in the asked-for form, then any line with a bar, then the first line
    best = next((ln for ln in lines if "|" in ln and _emotion(ln.split("|", 1)[0])), None)
    best = best or next((ln for ln in lines if "|" in ln), None) or lines[0]

    emotion = "neutral"
    if "|" in best:
        left, right = (p.strip() for p in best.split("|", 1))
        if _emotion(left):
            emotion, text = _emotion(left), right
        elif _emotion(right):
            emotion, text = _emotion(right), left
        else:
            text = right or left
        text = text.split("|", 1)[0]
    else:
        text = best
        # "happy: Јупи!" or "[happy] Јупи!"
        m = re.match(r"^\[?\s*([^\W\d_]+)\s*\]?\s*[:\-–]\s+(.*)$", text) or re.match(r"^\[\s*([^\W\d_]+)\s*\]\s*(.*)$", text)
        if m and _emotion(m.group(1)):
            emotion, text = _emotion(m.group(1)), m.group(2)
        elif len(lines) > 1 and best == lines[0] and _emotion(best):
            # the tone alone on the first line, the translation on the next
            emotion, text = _emotion(lines[0]), lines[1]
    text = _LABEL.sub("", text.strip())
    return _RUN.sub(lambda m: m.group(0)[:3], _unquote(text)), emotion


# ---------------------------------------------------------------------------------------------
# speakable

_ONES = ["нула", "еден", "два", "три", "четири", "пет", "шест", "седум", "осум", "девет",
         "десет", "единаесет", "дванаесет", "тринаесет", "четиринаесет", "петнаесет",
         "шеснаесет", "седумнаесет", "осумнаесет", "деветнаесет"]
_TENS = ["", "", "дваесет", "триесет", "четириесет", "педесет", "шеесет", "седумдесет",
         "осумдесет", "деведесет"]
_HUNDREDS = ["", "сто", "двесте", "триста", "четиристотини", "петстотини", "шестстотини",
             "седумстотини", "осумстотини", "деветстотини"]
_ORDINALS = {1: "први", 2: "втори", 3: "трети", 4: "четврти", 5: "петти", 6: "шести",
             7: "седми", 8: "осми", 9: "деветти", 10: "десетти"}
_ABBREVIATIONS = {
    "г-дин": "господин", "г-ѓа": "госпоѓа", "г-ца": "госпоѓица", "д-р": "доктор",
    "итн.": "и така натаму", "пр.": "на пример", "OK": "океј", "Ok": "океј", "ok": "океј",
}


def _atoms(n: int, feminine: bool = False) -> list[str]:
    """Words of 0 < n < 1000, without the joining "и"."""
    out = []
    h, rest = divmod(n, 100)
    if h:
        out.append(_HUNDREDS[h])
    if rest >= 20:
        t, o = divmod(rest, 10)
        out.append(_TENS[t])
        if o:
            out.append(_ONES[o])
    elif rest:
        out.append(_ONES[rest])
    if feminine and out and out[-1] in ("еден", "два"):
        out[-1] = {"еден": "една", "два": "две"}[out[-1]]
    return out


def _join(atoms: list[str]) -> str:
    """Macedonian puts "и" before the last part: сто дваесет и пет, илјада и сто."""
    if len(atoms) < 2:
        return " ".join(atoms)
    return " ".join(atoms[:-1]) + " и " + atoms[-1]


def number_words(n: int) -> str:
    """0 <= n < 10^12 as Macedonian words, masculine: 1 -> еден, 2024 -> две илјади дваесет и четири."""
    if n == 0:
        return _ONES[0]
    if n < 0:
        return "минус " + number_words(-n)
    if n >= 10**12:
        return " ".join(_ONES[int(d)] for d in str(n))
    parts: list[str] = []   # each part is one "atom" for the final "и"
    billions, n = divmod(n, 10**9)
    millions, n = divmod(n, 10**6)
    thousands, n = divmod(n, 1000)
    for count, one, many, feminine in ((billions, "милијарда", "милијарди", True),
                                       (millions, "милион", "милиони", False),
                                       (thousands, "илјада", "илјади", True)):
        if not count:
            continue
        if count == 1:
            parts.append(one)
        else:
            atoms = _atoms(count, feminine)
            parts.append(_join(atoms) + " " + (one if atoms[-1] in ("еден", "една") else many))
    parts.extend(_atoms(n))
    return _join(parts)


def _number(match: re.Match) -> str:
    whole = match.group("int").replace(",", "").replace(".", "").replace(" ", "")
    words = number_words(int(whole))
    frac = match.group("frac")
    if frac:
        words += " цела и " + number_words(int(frac)) if len(frac) <= 3 else " запирка " + " ".join(_ONES[int(d)] for d in frac)
    return words


_NUM = re.compile(
    r"(?<![\w.,])(?P<int>\d{1,3}(?:[,.]\d{3})+(?![\d])|\d+)(?:[.,](?P<frac>\d+))?(?![\w])"
)
_TIME = re.compile(r"(?<![\w:])(\d{1,2}):(\d{2})(?![\w:])")
_ORDINAL = re.compile(r"(?<!\w)(\d{1,2})-(ви|ри|ти|ми|иот|от|ата|та|ото|то)(?!\w)")
_CURRENCY = [(re.compile(r"\$\s?(\d+(?:[.,]\d+)*)"), r"\1 долари"),
             (re.compile(r"€\s?(\d+(?:[.,]\d+)*)"), r"\1 евра"),
             (re.compile(r"(\d+(?:[.,]\d+)*)\s?€"), r"\1 евра"),
             (re.compile(r"(\d+(?:[.,]\d+)*)\s?\$"), r"\1 долари"),
             (re.compile(r"(\d+(?:[.,]\d+)*)\s?%"), r"\1 проценти")]


def _ordinal(match: re.Match) -> str:
    """1-ви -> први, 2-от -> вториот, 3-та -> третата, 5-то -> петтото."""
    n, suffix = int(match.group(1)), match.group(2)
    word = _ORDINALS.get(n)
    if not word:
        return number_words(n)
    if suffix in ("от", "иот"):
        return word + "от"
    if suffix in ("та", "ата"):
        return word[:-1] + "ата"
    if suffix in ("то", "ото"):
        return word[:-1] + "ото"
    return word


def _speakable_numbers(text: str) -> str:
    for abbr, full in _ABBREVIATIONS.items():
        text = re.sub(rf"(?<!\w){re.escape(abbr)}(?!\w)", full, text)
    for pattern, repl in _CURRENCY:
        text = pattern.sub(repl, text)
    text = _TIME.sub(lambda m: number_words(int(m.group(1))) + ("" if m.group(2) == "00" else " и " + number_words(int(m.group(2)))), text)
    text = _ORDINAL.sub(_ordinal, text)
    text = _NUM.sub(_number, text)
    return " ".join(text.split())


def speakable(text: str) -> str:
    """Text as the voice model should read it: numbers, times, money and a few abbreviations in
    words. Uses dubbing-studio's Macedonian rules when they are importable (on the GPU box),
    which also add stress marks; otherwise the rules here."""
    try:
        from dubbing.spoken_mk import spoken  # type: ignore[import-not-found]
    except ImportError:
        return _speakable_numbers(text)
    return spoken(text)


# ---------------------------------------------------------------------------------------------
# reference_clip

def reference_clip(voice: str, emotion: str) -> str | None:
    """voices/<voice>/<emotion>.wav, falling back to voices/<voice>/neutral.wav, or None."""
    if not re.fullmatch(r"[A-Za-z0-9_-]+", voice or ""):
        return None
    names = [emotion, "neutral"] if emotion in EMOTIONS else ["neutral"]
    for name in names:
        clip = VOICES_DIR / voice / f"{name}.wav"
        if clip.is_file():
            return str(clip)
    return None
