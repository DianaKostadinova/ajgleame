import { settings } from "../../config/settings";
import { log } from "../../shared/log";

const SAME_VOLUME = 0.005;

/** Turns the video's own volume down while a Macedonian line plays, and back up afterwards. */
export class VolumeDucker {
  private video: HTMLVideoElement | null = null;
  private viewersVolume = 1;
  private isOurChange = false;

  lower(video: HTMLVideoElement): void {
    if (this.video !== video) {
      this.restore();
      this.video = video;
      this.viewersVolume = video.volume;
      video.addEventListener("volumechange", this.handleVolumeChange);
    }
    this.changeVolume(video, this.loweredVolume);
  }

  restore(): void {
    if (!this.video) return;
    this.video.removeEventListener("volumechange", this.handleVolumeChange);
    this.changeVolume(this.video, this.viewersVolume);
    this.video = null;
  }

  private get loweredVolume(): number {
    return Math.min(this.viewersVolume, settings.originalSound.volumeUnderDub);
  }

  /** Netflix reset the volume, or the viewer moved the slider: remember that level, but stay low. */
  private readonly handleVolumeChange = (): void => {
    if (!this.video || this.isOurChange) return;
    const { volume } = this.video;
    if (Math.abs(volume - this.loweredVolume) < SAME_VOLUME) return;
    this.viewersVolume = volume;
    log("volume was changed to", volume.toFixed(2), "- turning it down again");
    this.changeVolume(this.video, this.loweredVolume);
  };

  private changeVolume(video: HTMLVideoElement, volume: number): void {
    this.isOurChange = true;
    video.volume = volume;
    setTimeout(() => { this.isOurChange = false; }, 0);
  }
}
