"""Tests for server/prep. Standard library only; run from the repo root:

    python -m unittest server.prep.test_prep -v
"""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server import prep
from server.prep import clean_cues, number_words, parse_translation, reference_clip, speakable, translation_messages


def cue(id, start, end, text, **extra):
    return {"id": id, "start": start, "end": end, "text": text, **extra}


def texts(cues):
    return [c["text"] for c in cues]


class CleanCues(unittest.TestCase):
    def test_drops_sound_tags_and_music(self):
        out = clean_cues([
            cue("c1", 0, 1, "[MUSIC PLAYING]"),
            cue("c2", 2, 3, "(laughs)"),
            cue("c3", 4, 5, "♪♪"),
            cue("c4", 6, 7, "♪ Oh, the sun is shining ♪"),
            cue("c5", 8, 9, "(laughs) That's funny."),
            cue("c6", 10, 11, "Wait [door slams] what?"),
        ])
        self.assertEqual(texts(out), ["That's funny.", "Wait what?"])
        self.assertEqual([c["id"] for c in out], ["c5", "c6"])

    def test_drops_caps_sound_descriptions(self):
        out = clean_cues([
            cue("c1", 0, 1, "THEY SCREAM"),
            cue("c2", 2, 3, "Huh?!\nNORRIE PANTS"),
            cue("c3", 4, 5, "HELP!"),
            cue("c4", 6, 7, "[Dashi] Look out!"),
            cue("c5", 8, 9, "I don't think so,&nbsp;Kwazii."),
            cue("c6", 10, 11, "CRUNCH\nUm-yum-yum!"),
            cue("c7", 12, 13, "OK"),
        ])
        self.assertEqual(texts(out), ["Huh?!", "HELP!", "Look out!", "I don't think so, Kwazii.", "Um-yum-yum!", "OK"])

    def test_strips_markup_dashes_and_speaker_names(self):
        out = clean_cues([
            cue("c1", 0, 1, "<i>Where are you going?</i>"),
            cue("c2", 2, 3, "- Home.\n- Me too."),
            cue("c3", 4, 5, "{\\an8}BLUEY: Let's play!"),
            cue("c4", 6, 7, "– Okay &amp; then?"),
        ])
        self.assertEqual(texts(out), ["Where are you going?", "Home. Me too.", "Let's play!", "Okay & then?"])

    def test_keeps_normal_colons(self):
        self.assertEqual(texts(clean_cues([cue("c1", 0, 1, "Remember this: be kind.")])), ["Remember this: be kind."])

    def test_drops_empty(self):
        self.assertEqual(clean_cues([cue("c1", 0, 1, ""), cue("c2", 1, 2, "   "), cue("c3", 2, 3, "- ")]), [])

    def test_sorts_and_keeps_fields(self):
        out = clean_cues([cue("b", 5, 6, "Second.", speaker="x"), cue("a", 1, 2, "First.")])
        self.assertEqual([c["id"] for c in out], ["a", "b"])
        self.assertEqual(out[1]["speaker"], "x")

    def test_merges_split_sentence(self):
        out = clean_cues([
            cue("c1", 10.0, 11.5, "I think we should go"),
            cue("c2", 11.6, 13.0, "to the park today."),
            cue("c3", 13.1, 14.0, "Yes!"),
        ])
        self.assertEqual(len(out), 2)
        self.assertEqual(out[0]["id"], "c1")
        self.assertEqual(out[0]["text"], "I think we should go to the park today.")
        self.assertEqual((out[0]["start"], out[0]["end"]), (10.0, 13.0))
        self.assertEqual(out[1]["text"], "Yes!")

    def test_no_merge_when_gap_is_long(self):
        out = clean_cues([cue("c1", 0, 1, "I think we should go"), cue("c2", 1.3, 2, "to the park.")])
        self.assertEqual(len(out), 2)

    def test_no_merge_after_full_sentence(self):
        out = clean_cues([cue("c1", 0, 1, "Hello."), cue("c2", 1.1, 2, "how are you?")])
        self.assertEqual(len(out), 2)

    def test_merges_ellipsis_continuation(self):
        out = clean_cues([cue("c1", 0, 1, "I was going to..."), cue("c2", 1.1, 2, "...the park.")])
        self.assertEqual(texts(out), ["I was going to the park."])

    def test_trailing_ellipsis_alone_is_a_pause(self):
        out = clean_cues([cue("c1", 0, 1, "Well..."), cue("c2", 1.1, 2, "Okay, fine.")])
        self.assertEqual(len(out), 2)

    def test_merge_is_capped(self):
        long = "word " * 30
        out = clean_cues([cue("c1", 0, 3, long), cue("c2", 3.1, 6, long + ".")])
        self.assertEqual(len(out), 2)

    def test_does_not_mutate_input(self):
        cues = [cue("c1", 0, 1, "<i>Hi</i> there"), cue("c2", 1.1, 2, "friend.")]
        clean_cues(cues)
        self.assertEqual(cues[0]["text"], "<i>Hi</i> there")
        self.assertEqual(cues[0]["end"], 1)


class TranslationMessages(unittest.TestCase):
    def test_shape_and_content(self):
        msgs = translation_messages("Where are you, Peso?", ["Hi.", "Hello."], ["Home."])
        self.assertEqual([m["role"] for m in msgs[:2]], ["user", "assistant"])
        self.assertEqual(msgs[-1]["role"], "user")
        self.assertEqual(len(msgs) % 2, 1)
        rules, last = msgs[0]["content"], msgs[-1]["content"]
        for word in ("Macedonian", "children", "<tone> | <Macedonian translation>", 'every "not"'):
            self.assertIn(word, rules)
        for e in prep.EMOTIONS:
            self.assertIn(e, rules)
        for word in ("Hi.", "Hello.", "Home.", "about 4 words", "Where are you, Peso?"):
            self.assertIn(word, last)

    def test_examples_are_turns_not_inline(self):
        msgs = translation_messages("Run!", [], [])
        answers = [m["content"] for m in msgs if m["role"] == "assistant"]
        self.assertTrue(answers)
        for a in answers:
            text, emotion = parse_translation(a)
            self.assertIn(emotion, prep.EMOTIONS)
            self.assertNotIn(text, msgs[-1]["content"])

    def test_fake_mode_can_find_the_line(self):
        # server/engines.py (fake mode) reads the line from this marker in the last message
        p = translation_messages("Run!", [], [])[-1]["content"]
        self.assertEqual(p.split("Line to translate:\n", 1)[-1].split("\n\n", 1)[0], "Run!")

    def test_no_context_sections_when_empty(self):
        p = translation_messages("Run!", [], [])[-1]["content"]
        self.assertNotIn("just before", p)
        self.assertNotIn("just after", p)


class ParseTranslation(unittest.TestCase):
    def test_runaway_letters_are_cut_to_three(self):
        self.assertEqual(parse_translation("scared | А? Аааааааааааааааа!"), ("А? Ааа!", "scared"))
        self.assertEqual(parse_translation("happy | Јупиии!")[0], "Јупиии!")

    def check(self, raw, text, emotion):
        self.assertEqual(parse_translation(raw), (text, emotion))

    def test_plain(self):
        self.check("happy | Јупи, победивме!", "Јупи, победивме!", "happy")

    def test_case_and_brackets(self):
        self.check("[ANGRY] | Врати се тука!", "Врати се тука!", "angry")
        self.check("**Scared** | Помош!", "Помош!", "scared")

    def test_quotes(self):
        self.check('sad | "Го изгубив балонот."', "Го изгубив балонот.", "sad")
        self.check("neutral | „Каде одиш?“", "Каде одиш?", "neutral")
        self.check('neutral | "Каде одиш?', "Каде одиш?", "neutral")

    def test_inner_quotes_kept(self):
        self.check('neutral | Тој рече „здраво“ и замина.', "Тој рече „здраво“ и замина.", "neutral")

    def test_extra_lines(self):
        self.check("whisper | Шшш, тивко.\nNote: this is a whisper.\n", "Шшш, тивко.", "whisper")
        self.check("Sure! Here it is:\nhappy | Супер!", "Супер!", "happy")
        self.check("```\nangry | Доста!\n```", "Доста!", "angry")

    def test_missing_emotion(self):
        self.check("Каде одиш?", "Каде одиш?", "neutral")
        self.check("  Каде одиш?  \n\n", "Каде одиш?", "neutral")

    def test_unknown_emotion(self):
        self.check("confused | Што?", "Што?", "neutral")

    def test_emotion_synonyms_and_macedonian(self):
        self.check("excited | Ура!", "Ура!", "happy")
        self.check("лут | Доста!", "Доста!", "angry")
        self.check("whispering | Тивко.", "Тивко.", "whisper")

    def test_emotion_on_the_right(self):
        self.check("Помош! | scared", "Помош!", "scared")

    def test_other_separators(self):
        self.check("happy: Супер!", "Супер!", "happy")
        self.check("[sad] Жал ми е.", "Жал ми е.", "sad")
        self.check("happy\nСупер!", "Супер!", "happy")

    def test_labels(self):
        self.check("Answer: happy | Супер!", "Супер!", "happy")
        self.check("neutral | Translation: Здраво.", "Здраво.", "neutral")

    def test_colon_in_text_is_not_an_emotion(self):
        self.check("Слушај: ова е важно.", "Слушај: ова е важно.", "neutral")

    def test_empty(self):
        self.check("", "", "neutral")
        self.check("\n\n", "", "neutral")

    def test_always_a_known_emotion(self):
        for raw in ("x", "| |", "happy |", "| Здраво", "angry|Не!|happy"):
            _, emotion = parse_translation(raw)
            self.assertIn(emotion, prep.EMOTIONS)


class Speakable(unittest.TestCase):
    def setUp(self):
        # test our own rules, even on the GPU box where dubbing-studio's are importable
        patcher = mock.patch.dict("sys.modules", {"dubbing.spoken_mk": None})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_number_words(self):
        cases = {
            0: "нула", 1: "еден", 2: "два", 7: "седум", 11: "единаесет", 16: "шеснаесет",
            20: "дваесет", 21: "дваесет и еден", 60: "шеесет", 99: "деведесет и девет",
            100: "сто", 101: "сто и еден", 120: "сто и дваесет", 125: "сто дваесет и пет",
            200: "двесте", 300: "триста", 500: "петстотини",
            1000: "илјада", 1005: "илјада и пет", 1100: "илјада и сто", 1125: "илјада сто дваесет и пет",
            2000: "две илјади", 2024: "две илјади дваесет и четири", 21000: "дваесет и една илјада",
            1_000_000: "милион", 3_000_000: "три милиони", 2_500_000: "два милиони и петстотини илјади",
        }
        for n, words in cases.items():
            self.assertEqual(number_words(n), words, n)

    def test_numbers_in_text(self):
        self.assertEqual(speakable("Имам 3 мачиња."), "Имам три мачиња.")
        self.assertEqual(speakable("Има 1,000 ѕвезди."), "Има илјада ѕвезди.")
        self.assertEqual(speakable("Тоа е 2.5 метри."), "Тоа е два цела и пет метри.")
        self.assertEqual(speakable("Броиме: 1, 2, 3!"), "Броиме: еден, два, три!")

    def test_time_money_percent(self):
        self.assertEqual(speakable("Во 7:30 тргнуваме."), "Во седум и триесет тргнуваме.")
        self.assertEqual(speakable("Во 8:00."), "Во осум.")
        self.assertEqual(speakable("Чини $5."), "Чини пет долари.")
        self.assertEqual(speakable("Само 10%!"), "Само десет проценти!")

    def test_ordinals(self):
        self.assertEqual(speakable("Тој е 1-ви."), "Тој е први.")
        self.assertEqual(speakable("2-от ден"), "вториот ден")
        self.assertEqual(speakable("3-та врата"), "третата врата")

    def test_abbreviations(self):
        self.assertEqual(speakable("Здраво, д-р Пингвин."), "Здраво, доктор Пингвин.")
        self.assertEqual(speakable("OK, да одиме."), "океј, да одиме.")

    def test_words_with_digits_left_alone(self):
        self.assertEqual(speakable("R2D2 е тука."), "R2D2 е тука.")

    def test_text_without_numbers_unchanged(self):
        self.assertEqual(speakable("Каде одиш?"), "Каде одиш?")


class ReferenceClip(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        (root / "ana").mkdir()
        (root / "ana" / "neutral.wav").write_bytes(b"RIFF")
        (root / "ana" / "happy.wav").write_bytes(b"RIFF")
        (root / "marko").mkdir()
        (root / "marko" / "sad.wav").write_bytes(b"RIFF")
        patcher = mock.patch.object(prep, "VOICES_DIR", root)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.root = root

    def test_exact(self):
        self.assertEqual(reference_clip("ana", "happy"), str(self.root / "ana" / "happy.wav"))

    def test_falls_back_to_neutral(self):
        self.assertEqual(reference_clip("ana", "angry"), str(self.root / "ana" / "neutral.wav"))
        self.assertEqual(reference_clip("ana", "nonsense"), str(self.root / "ana" / "neutral.wav"))

    def test_none_when_missing(self):
        self.assertIsNone(reference_clip("marko", "angry"))
        self.assertIsNone(reference_clip("nobody", "neutral"))

    def test_rejects_paths(self):
        self.assertIsNone(reference_clip("../ana", "happy"))
        self.assertIsNone(reference_clip("", "happy"))
        self.assertEqual(reference_clip("ana", "../happy"), str(self.root / "ana" / "neutral.wav"))


if __name__ == "__main__":
    unittest.main()
