import { settings } from "../../config/settings";
import type { Cue } from "../../shared/types";
import type { DubbingSpeed } from "../clips/dubbingSpeed";

const { linesToWaitFor, linesWithinSeconds, longestWaitMs, panelDelayMs } = settings.start;

export type GateState = "open" | "waiting" | "timed-out";

export interface WaitProgress {
  ready: number;
  total: number;
  secondsLeft: number;
  /** The viewer already pressed "wait", so that button is no longer offered. */
  isWaitChosen: boolean;
}

/** Holds a new video, paused, until its first lines are ready in Macedonian. */
export class StartGate {
  private isClosed = false;
  private pausedVideo: HTMLVideoElement | null = null;
  private pausedAt = 0;
  private lastReadyAt = 0;
  private ready = 0;
  private total = 0;
  private isWaitChosen = false;

  constructor(private readonly speed: DubbingSpeed) {}

  close(): void {
    this.isClosed = true;
    this.pausedVideo = null;
    this.ready = 0;
    this.isWaitChosen = false;
  }

  /** Lets the video play, if it was us who paused it. */
  open(): void {
    this.isClosed = false;
    if (this.pausedVideo?.paused) this.pausedVideo.play().catch(() => {});
    this.pausedVideo = null;
  }

  /** Waits as long as it takes, instead of starting in English after a while. */
  chooseToWait(): void {
    this.isWaitChosen = true;
  }

  /** Pauses the video, or lets it go. "timed-out" leaves it to the caller to open the gate. */
  check(video: HTMLVideoElement, upcoming: Cue[], isSettled: (cue: Cue) => boolean): GateState {
    if (!this.isClosed) return "open";
    const firstLines = upcoming
      .filter((cue) => cue.start < video.currentTime + linesWithinSeconds)
      .slice(0, linesToWaitFor);
    this.count(firstLines.filter(isSettled).length, firstLines.length);
    if (this.ready >= this.total) {
      this.open();
      return "open";
    }
    if (this.hasWaitedTooLong()) return "timed-out";
    if (!video.paused && !video.ended) this.pause(video);
    return "waiting";
  }

  /** What to tell the viewer, or null while there is nothing to tell. */
  get progress(): WaitProgress | null {
    if (!this.pausedVideo || Date.now() - this.pausedAt <= panelDelayMs) return null;
    const sinceLastLine = (Date.now() - Math.max(this.pausedAt, this.lastReadyAt)) / 1000;
    const { ready, total, isWaitChosen } = this;
    return { ready, total, isWaitChosen, secondsLeft: this.speed.secondsFor(total - ready) - sinceLastLine };
  }

  private count(ready: number, total: number): void {
    if (ready > this.ready) this.lastReadyAt = Date.now();
    this.ready = ready;
    this.total = total;
  }

  private hasWaitedTooLong(): boolean {
    return this.pausedVideo !== null && !this.isWaitChosen && Date.now() > this.pausedAt + longestWaitMs;
  }

  private pause(video: HTMLVideoElement): void {
    video.pause();
    if (this.pausedVideo) return; // the site started it again: the same wait goes on
    this.pausedVideo = video;
    this.pausedAt = Date.now();
  }
}
