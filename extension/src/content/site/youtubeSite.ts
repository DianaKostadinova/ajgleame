import { settings } from "../../config/settings";
import { translate } from "../../i18n/translate";
import type { CaptionTrack } from "../../shared/pageMessages";
import { sleep } from "../../shared/timing";
import { parseSubtitles } from "../../subtitles/parseSubtitles";
import { askPage, onPageEvent } from "./pageBridge";
import type { Site, SubtitleSearch, Subtitles } from "./site";
import { findLargestVideo } from "./videos";

const { adCheckMs, youtubeTrackAttempts, youtubeTrackDelayMs, youtubeTrackTimeoutMs, youtubeTracksToTry } =
  settings.subtitleSearch;

const AUTOMATIC = "asr"; // YouTube's name for captions made by speech recognition

/** English before other languages, and captions written by people before automatic ones. */
export function sortTracks(tracks: CaptionTrack[]): CaptionTrack[] {
  const rank = (track: CaptionTrack): number => (/^en/i.test(track.lang) ? 0 : 10) + (track.kind === AUTOMATIC ? 1 : 0);
  return [...tracks].sort((a, b) => rank(a) - rank(b));
}

export class YouTubeSite implements Site {
  readonly name = "YouTube";
  readonly canProcessSound = true;

  currentTitleId(): string | null {
    return location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null;
  }

  findVideo(): HTMLVideoElement | null {
    return document.querySelector<HTMLVideoElement>("#movie_player video.html5-main-video") ?? findLargestVideo();
  }

  playerOf(video: HTMLVideoElement): HTMLElement | null {
    return document.getElementById("movie_player") ?? video.parentElement;
  }

  isAdPlaying(): boolean {
    return document.querySelector("#movie_player.ad-showing, #movie_player.ad-interrupting") !== null;
  }

  /** The player asks for captions when the viewer turns CC on: then we can get them too. */
  onSubtitlesAvailable(callback: (titleId: string) => void): void {
    onPageEvent((event) => {
      if (event.event === "youtube-captions-available") callback(event.videoId);
    });
  }

  async findSubtitles({ titleId, signal, onWaitingForAd }: SubtitleSearch): Promise<Subtitles> {
    await this.waitForAdToEnd(signal, onWaitingForAd);
    const tracks = await this.findTracks(titleId, signal);
    if (!tracks.length) throw new Error(translate("error.noCaptions"));
    const subtitles = await this.readFirstUsable(titleId, sortTracks(tracks).slice(0, youtubeTracksToTry));
    signal.throwIfAborted();
    return subtitles;
  }

  /** During an ad the player asks for no captions, so there is nothing to learn its token from. */
  private async waitForAdToEnd(signal: AbortSignal, onWaitingForAd: () => void): Promise<void> {
    while (this.isAdPlaying()) {
      onWaitingForAd();
      await sleep(adCheckMs);
      signal.throwIfAborted();
    }
  }

  /** After a click on another video, the player still describes the old one for a moment. */
  private async findTracks(titleId: string, signal: AbortSignal): Promise<CaptionTrack[]> {
    for (let attempt = 0; attempt < youtubeTrackAttempts; attempt++) {
      const found = await askPage("youtube-tracks", {}, youtubeTrackTimeoutMs).catch(() => null);
      signal.throwIfAborted();
      if (found?.videoId === titleId) return found.tracks;
      await sleep(youtubeTrackDelayMs);
    }
    return [];
  }

  private async readFirstUsable(videoId: string, tracks: CaptionTrack[]): Promise<Subtitles> {
    let lastError: unknown = new Error(translate("error.emptyCaptions"));
    for (const track of tracks) {
      try {
        const cues = parseSubtitles(await askPage("youtube-captions", { videoId, track }));
        const label = track.kind === AUTOMATIC ? translate("subtitles.automatic", { name: track.name }) : track.name;
        if (cues.length) return { cues, label };
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }
}
