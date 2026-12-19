import type { Cue } from "../shared/types";

export type TimedText = Omit<Cue, "id">;

const ENTITIES: [RegExp, string][] = [
  [/&nbsp;/g, " "], [/&amp;/g, "&"], [/&lt;/g, "<"], [/&gt;/g, ">"], [/&quot;/g, '"'], [/&#39;/g, "'"],
];

/** Plain text: no tags, no HTML entities, no empty lines. */
export function cleanText(raw: string): string {
  const withoutTags = raw.replace(/<[^>]+>/g, "");
  const decoded = ENTITIES.reduce((text, [entity, character]) => text.replace(entity, character), withoutTags);
  return decoded.replace(/[ \t]+/g, " ").split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
}

const toMilliseconds = (seconds: number): number => Math.round(seconds * 1000) / 1000;

/** Gives the lines their ids (c1, c2, …), which the server uses to name them. */
export function numberCues(lines: TimedText[]): Cue[] {
  return lines.map((line, index) => ({
    id: `c${index + 1}`,
    start: toMilliseconds(line.start),
    end: toMilliseconds(line.end),
    text: line.text,
  }));
}
