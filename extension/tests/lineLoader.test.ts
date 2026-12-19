import { describe, expect, it, vi } from "vitest";
import { DubbingSpeed } from "../src/content/clips/dubbingSpeed";
import { LineLoader } from "../src/content/clips/lineLoader";
import { ServerConnection } from "../src/content/session/serverConnection";
import { ServerError } from "../src/shared/errors";
import { makeCues } from "./helpers";

const cues = makeCues(12, 2);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeLoader(getLine: (session: string, id: string) => Promise<{ text: string; wav: string | null }>) {
  const connection = new ServerConnection();
  const onUnknownSession = vi.fn();
  const loader = new LineLoader({
    server: { getLine }, connection, speed: new DubbingSpeed(), onUnknownSession, decode: async () => ({}) as AudioBuffer,
  });
  return { loader, connection, onUnknownSession };
}

describe("LineLoader", () => {
  it("asks for the nearest lines, three at a time, and no further than 20 seconds ahead", async () => {
    const getLine = vi.fn(async () => ({ text: "", wav: "x" }));
    const { loader } = makeLoader(getLine);
    for (let i = 0; i < 6; i++) {
      loader.requestUpcoming("s", cues, 0);
      expect(getLine.mock.calls.length).toBeLessThanOrEqual((i + 1) * 3);
      await settle();
    }
    expect(getLine).toHaveBeenCalledTimes(10); // the 10 lines that start before 0:20
    expect(loader.getReady(cues[0]!)).not.toBeNull();
  });

  it("counts a line with nothing to say as settled", async () => {
    const { loader } = makeLoader(async () => ({ text: "", wav: null }));
    loader.requestUpcoming("s", cues, 0);
    await settle();
    expect(loader.isSettled(cues[0]!)).toBe(true);
    expect(loader.getReady(cues[0]!)).toBeNull();
  });

  it("ignores answers that arrive after it gave up on them", async () => {
    let answer = (_: { text: string; wav: string }) => {};
    const { loader } = makeLoader(() => new Promise((resolve) => { answer = resolve; }));
    loader.requestUpcoming("s", cues.slice(0, 1), 0);
    loader.cancelRunning();
    answer({ text: "late", wav: "x" });
    await settle();
    expect(loader.isSettled(cues[0]!)).toBe(false);
  });

  it("pauses when the server is down, and reports a session the server forgot", async () => {
    const down = makeLoader(async () => { throw new ServerError("HTTP 502", 502); });
    down.loader.requestUpcoming("s", cues, 0);
    await settle();
    expect(down.connection.isDown).toBe(true);
    expect(down.connection.canRequest).toBe(false);

    const busy = makeLoader(async () => { throw new ServerError("HTTP 504", 504); });
    busy.loader.requestUpcoming("s", cues, 0);
    await settle();
    expect(busy.connection.isDown).toBe(false);

    const forgotten = makeLoader(async () => { throw new ServerError("HTTP 404", 404); });
    forgotten.loader.requestUpcoming("s", cues.slice(0, 1), 0);
    await settle();
    expect(forgotten.onUnknownSession).toHaveBeenCalledOnce();
  });
});
