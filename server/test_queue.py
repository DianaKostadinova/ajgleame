"""What the background queue dubs, and when it stops.

    python -m unittest server.test_queue
"""
import tempfile
import threading
import time
import unittest
from pathlib import Path

from server.dubber import AHEAD, IDLE, QUICK_LINES, Dubber, NotCached, Queue
from server.engines import FakeEngine


def cues(n: int, every: float = 10.0) -> list[dict]:
    return [{"id": f"c{i}", "start": i * every, "end": i * every + 2, "text": f"line number {i}"} for i in range(n)]


class NothingCached:
    def dub(self, *args, **kwargs):
        raise NotCached


class Order(unittest.TestCase):
    """The worker never starts here (the models stay "loading"); the tests take the jobs themselves."""

    def setUp(self):
        self.queue = Queue(NothingCached(), threading.Event())

    def drain(self) -> list[tuple[str, str]]:
        jobs = []
        while (job := self.queue._next()) is not None:
            s, i = job
            s.results[s.cues[i]["id"]] = {}
            jobs.append((s.id, s.cues[i]["id"]))
        return jobs

    def starts(self, s) -> list[float]:
        return [s.cues[s.index[cid]]["start"] for sid, cid in self.drain() if sid == s.id]

    def test_only_the_next_minutes(self):
        s = self.queue.add("v", cues(200))
        self.assertFalse(s.ahead)
        starts = self.starts(s)
        self.assertEqual((starts[0], starts[-1]), (0, AHEAD))
        self.assertTrue(s.ahead)
        self.assertLess(s.done, len(s.cues))

    def test_moves_on_with_the_viewer(self):
        s = self.queue.add("v", cues(200))
        self.drain()
        self.queue.touch(s, at=100)
        self.assertFalse(s.ahead)
        starts = self.starts(s)
        self.assertEqual((starts[0], starts[-1]), (AHEAD + 10, AHEAD + 100))

    def test_seek_skips_what_is_behind(self):
        s = self.queue.add("v", cues(200))
        self.queue.touch(s, at=1000)
        starts = self.starts(s)
        self.assertEqual((starts[0], starts[-1]), (1000, 1000 + AHEAD))

    def test_starts_where_the_viewer_resumes(self):
        s = self.queue.add("v", cues(200), at=1200)
        self.assertEqual(self.starts(s)[0], 1200)

    def test_first_line_late_in_the_video(self):
        late = [{**c, "start": c["start"] + 900, "end": c["end"] + 900} for c in cues(5)]
        s = self.queue.add("v", late)
        self.assertEqual(len(self.drain()), 5)
        self.assertTrue(s.ahead)

    def test_stops_when_the_viewer_leaves_and_resumes(self):
        s = self.queue.add("v", cues(200))
        s.seen = time.time() - IDLE - 1
        self.assertIsNone(self.queue._next())
        self.queue.touch(s)  # the tab is back
        self.assertIsNotNone(self.queue._next())

    def test_a_requested_line_is_always_dubbed_first(self):
        s = self.queue.add("v", cues(200))
        self.queue.touch(s, "c150")
        self.assertEqual(self.queue._next(), (s, 150))

    def test_whole_episode_after_the_viewers(self):
        whole = self.queue.add("v", cues(200), whole=True)
        whole.seen = time.time() - IDLE - 1
        viewer = self.queue.add("v", cues(200))
        ids = [sid for sid, _ in self.drain()]
        n = len(viewer.window())
        self.assertEqual(ids[:n], [viewer.id] * n)
        self.assertEqual(ids[n:], [whole.id] * 200)


class Worker(unittest.TestCase):
    """The real worker thread with the fake models."""

    def test_stops_then_follows_the_viewer(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            engine, ready = FakeEngine(Path(tmp) / "fake"), threading.Event()
            engine.delay = 0
            ready.set()
            q = Queue(Dubber(engine, Path(tmp)), ready)
            s = q.add("v", cues(40, every=30.0))

            def settle(n):
                end = time.time() + 20
                while s.done < n and time.time() < end:
                    time.sleep(0.02)
                time.sleep(0.3)  # long enough to dub many more, were it going to
                self.assertEqual(s.done, n)

            first = len(s.window())
            settle(first)
            q.touch(s, at=300)
            settle(len({*range(first), *s.window()}))
            self.assertFalse(s.errors)

    def checked(self, **options) -> tuple[int, int]:
        """(lines dubbed, lines checked) for a new session of 10 lines."""
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            engine, ready, heard = FakeEngine(Path(tmp) / "fake"), threading.Event(), []
            engine.delay = 0
            engine.check = lambda wav, text: heard.append(text) or 0.0
            ready.set()
            q = Queue(Dubber(engine, Path(tmp)), ready)
            # hand-checked text: the fake translator's lines are too short to be checked
            lines = [{**c, "fixed": {"mk": f"ова е реплика број {i}"}} for i, c in enumerate(cues(10))]
            s = q.add("v", lines, **options)
            end = time.time() + 20
            while s.done < 10 and time.time() < end:
                time.sleep(0.02)
            return s.done, len(heard)

    def test_first_lines_skip_the_check(self):
        self.assertEqual(self.checked(), (10, 10 - QUICK_LINES))

    def test_whole_episode_checks_every_line(self):
        self.assertEqual(self.checked(whole=True), (10, 10))


if __name__ == "__main__":
    unittest.main()
