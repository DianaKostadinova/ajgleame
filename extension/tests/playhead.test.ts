import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SeekDetector } from "../src/content/session/playhead";
import { withCaptionsOn } from "../src/page/youtubePlayer";

beforeEach(() => void vi.useFakeTimers({ toFake: ["performance"] }));
afterEach(() => void vi.useRealTimers());

/** Looks at the video a second later, at `position`. */
function lookAt(seeks: SeekDetector, position: number, paused = false): boolean {
  vi.advanceTimersByTime(1000);
  return seeks.hasJumped({ currentTime: position, paused, playbackRate: 1 } as HTMLVideoElement);
}

it("sees jumps in both directions, also while paused", () => {
  const seeks = new SeekDetector();
  expect(lookAt(seeks, 10)).toBe(false);
  expect(lookAt(seeks, 11)).toBe(false);
  expect(lookAt(seeks, 60)).toBe(true);
  expect(lookAt(seeks, 20)).toBe(true);
  expect(lookAt(seeks, 90, true)).toBe(true);
});

it("does not take a loading video for a jump", () => {
  const seeks = new SeekDetector();
  lookAt(seeks, 10);
  vi.advanceTimersByTime(5000);
  expect(lookAt(seeks, 10)).toBe(false);
});

it("still waits for captions when YouTube's player is not there yet", async () => {
  const wait = vi.fn(async () => {});
  await withCaptionsOn("en", wait);
  expect(wait).toHaveBeenCalledOnce();
});
