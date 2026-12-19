import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DubbingSpeed } from "../src/content/clips/dubbingSpeed";
import { EnglishStart } from "../src/content/start/englishStart";
import { StartGate } from "../src/content/start/startGate";
import { settings } from "../src/config/settings";
import { makeCues } from "./helpers";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function makeVideo(): HTMLVideoElement {
  const state = { paused: false, ended: false, currentTime: 0 };
  return Object.assign(state, {
    pause() { state.paused = true; },
    play() { state.paused = false; return Promise.resolve(); },
  }) as unknown as HTMLVideoElement;
}

describe("StartGate", () => {
  const cues = makeCues(10);
  const settledFirst = (count: number) => (cue: { id: string }) => Number(cue.id.slice(1)) <= count;

  it("pauses until the first three lines are ready", () => {
    const video = makeVideo();
    const gate = new StartGate(new DubbingSpeed());
    gate.close();
    expect(gate.check(video, cues, settledFirst(0))).toBe("waiting");
    expect(video.paused).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(gate.check(video, cues, settledFirst(2))).toBe("waiting");
    expect(gate.progress).toMatchObject({ ready: 2, total: 3, isWaitChosen: false });
    expect(gate.check(video, cues, settledFirst(3))).toBe("open");
    expect(video.paused).toBe(false);
  });

  it("gives up after the longest wait, unless the viewer chose to wait", () => {
    const video = makeVideo();
    const gate = new StartGate(new DubbingSpeed());
    gate.close();
    gate.check(video, cues, settledFirst(0));
    vi.advanceTimersByTime(settings.start.longestWaitMs + 1);
    expect(gate.check(video, cues, settledFirst(0))).toBe("timed-out");
    gate.chooseToWait();
    expect(gate.check(video, cues, settledFirst(0))).toBe("waiting");
  });

  it("does not hold a video with nothing said in its first seconds", () => {
    const gate = new StartGate(new DubbingSpeed());
    gate.close();
    expect(gate.check(makeVideo(), makeCues(3, 3, 60), settledFirst(0))).toBe("open");
  });
});

describe("EnglishStart", () => {
  it("aims for the first line that can be ready, later when the server is slower", () => {
    const cues = makeCues(40);
    const speed = new DubbingSpeed();
    const english = new EnglishStart(speed);
    english.begin(0, cues);
    expect(english.firstDubbedLine?.start).toBe(22); // 3 lines of 7 s: the first line after 21 s
    expect(english.isInEnglish(cues[0]!)).toBe(true);
    expect(english.hasArrived(21)).toBe(false);
    expect(english.hasArrived(21.8)).toBe(true);
    speed.expectSlower();
    english.begin(0, cues);
    expect(english.firstDubbedLine?.start).toBe(34);
  });
});
