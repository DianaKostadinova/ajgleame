import type { Cue } from "../src/shared/types";

/** Lines of 2 seconds, one every `gap` seconds. */
export function makeCues(count: number, gap = 3, first = 1): Cue[] {
  return Array.from({ length: count }, (_, i) => {
    const start = first + i * gap;
    return { id: `c${i + 1}`, start, end: start + 2, text: `line ${i + 1}` };
  });
}
