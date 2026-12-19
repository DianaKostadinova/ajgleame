import { describe, expect, it } from "vitest";
import { describeButton, type ButtonState } from "../src/content/ui/buttonView";
import { describeStart, type StartState } from "../src/content/ui/startPanelView";
import { sortTracks } from "../src/content/site/youtubeSite";
import { matchesSite } from "../src/background/sitePattern";
import { isNewer } from "../src/background/version";
import mk from "../src/i18n/mk.json";

const button: ButtonState = {
  enabled: true, status: { text: "", isProblem: false }, serverDown: false, progress: null,
  secondsWithoutProgress: 0, subtitleLabel: "",
};
const start: StartState = { wait: null, secondsUntilMacedonian: null, isPreparing: false, serverDown: false };

describe("describeButton", () => {
  it("shows progress, then that we are still working, then that it is ready", () => {
    const progress = { done: 3, total: 9 };
    expect(describeButton({ ...button, progress }).text).toBe("AJ · 3/9");
    expect(describeButton({ ...button, progress, secondsWithoutProgress: 7 }, 0).text).toBe("AJ · се подготвува. 3/9");
    expect(describeButton({ ...button, progress: { ...progress, ahead: true } }).text).toBe(mk["button.synced"]);
  });
  it("puts a problem in the hint", () => {
    const view = describeButton({ ...button, status: { text: "no captions", isProblem: true } });
    expect(view).toMatchObject({ look: "problem", text: mk["button.problem"] });
    expect(view.hint).toContain("no captions");
  });
  it("says it is off whatever else is going on", () => {
    expect(describeButton({ ...button, enabled: false, serverDown: true })).toMatchObject({ look: "off", text: mk["button.off"] });
  });
});

describe("describeStart", () => {
  it("offers to wait until that was chosen", () => {
    const wait = { ready: 1, total: 3, secondsLeft: 11, isWaitChosen: false };
    expect(describeStart({ ...start, wait })).toMatchObject({ kind: "choice", offersWaiting: true });
    expect(describeStart({ ...start, wait })!.note).toBe("Готови 1 од 3 реплики · уште околу 15 секунди");
    expect(describeStart({ ...start, wait: { ...wait, isWaitChosen: true } })!.offersWaiting).toBe(false);
  });
  it("counts down in English, and is gone when there is nothing to say", () => {
    expect(describeStart({ ...start, secondsUntilMacedonian: 8 })!.title).toContain("10");
    expect(describeStart(start)).toBeNull();
  });
});

it("prefers English captions written by people", () => {
  const track = (lang: string, kind: string) => ({ lang, kind, name: lang + kind, baseUrl: "" });
  const sorted = sortTracks([track("de", ""), track("en", "asr"), track("en-GB", "")]);
  expect(sorted.map((t) => t.name)).toEqual(["en-GB", "enasr", "de"]);
});

it("accepts only addresses that fit the pattern", () => {
  const pattern = "https://*.trycloudflare.com/*";
  expect(matchesSite("https://a-b.trycloudflare.com", pattern)).toBe(true);
  expect(matchesSite("https://a.trycloudflare.com.evil.com", pattern)).toBe(false);
  expect(matchesSite("https://evil.com/.trycloudflare.com", pattern)).toBe(false);
  expect(matchesSite("http://localhost:8000", "http://localhost:8000/*")).toBe(true);
});

it("compares versions as numbers", () => {
  expect(isNewer("0.10.0", "0.9.1")).toBe(true);
  expect(isNewer("0.5.0", "0.5.0")).toBe(false);
});
