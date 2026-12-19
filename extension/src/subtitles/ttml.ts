import type { Cue } from "../shared/types";
import { parseClock } from "./clock";
import { cleanText, numberCues, type TimedText } from "./text";

const DEFAULT_TICK_RATE = 10_000_000;
const DEFAULT_FRAME_RATE = 30;

/** An attribute whatever namespace prefix the file gives it. */
function attribute(element: Element, name: string): string | undefined {
  return element.getAttribute(name) ?? element.getAttribute(`ttp:${name}`) ??
    Array.from(element.attributes).find((candidate) => candidate.localName === name)?.value;
}

/** A reader for this file's times: TTML may count in ticks or frames, at a rate the file sets. */
function timeReader(root: Element): (value: string | null) => number | null {
  const tickRate = parseFloat(attribute(root, "tickRate") ?? "") || DEFAULT_TICK_RATE;
  const frameRate = parseFloat(attribute(root, "frameRate") ?? "") || DEFAULT_FRAME_RATE;
  return (value) => {
    if (value === null) return null;
    const ticks = value.trim().match(/^(\d+)t$/);
    if (ticks) return parseInt(ticks[1]!, 10) / tickRate;
    const frames = value.trim().match(/^([\d.]+)f$/);
    if (frames) return parseFloat(frames[1]!) / frameRate;
    return parseClock(value);
  };
}

function textOf(node: Node): string {
  return Array.from(node.childNodes).map((child) => {
    if (child.nodeType === Node.TEXT_NODE) return (child.nodeValue ?? "").replace(/\s*\n\s*/g, " ");
    if (child.nodeType !== Node.ELEMENT_NODE) return "";
    return (child as Element).localName === "br" ? "\n" : textOf(child);
  }).join("");
}

/** Reads TTML, DFXP and IMSC, the formats Netflix uses. */
export function parseTtml(source: string): Cue[] {
  const document = new DOMParser().parseFromString(source, "application/xml");
  if (document.getElementsByTagName("parsererror").length) throw new Error("bad TTML");
  const readTime = timeReader(document.documentElement);

  const lines: TimedText[] = [];
  for (const paragraph of Array.from(document.getElementsByTagNameNS("*", "p"))) {
    const start = readTime(paragraph.getAttribute("begin"));
    const duration = readTime(paragraph.getAttribute("dur"));
    if (start === null) continue;
    const end = readTime(paragraph.getAttribute("end")) ?? (duration === null ? null : start + duration);
    const text = cleanText(textOf(paragraph));
    if (end !== null && text) lines.push({ start, end, text });
  }
  return numberCues(lines.sort((a, b) => a.start - b.start));
}
