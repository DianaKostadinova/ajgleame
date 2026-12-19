import type { Cue } from "../shared/types";
import { parseTtml } from "./ttml";
import { parseWebVtt } from "./webVtt";

/** Reads a subtitle file in any format we know, recognised by its content, not its name. */
export function parseSubtitles(source: string): Cue[] {
  const content = source.replace(/^\uFEFF/, "");
  if (content.trimStart().startsWith("<")) return parseTtml(content);
  if (content.includes("-->")) return parseWebVtt(content);
  if (content.trimStart().startsWith("WEBVTT")) return [];
  throw new Error("unknown subtitle format");
}
