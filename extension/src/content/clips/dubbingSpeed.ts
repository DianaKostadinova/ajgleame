import { settings } from "../../config/settings";

const { cachedLineSeconds, expectedSecondsPerLine, slowerThanExpectedFactor, slowestSecondsPerLine } = settings.dubbingSpeed;

/** How long the server takes for a line, learned from the lines that arrive. */
export class DubbingSpeed {
  private secondsPerLine = expectedSecondsPerLine;

  secondsFor(lines: number): number {
    return lines * this.secondsPerLine;
  }

  /** A line arrived after `seconds`, with `linesInQueue` lines asked for at the time, itself included. */
  record(seconds: number, linesInQueue: number): void {
    const perLine = seconds / linesInQueue;
    if (perLine <= cachedLineSeconds) return; // dubbed earlier: says nothing about the speed
    this.update((this.secondsPerLine + perLine) / 2);
  }

  expectSlower(): void {
    this.update(this.secondsPerLine * slowerThanExpectedFactor);
  }

  private update(secondsPerLine: number): void {
    this.secondsPerLine = Math.min(slowestSecondsPerLine, secondsPerLine);
  }
}
