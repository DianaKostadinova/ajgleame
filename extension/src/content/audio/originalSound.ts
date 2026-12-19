import { VoiceRemover } from "./voiceRemover";
import { VolumeDucker } from "./volumeDucker";

/** The video's own sound: quiet while our line plays, keeping the music where the site allows it. */
export class OriginalSound {
  private readonly voiceRemover = new VoiceRemover();
  private readonly volumeDucker = new VolumeDucker();

  constructor(private readonly canProcessSound: boolean) {}

  quieten(video: HTMLVideoElement): void {
    const isVoiceRemoved = this.canProcessSound && this.voiceRemover.removeVoice(video);
    if (!isVoiceRemoved) this.volumeDucker.lower(video);
  }

  restore(): void {
    this.voiceRemover.restoreVoice();
    this.volumeDucker.restore();
  }
}
