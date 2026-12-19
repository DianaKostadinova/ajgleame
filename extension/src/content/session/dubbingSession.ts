// One video being dubbed: finds its subtitles, opens a session on the server and follows its progress.
import { settings } from "../../config/settings";
import { translate } from "../../i18n/translate";
import { errorMessage, ServerError } from "../../shared/errors";
import { log } from "../../shared/log";
import { sleep } from "../../shared/timing";
import type { Cue, Progress } from "../../shared/types";
import type { Site, Subtitles } from "../site/site";
import type { DubbingServer } from "./dubbingServer";
import type { ServerConnection } from "./serverConnection";

const { maxRetries, progressPollMs, retryDelayMs, startDelayMs } = settings.session;

export interface SessionOptions {
  site: Site;
  server: DubbingServer;
  connection: ServerConnection;
  getPlayhead(): number;
  onStarted(): void;
  onReset(): void;
}

export interface SessionStatus {
  text: string;
  isProblem: boolean;
}

const NO_STATUS: SessionStatus = { text: "", isProblem: false };

export class DubbingSession {
  enabled = true;
  /** Empty means the server's first voice. */
  voice = "";

  private titleId: string | null;
  private subtitles: Subtitles | null = null;
  private sessionId: string | null = null;
  private currentStatus = NO_STATUS;
  private currentProgress: Progress | null = null;
  private progressChangedAt = 0;
  private attempt: AbortController | null = null;
  private retries = 0;
  private startTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: SessionOptions) {
    this.titleId = options.site.currentTitleId();
  }

  get id(): string | null {
    return this.sessionId;
  }

  get cues(): Cue[] {
    return this.subtitles?.cues ?? [];
  }

  get subtitleLabel(): string {
    return this.subtitles?.label ?? "";
  }

  get status(): SessionStatus {
    return this.currentStatus;
  }

  get progress(): Progress | null {
    return this.currentProgress;
  }

  get secondsWithoutProgress(): number {
    return (Date.now() - this.progressChangedAt) / 1000;
  }

  /** Starts over when the page moved to another video (these sites do not reload the page). */
  followTitle(): void {
    if (this.options.site.currentTitleId() === this.titleId) return;
    this.forgetTitle();
    this.startSoon();
  }

  /** Uses a subtitle file the viewer picked instead of the site's own. */
  useSubtitles(subtitles: Subtitles): void {
    this.forgetTitle();
    this.subtitles = subtitles;
    this.startSoon();
  }

  /** For when captions turn up late: tries again if we had found none. */
  retryIfWithoutSubtitles(titleId: string): void {
    if (titleId === this.titleId && !this.sessionId && !this.subtitles) this.startSoon();
  }

  restart(): void {
    this.stop();
    this.startSoon();
  }

  /** Ends the session but keeps the subtitles, so it can start again quickly. */
  stop(): void {
    clearTimeout(this.startTimer);
    this.attempt?.abort();
    this.attempt = null;
    this.sessionId = null;
    this.currentProgress = null;
    this.options.onReset();
  }

  /** A short delay, so several changes at once start only one session. */
  startSoon(delayMs = startDelayMs): void {
    clearTimeout(this.startTimer);
    this.startTimer = setTimeout(() => void this.start(), delayMs);
  }

  private forgetTitle(): void {
    this.stop();
    this.titleId = this.options.site.currentTitleId();
    this.subtitles = null;
    this.currentStatus = NO_STATUS;
    this.retries = 0;
  }

  private async start(): Promise<void> {
    if (!this.enabled || !this.titleId || this.attempt || this.sessionId) return;
    const attempt = new AbortController();
    this.attempt = attempt;
    try {
      await this.open(this.titleId, attempt.signal);
    } catch (error) {
      if (!attempt.signal.aborted) this.handleFailedStart(error);
    } finally {
      if (this.attempt === attempt) this.attempt = null;
    }
  }

  private async open(titleId: string, signal: AbortSignal): Promise<void> {
    const { site, server, getPlayhead, onStarted } = this.options;
    const { cues } = (this.subtitles ??= await this.findSubtitles(titleId, signal));
    const voice = this.voice || (await server.firstVoice());
    signal.throwIfAborted();

    this.showStep(translate("status.contactingServer"));
    const { session, cached } = await server.createSession({
      source: site.name.toLowerCase(), titleId, voice, cues, playhead: getPlayhead(),
    });
    signal.throwIfAborted();

    this.sessionId = session;
    this.updateProgress({ done: cached, total: cues.length });
    this.currentStatus = NO_STATUS;
    log("session", session, "cached", cached);
    onStarted();
    void this.followProgress(session);
  }

  private async findSubtitles(titleId: string, signal: AbortSignal): Promise<Subtitles> {
    this.showStep(translate("status.findingSubtitles"));
    const subtitles = await this.options.site.findSubtitles({
      titleId, signal, onWaitingForAd: () => this.showStep(translate("status.waitingForAd")),
    });
    signal.throwIfAborted();
    log(`${subtitles.cues.length} cues from ${subtitles.label}`);
    return subtitles;
  }

  /** The server may be waking up, or captions may come later: try again a few times. */
  private handleFailedStart(error: unknown): void {
    log("start failed:", errorMessage(error));
    this.currentStatus = { text: errorMessage(error), isProblem: true };
    if (this.retries++ < maxRetries) this.startSoon(retryDelayMs);
  }

  private async followProgress(sessionId: string): Promise<void> {
    const isCurrent = (): boolean => this.sessionId === sessionId;
    while (isCurrent()) {
      try {
        const progress = await this.options.server.getProgress(sessionId);
        if (!isCurrent()) return;
        this.options.connection.reportSuccess();
        this.updateProgress(progress);
        if (progress.total && progress.done >= progress.total) return;
      } catch (error) {
        if (!isCurrent()) return;
        if (error instanceof ServerError && error.isUnknownSession) return this.restart();
        if (error instanceof ServerError && error.isServerDown) this.options.connection.reportFailure();
      }
      await sleep(progressPollMs);
    }
  }

  private updateProgress(progress: Progress): void {
    if (progress.done !== this.currentProgress?.done) this.progressChangedAt = Date.now();
    this.currentProgress = progress;
  }

  private showStep(text: string): void {
    this.currentStatus = { text, isProblem: false };
  }
}
