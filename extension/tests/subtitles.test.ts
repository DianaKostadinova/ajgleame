import { describe, expect, it } from "vitest";
import { parseClock } from "../src/subtitles/clock";
import { parseSubtitles } from "../src/subtitles/parseSubtitles";

describe("parseClock", () => {
  it.each([["01:02:03.456", 3723.456], ["02:03,5", 123.5], ["00:00:01:15", 1.5], ["12.5s", 12.5], ["1500ms", 1.5]])(
    "reads %s", (text, seconds) => expect(parseClock(text)).toBeCloseTo(seconds, 6));
  it("refuses what is not a time", () => expect(parseClock("soon")).toBeNull());
});

describe("parseSubtitles", () => {
  it("reads WebVTT and cleans tags and entities", () => {
    const source = "\uFEFFWEBVTT\n\n1\n00:01.000 --> 00:02.500 align:start\n<i>Hello</i> &amp;\n  welcome\n\nNOTE x\n";
    expect(parseSubtitles(source)).toEqual([{ id: "c1", start: 1, end: 2.5, text: "Hello &\nwelcome" }]);
  });

  it("reads SRT with Windows line endings", () => {
    const source = "1\r\n00:00:01,000 --> 00:00:02,000\r\nHi\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nBye\r\n";
    expect(parseSubtitles(source).map((cue) => cue.text)).toEqual(["Hi", "Bye"]);
  });

  it("keeps only the new line of rolling automatic captions", () => {
    const source = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n \nwell<00:00:01.500><c> hello</c>\n\n" +
      "00:00:03.000 --> 00:00:03.010\nwell hello\n\n00:00:03.010 --> 00:00:05.000\nwell hello\nto<00:00:03.500><c> you</c>\n";
    expect(parseSubtitles(source).map((cue) => cue.text)).toEqual(["well hello", "to you"]);
  });

  it("reads TTML in ticks, sorted, with line breaks and durations", () => {
    const source = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="1000">
      <body><div><p begin="5000t" end="6000t">Second</p><p begin="1000t" dur="500t">One<br/>two</p></div></body></tt>`;
    expect(parseSubtitles(source)).toEqual([
      { id: "c1", start: 1, end: 1.5, text: "One\ntwo" }, { id: "c2", start: 5, end: 6, text: "Second" },
    ]);
  });

  it("refuses other files", () => expect(() => parseSubtitles("hello")).toThrow());
});
