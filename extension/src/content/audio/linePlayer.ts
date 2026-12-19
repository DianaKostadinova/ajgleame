import { settings } from "../../config/settings";
import type { Cue } from "../../shared/types";
import type { LineLoader } from "../clips/lineLoader";
import { getAudioContext } from "./audioOutput";
import type { OriginalSound } from "./originalSound";

const { shortestUsefulRemainderSeconds, tickMs } = settings.playback;

/** Plays each Macedonian line when its cue starts, one at a time. */
export class LinePlayer {
  private playing: AudioBufferSourceNode | null = null;
  private readonly handled = new Set<string>();

  constructor(private readonly loader: LineLoader, private readonly originalSound: OriginalSound) {}

  /** Starts the lines that begin now. `cues` are those not over yet, in order. */
  playDue(video: HTMLVideoElement, cues: Cue[]): void {
    const now = video.currentTime;
    for (const cue of cues) {
      if (cue.start > now + tickMs / 1000) return;
      const line = this.handled.has(cue.id) ? null : this.loader.getReady(cue);
      if (!line) continue;
      this.handled.add(cue.id);
      const alreadyPassed = Math.max(0, now - cue.start);
      if (alreadyPassed > line.audio.duration - shortestUsefulRemainderSeconds) continue;
      const startsIn = Math.max(0, (cue.start - now) / (video.playbackRate || 1));
      this.play(video, line.audio, startsIn, alreadyPassed);
    }
  }

  stop(): void {
    this.stopLine();
    this.originalSound.restore();
  }

  /** After a jump in the video, every line may play again. */
  startOver(): void {
    this.stop();
    this.handled.clear();
  }

  private play(video: HTMLVideoElement, audio: AudioBuffer, startsIn: number, offset: number): void {
    this.stopLine();
    const context = getAudioContext();
    const source = new AudioBufferSourceNode(context, { buffer: audio });
    source.connect(context.destination);
    source.onended = () => this.stop();
    source.start(context.currentTime + startsIn, offset);
    this.playing = source;
    this.originalSound.quieten(video);
  }

  private stopLine(): void {
    if (!this.playing) return;
    this.playing.onended = null;
    this.playing.stop();
    this.playing = null;
  }
}
