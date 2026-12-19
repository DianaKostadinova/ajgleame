import { settings } from "../../config/settings";
import { log } from "../../shared/log";
import type { Cue } from "../../shared/types";
import type { DubbingSpeed } from "../clips/dubbingSpeed";

const { linesToWaitFor, longestEnglishSeconds, shortestEnglishSeconds, switchToleranceSeconds } = settings.start;

/** The part at the start that plays in English, until the first line that can be ready in time. */
export class EnglishStart {
  private target: Cue | null = null;

  constructor(private readonly speed: DubbingSpeed) {}

  /** The first Macedonian line, or null when we are not playing in English. */
  get firstDubbedLine(): Cue | null {
    return this.target;
  }

  /** Lines that pass before they are dubbed are no use, so we aim for one a little further on. */
  begin(playhead: number, cues: Cue[]): void {
    const needed = this.speed.secondsFor(linesToWaitFor);
    const wait = Math.min(longestEnglishSeconds, Math.max(shortestEnglishSeconds, needed));
    this.target = cues.find((cue) => cue.start >= playhead + wait) ?? null;
    log("in English until", this.target?.start.toFixed(1) ?? "the end");
  }

  end(): void {
    this.target = null;
  }

  isInEnglish(cue: Cue): boolean {
    return this.target !== null && cue.start < this.target.start;
  }

  /** The line we aimed for is about to start. */
  hasArrived(playhead: number): boolean {
    return this.target !== null && playhead >= this.target.start - switchToleranceSeconds;
  }
}
