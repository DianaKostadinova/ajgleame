import { settings } from "../../config/settings";
import type { Site } from "../site/site";

/** Where the viewer is in the video itself, also while an ad plays in the same player. */
export class Playhead {
  private titleId: string | null = null;
  private seconds = 0;

  constructor(private readonly site: Site) {}

  read(): number {
    const titleId = this.site.currentTitleId();
    if (titleId !== this.titleId) {
      this.titleId = titleId;
      this.seconds = 0;
    }
    if (!this.site.isAdPlaying()) this.seconds = this.site.findVideo()?.currentTime ?? this.seconds;
    return this.seconds;
  }
}

/**
 * Notices when the viewer jumps to another place: backwards, or further than the video could have
 * played. Too little progress is not a jump: the video is loading.
 */
export class SeekDetector {
  private last: { position: number; at: number } | null = null;

  hasJumped(video: HTMLVideoElement): boolean {
    const now = performance.now();
    const previous = this.last;
    this.last = { position: video.currentTime, at: now };
    if (!previous) return false;
    const played = video.paused ? 0 : ((now - previous.at) / 1000) * (video.playbackRate || 1);
    const moved = video.currentTime - previous.position;
    const { seekJumpSeconds } = settings.playback;
    return moved < -seekJumpSeconds || moved > played + seekJumpSeconds;
  }

  reset(): void {
    this.last = null;
  }
}
