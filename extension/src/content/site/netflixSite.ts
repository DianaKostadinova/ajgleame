import { settings } from "../../config/settings";
import { translate } from "../../i18n/translate";
import { errorMessage } from "../../shared/errors";
import { log } from "../../shared/log";
import { parseSubtitles } from "../../subtitles/parseSubtitles";
import { askPage, onPageEvent } from "./pageBridge";
import type { Site, SubtitleSearch, Subtitles } from "./site";
import { findLargestVideo } from "./videos";

const PLAYER = '[data-uia="player"], .watch-video--player-view, .watch-video';

export class NetflixSite implements Site {
  readonly name = "Netflix";
  readonly canProcessSound = false;
  /** The last subtitle file the player downloaded, and the page it was on. */
  private lastFile: { text: string; path: string } | null = null;

  constructor() {
    onPageEvent((event) => {
      if (event.event === "netflix-file") this.lastFile = { text: event.text, path: location.pathname };
    });
  }

  currentTitleId(): string | null {
    return location.pathname.match(/^\/watch\/(\d+)/)?.[1] ?? null;
  }

  findVideo(): HTMLVideoElement | null {
    return findLargestVideo();
  }

  playerOf(video: HTMLVideoElement): HTMLElement | null {
    return video.closest<HTMLElement>(PLAYER) ?? video.parentElement;
  }

  isAdPlaying(): boolean {
    return false;
  }

  onSubtitlesAvailable(): void {
    // Netflix's subtitles are there from the start, or not at all.
  }

  async findSubtitles({ titleId, signal }: SubtitleSearch): Promise<Subtitles> {
    const found = (await this.askPlayer(titleId)) ?? this.readLastFile();
    signal.throwIfAborted();
    if (!found) throw new Error(translate("error.noSubtitles"));
    return found;
  }

  private async askPlayer(titleId: string): Promise<Subtitles | null> {
    try {
      const { text, label } = await askPage("netflix-subtitles", { titleId }, settings.subtitleSearch.netflixReplyTimeoutMs);
      const cues = parseSubtitles(text);
      return cues.length ? { cues, label } : null;
    } catch (error) {
      log("Netflix subtitles via the player failed:", errorMessage(error));
      return null;
    }
  }

  private readLastFile(): Subtitles | null {
    if (this.lastFile?.path !== location.pathname) return null;
    const cues = parseSubtitles(this.lastFile.text);
    return cues.length ? { cues, label: translate("subtitles.onScreen") } : null;
  }
}
