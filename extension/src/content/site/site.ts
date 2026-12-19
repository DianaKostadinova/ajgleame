import type { Cue } from "../../shared/types";

export interface Subtitles {
  cues: Cue[];
  /** Shown to the viewer: which subtitles we read. */
  label: string;
}

export interface SubtitleSearch {
  titleId: string;
  /** Aborted when the viewer moves on to another video. */
  signal: AbortSignal;
  onWaitingForAd(): void;
}

/** What differs between the streaming sites. To support another site, write one more of these. */
export interface Site {
  readonly name: string;
  /** False when the video is protected and goes silent if its sound passes through Web Audio. */
  readonly canProcessSound: boolean;
  currentTitleId(): string | null;
  findVideo(): HTMLVideoElement | null;
  /** The element our button, panel and subtitles go into, so they also show in full screen. */
  playerOf(video: HTMLVideoElement): HTMLElement | null;
  isAdPlaying(): boolean;
  findSubtitles(search: SubtitleSearch): Promise<Subtitles>;
  /** Calls back when subtitles may have become available for a title that had none. */
  onSubtitlesAvailable(callback: (titleId: string) => void): void;
}
