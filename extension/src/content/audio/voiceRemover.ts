// Takes the voices out of the video's sound and keeps the music. In a stereo mix the dialogue is the
// same on both sides, so left minus right cancels it, while music and effects mostly stay. That also
// loses the bass, so we add back the lowest notes. A mono video comes out almost silent.
import { settings } from "../../config/settings";
import { errorMessage } from "../../shared/errors";
import { log } from "../../shared/log";
import { getAudioContext } from "./audioOutput";

const { bassCutoffHz, fadeSeconds, sideGain } = settings.originalSound;

interface Mix {
  video: HTMLVideoElement;
  /** The sound as it is. */
  full: GainNode;
  /** The sound without voices. */
  withoutVoice: GainNode;
}

/** Left minus right: whatever is equal on both sides cancels out. */
function connectSides(context: AudioContext, channels: ChannelSplitterNode, output: AudioNode): void {
  const side = new GainNode(context, { gain: 1 });
  const minusRight = new GainNode(context, { gain: -1 });
  channels.connect(side, 0);
  channels.connect(minusRight, 1).connect(side);
  side.connect(new GainNode(context, { gain: sideGain })).connect(output);
}

/** The average of both sides, with two filters in a row for a steep cut below the voices. */
function connectBass(context: AudioContext, channels: ChannelSplitterNode, output: AudioNode): void {
  const middle = new GainNode(context, { gain: 0.5 });
  channels.connect(middle, 0);
  channels.connect(middle, 1);
  const lowPass = (): BiquadFilterNode => new BiquadFilterNode(context, { type: "lowpass", frequency: bassCutoffHz });
  middle.connect(lowPass()).connect(lowPass()).connect(output);
}

function buildMix(context: AudioContext, video: HTMLVideoElement): Mix {
  const source = context.createMediaElementSource(video);
  const full = new GainNode(context);
  source.connect(full).connect(context.destination);

  // "speakers" turns mono into two equal sides, so that it cancels instead of playing on the left.
  const stereo = new GainNode(context, { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers" });
  const channels = new ChannelSplitterNode(context, { numberOfOutputs: 2 });
  source.connect(stereo).connect(channels);

  const withoutVoice = new GainNode(context, { gain: 0 });
  connectSides(context, channels, withoutVoice);
  connectBass(context, channels, withoutVoice);
  withoutVoice.connect(context.destination);
  return { video, full, withoutVoice };
}

export class VoiceRemover {
  private mix: Mix | null = null;
  private isRemoving = false;
  private hasFailed = false;

  /** Fades the voices out. False when that cannot be done for this video right now. */
  removeVoice(video: HTMLVideoElement): boolean {
    const mix = this.mixFor(video);
    if (!mix) return false;
    this.fade(mix.full, 0);
    this.fade(mix.withoutVoice, 1);
    this.isRemoving = true;
    return true;
  }

  restoreVoice(): void {
    if (!this.mix || !this.isRemoving) return;
    this.fade(this.mix.full, 1);
    this.fade(this.mix.withoutVoice, 0);
    this.isRemoving = false;
  }

  private mixFor(video: HTMLVideoElement): Mix | null {
    if (this.hasFailed) return null;
    if (this.mix?.video === video) return this.mix;
    const context = getAudioContext();
    if (context.state !== "running") return null; // through a stopped context the video would go silent
    try {
      this.mix = buildMix(context, video);
      log("voice removal ready");
      return this.mix;
    } catch (error) {
      this.hasFailed = true; // for example, a copy of this script from before an update has the video
      log("no voice removal:", errorMessage(error));
      return null;
    }
  }

  private fade(output: GainNode, level: number): void {
    output.gain.setTargetAtTime(level, output.context.currentTime, fadeSeconds);
  }
}
