import type { Cue } from "../shared/types";
import { parseClock } from "./clock";
import { cleanText, numberCues, type TimedText } from "./text";

interface RawCue {
  start: number;
  end: number;
  lines: string[];
}

const SHORTEST_ROLLING_CUE_SECONDS = 0.05;

function readBlock(block: string): RawCue | null {
  const lines = block.split("\n");
  const timing = lines.findIndex((line) => line.includes("-->"));
  if (timing < 0) return null;
  const [from = "", to = ""] = lines[timing]!.split("-->");
  const start = parseClock(from);
  const end = parseClock(to.trim().split(/\s+/)[0] ?? "");
  return start === null || end === null ? null : { start, end, lines: lines.slice(timing + 1) };
}

/** YouTube's automatic captions repeat the previous line in every cue: only the last line is new. */
function newestLine(cue: RawCue): string {
  if (cue.end - cue.start < SHORTEST_ROLLING_CUE_SECONDS) return "";
  return cleanText(cue.lines.filter((line) => line.trim()).at(-1) ?? "");
}

/** Reads WebVTT, and SRT, which differs only in details we do not need. */
export function parseWebVtt(source: string): Cue[] {
  const isRolling = /<\d\d:\d\d[:.\d]*>/.test(source);
  const lines: TimedText[] = [];
  for (const block of source.replace(/\r/g, "").split(/\n{2,}/)) {
    const cue = readBlock(block);
    if (!cue) continue;
    const text = isRolling ? newestLine(cue) : cleanText(cue.lines.join("\n"));
    if (text) lines.push({ start: cue.start, end: cue.end, text });
  }
  return numberCues(lines);
}
