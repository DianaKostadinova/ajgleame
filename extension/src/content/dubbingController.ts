// Ties the parts together. Each part knows one thing; this file decides, ten times a second, which
// of them acts now.
import { settings } from "../config/settings";
import { log } from "../shared/log";
import type { TabStatus } from "../shared/tabMessages";
import type { Cue } from "../shared/types";
import { decodeWav, getAudioContext } from "./audio/audioOutput";
import { LinePlayer } from "./audio/linePlayer";
import { OriginalSound } from "./audio/originalSound";
import { DubbingSpeed } from "./clips/dubbingSpeed";
import { LineLoader } from "./clips/lineLoader";
import { dubbingServer } from "./session/dubbingServer";
import { DubbingSession } from "./session/dubbingSession";
import { Playhead, SeekDetector } from "./session/playhead";
import { ServerConnection } from "./session/serverConnection";
import type { Site, Subtitles } from "./site/site";
import { EnglishStart } from "./start/englishStart";
import { StartGate } from "./start/startGate";
import { describeButton } from "./ui/buttonView";
import { DubButton } from "./ui/dubButton";
import { StartPanel } from "./ui/startPanel";
import { describeStart } from "./ui/startPanelView";
import { SubtitleOverlay } from "./ui/subtitleOverlay";

export class DubbingController {
  showsSubtitles = true;

  private readonly connection = new ServerConnection();
  private readonly speed = new DubbingSpeed();
  private readonly gate = new StartGate(this.speed);
  private readonly english = new EnglishStart(this.speed);
  private readonly seeks = new SeekDetector();
  private readonly subtitles = new SubtitleOverlay();
  private readonly playhead: Playhead;
  private readonly session: DubbingSession;
  private readonly loader: LineLoader;
  private readonly player: LinePlayer;
  private readonly button: DubButton;
  private readonly panel: StartPanel;

  constructor(private readonly site: Site, onToggle: () => void) {
    this.playhead = new Playhead(site);
    this.session = new DubbingSession({
      site, server: dubbingServer, connection: this.connection,
      getPlayhead: () => this.playhead.read(),
      onStarted: () => this.gate.close(),
      onReset: () => this.resetPlayback(),
    });
    this.loader = new LineLoader({
      server: dubbingServer, connection: this.connection, speed: this.speed, decode: decodeWav,
      onUnknownSession: () => this.session.restart(),
    });
    this.player = new LinePlayer(this.loader, new OriginalSound(site.canProcessSound));
    this.button = new DubButton(() => {
      getAudioContext(); // a click lets the browser play our sound
      onToggle();
    });
    this.panel = new StartPanel({
      onWait: () => {
        getAudioContext();
        this.gate.chooseToWait();
      },
      onStartInEnglish: () => {
        getAudioContext();
        this.startInEnglish();
      },
    });
    site.onSubtitlesAvailable((titleId) => this.session.retryIfWithoutSubtitles(titleId));
  }

  // ---------- what the viewer chooses ----------

  get enabled(): boolean {
    return this.session.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.session.enabled = enabled;
    if (enabled) this.session.startSoon();
    else this.session.stop();
  }

  setVoice(voice: string): void {
    if (voice === this.session.voice) return;
    this.session.voice = voice;
    this.session.restart();
  }

  restart(): void {
    this.session.restart();
  }

  /** False when no video is open to use the subtitles for. */
  useSubtitles(subtitles: Subtitles): boolean {
    if (!this.site.currentTitleId()) return false;
    this.session.useSubtitles(subtitles);
    return true;
  }

  describe(): TabStatus {
    const { enabled, progress, status } = this.session;
    return {
      siteName: this.site.name, hasVideo: this.site.currentTitleId() !== null, enabled, progress,
      status: status.text, isProblem: status.isProblem, serverDown: this.connection.isDown,
    };
  }

  // ---------- ten times a second ----------

  tick(): void {
    this.session.followTitle();
    const video = this.site.findVideo();
    const position = this.playhead.read();
    const isAd = this.site.isAdPlaying();
    this.draw(video, position, isAd);

    if (!this.session.id) return;
    if (!video || isAd) {
      this.player.stop();
      this.seeks.reset();
      if (isAd) this.requestLines(position); // the ad is time to get ahead
      return;
    }
    this.dub(video, position);
  }

  remove(): void {
    this.session.stop();
    this.button.remove();
    this.panel.remove();
    this.subtitles.remove();
  }

  private dub(video: HTMLVideoElement, position: number): void {
    if (this.seeks.hasJumped(video)) this.handleSeek(position);
    if (video.paused || video.ended) this.player.stop();
    this.switchToMacedonianInTime(position);
    this.requestLines(position);
    if (this.isHeldAtStart(video, position) || video.paused || video.ended) return;
    this.player.playDue(video, this.upcomingDubbed(position));
    this.loader.forgetOld(this.session.cues, position);
  }

  private upcomingDubbed(position: number): Cue[] {
    return this.session.cues.filter((cue) => cue.end > position && !this.english.isInEnglish(cue));
  }

  private requestLines(position: number): void {
    if (!this.session.id) return;
    const from = Math.max(position, this.english.firstDubbedLine?.start ?? 0);
    this.loader.requestUpcoming(this.session.id, this.upcomingDubbed(position), from);
  }

  private handleSeek(position: number): void {
    log("seek to", position.toFixed(1));
    this.player.startOver();
    if (this.english.firstDubbedLine) this.beginEnglish(position);
    else this.loader.cancelRunning();
  }

  private resetPlayback(): void {
    this.gate.open();
    this.english.end();
    this.player.startOver();
    this.loader.clear();
    this.seeks.reset();
  }

  // ---------- the start of a video ----------

  private isHeldAtStart(video: HTMLVideoElement, position: number): boolean {
    const state = this.gate.check(video, this.upcomingDubbed(position), (cue) => this.loader.isSettled(cue));
    if (state === "timed-out") this.startInEnglish();
    return state === "waiting";
  }

  private startInEnglish(): void {
    this.gate.open();
    this.beginEnglish(this.playhead.read());
  }

  private beginEnglish(position: number): void {
    this.loader.cancelRunning();
    this.english.begin(position, this.session.cues);
  }

  /** At the line we aimed for: switch if it is ready, otherwise aim for a later one. */
  private switchToMacedonianInTime(position: number): void {
    const line = this.english.firstDubbedLine;
    if (!line || !this.english.hasArrived(position)) return;
    if (this.loader.isSettled(line)) {
      this.english.end();
    } else {
      this.speed.expectSlower();
      this.beginEnglish(position);
    }
  }

  // ---------- what the viewer sees ----------

  private draw(video: HTMLVideoElement | null, position: number, isAd: boolean): void {
    const player = video && this.site.currentTitleId() ? this.site.playerOf(video) : null;
    if (!video || !player) {
      this.button.remove();
      this.panel.hide();
      this.subtitles.hide();
      this.subtitles.replaceSiteCaptions(false);
      return;
    }
    this.drawButton(player);
    this.drawStartPanel(player, video, position, isAd);
    this.drawSubtitles(player, position, isAd);
  }

  private drawButton(player: HTMLElement): void {
    const { enabled, status, progress, secondsWithoutProgress, subtitleLabel } = this.session;
    this.button.show(player, describeButton({
      enabled, status, progress, secondsWithoutProgress, subtitleLabel, serverDown: this.connection.isDown,
    }));
  }

  private drawStartPanel(player: HTMLElement, video: HTMLVideoElement, position: number, isAd: boolean): void {
    const { enabled, id, status } = this.session;
    const firstDubbed = this.english.firstDubbedLine;
    const view = !enabled || isAd ? null : describeStart({
      wait: this.gate.progress,
      secondsUntilMacedonian: firstDubbed && (firstDubbed.start - position) / (video.playbackRate || 1),
      isPreparing: !video.paused && !id && status.text !== "" && !status.isProblem,
      serverDown: this.connection.isDown,
    });
    if (view) this.panel.show(player, view);
    else this.panel.hide();
  }

  private drawSubtitles(player: HTMLElement, position: number, isAd: boolean): void {
    const isShowing = this.showsSubtitles && this.session.id !== null && !isAd;
    const text = isShowing ? this.subtitleAt(position) : "";
    if (text) this.subtitles.show(player, text);
    else this.subtitles.hide();
    this.subtitles.replaceSiteCaptions(isShowing && !this.english.firstDubbedLine);
  }

  private subtitleAt(position: number): string {
    const current = this.session.cues.filter((cue) =>
      cue.start <= position && position <= cue.end + settings.ui.subtitleLingerSeconds && !this.english.isInEnglish(cue));
    return current.map((cue) => this.loader.getReady(cue)?.text).filter(Boolean).at(-1) ?? "";
  }
}
