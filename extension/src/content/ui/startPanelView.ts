// What the panel at the start of a video says. No page elements here, so every case can be tested.
import { settings } from "../../config/settings";
import { translate } from "../../i18n/translate";
import type { WaitProgress } from "../start/startGate";

const { roundWaitToSeconds } = settings.ui;

export interface StartState {
  /** Set while the video is held for its first lines. */
  wait: WaitProgress | null;
  /** Set while the start plays in English. */
  secondsUntilMacedonian: number | null;
  /** The video plays, and we are still finding subtitles or reaching the server. */
  isPreparing: boolean;
  serverDown: boolean;
}

export interface PanelView {
  /** "choice" is the big panel with buttons, "banner" a strip that leaves the video visible. */
  kind: "choice" | "banner";
  title: string;
  note: string;
  offersWaiting: boolean;
}

/** A guess to the second would look more exact than it is. */
const roundUp = (seconds: number): number =>
  Math.max(roundWaitToSeconds, Math.ceil(seconds / roundWaitToSeconds) * roundWaitToSeconds);

function describeWait({ ready, total, secondsLeft }: WaitProgress): string {
  return secondsLeft > 0
    ? translate("start.wait.remaining", { ready, total, seconds: roundUp(secondsLeft) })
    : translate("start.wait.almost", { ready, total });
}

export function describeStart({ wait, secondsUntilMacedonian, isPreparing, serverDown }: StartState): PanelView | null {
  const problem = serverDown ? translate("error.serverDown") : null;
  if (wait) {
    return {
      kind: "choice", title: translate("start.wait.title"), note: problem ?? describeWait(wait),
      offersWaiting: !wait.isWaitChosen,
    };
  }
  if (secondsUntilMacedonian !== null) {
    const title = translate("start.english.title", { seconds: roundUp(secondsUntilMacedonian) });
    return { kind: "banner", title, note: problem ?? translate("start.english.note"), offersWaiting: false };
  }
  if (isPreparing) return { kind: "banner", title: translate("start.preparing"), note: "", offersWaiting: false };
  return null;
}
