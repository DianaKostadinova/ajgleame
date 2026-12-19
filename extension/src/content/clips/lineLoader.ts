// Fetches the dubbed lines a little before they are needed, and keeps them until they have played.
import { settings } from "../../config/settings";
import { errorMessage, ServerError } from "../../shared/errors";
import { log } from "../../shared/log";
import type { Cue } from "../../shared/types";
import type { DubbingServer } from "../session/dubbingServer";
import type { ServerConnection } from "../session/serverConnection";
import type { DubbingSpeed } from "./dubbingSpeed";

const { keepPlayedLinesSeconds, lineRetryDelayMs, lookaheadSeconds, maxParallelRequests } = settings.playback;

export interface ReadyLine {
  state: "ready";
  audio: AudioBuffer;
  text: string;
}

/** "silent" is a line with nothing to say, such as [MUSIC]. */
type Line = ReadyLine | { state: "loading" } | { state: "silent" } | { state: "failed"; retryAt: number };

export interface LineLoaderOptions {
  server: Pick<DubbingServer, "getLine">;
  connection: ServerConnection;
  speed: DubbingSpeed;
  decode(wav: string): Promise<AudioBuffer>;
  onUnknownSession(): void;
}

export class LineLoader {
  private readonly lines = new Map<string, Line>();
  private requestsRunning = 0;
  /** Changes when we give up on the running requests, so their late answers are ignored. */
  private round = 0;

  constructor(private readonly options: LineLoaderOptions) {
    options.connection.onRecovery(() => this.forget((line) => line.state === "failed"));
  }

  getReady(cue: Cue): ReadyLine | null {
    const line = this.lines.get(cue.id);
    return line?.state === "ready" ? line : null;
  }

  /** True when there is nothing left to wait for. */
  isSettled(cue: Cue): boolean {
    const state = this.lines.get(cue.id)?.state;
    return state === "ready" || state === "silent";
  }

  /** Asks for the lines that start soon after `playhead`, nearest first, a few at a time. */
  requestUpcoming(sessionId: string, cues: Cue[], playhead: number): void {
    for (const cue of cues) {
      const isFarAhead = cue.start > playhead + lookaheadSeconds;
      if (isFarAhead || this.requestsRunning >= maxParallelRequests || !this.options.connection.canRequest) return;
      if (this.shouldRequest(cue)) void this.request(sessionId, cue, playhead);
    }
  }

  /** Gives up on the requests still running, so new ones go out at once. */
  cancelRunning(): void {
    this.round++;
    this.requestsRunning = 0;
    this.forget((line) => line.state !== "ready");
  }

  clear(): void {
    this.cancelRunning();
    this.lines.clear();
  }

  /** Frees the memory of lines that played a while ago. */
  forgetOld(cues: Cue[], playhead: number): void {
    for (const cue of cues) {
      if (cue.end >= playhead - keepPlayedLinesSeconds) return;
      if (this.lines.get(cue.id)?.state !== "loading") this.lines.delete(cue.id);
    }
  }

  private shouldRequest(cue: Cue): boolean {
    const line = this.lines.get(cue.id);
    return !line || (line.state === "failed" && Date.now() > line.retryAt);
  }

  private async request(sessionId: string, cue: Cue, playhead: number): Promise<void> {
    const { round } = this;
    const askedAt = Date.now();
    const linesInQueue = ++this.requestsRunning;
    this.lines.set(cue.id, { state: "loading" });
    try {
      const line = await this.fetchLine(sessionId, cue, playhead);
      if (round !== this.round) return;
      this.lines.set(cue.id, line);
      if (line.state === "ready") this.options.speed.record((Date.now() - askedAt) / 1000, linesInQueue);
      this.options.connection.reportSuccess();
    } catch (error) {
      if (round === this.round) this.handleFailure(cue, error);
    } finally {
      if (round === this.round) this.requestsRunning--;
    }
  }

  private async fetchLine(sessionId: string, cue: Cue, playhead: number): Promise<Line> {
    const { wav, text } = await this.options.server.getLine(sessionId, cue.id, playhead);
    return wav ? { state: "ready", audio: await this.options.decode(wav), text } : { state: "silent" };
  }

  private handleFailure(cue: Cue, error: unknown): void {
    log("cue", cue.id, "failed:", errorMessage(error));
    const { connection, onUnknownSession } = this.options;
    if (error instanceof ServerError && error.isUnknownSession) return onUnknownSession();
    const isServerDown = error instanceof ServerError && error.isServerDown;
    if (isServerDown) connection.reportFailure();
    this.lines.set(cue.id, {
      state: "failed", retryAt: isServerDown ? connection.nextRetryAt : Date.now() + lineRetryDelayMs,
    });
  }

  private forget(shouldForget: (line: Line) => boolean): void {
    for (const [id, line] of this.lines) if (shouldForget(line)) this.lines.delete(id);
  }
}
