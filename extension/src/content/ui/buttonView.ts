// What the AJ button says. No page elements here, so every case can be tested.
import { settings } from "../../config/settings";
import { translate } from "../../i18n/translate";
import type { Progress } from "../../shared/types";
import type { SessionStatus } from "../session/dubbingSession";

const { longDelaySeconds, noticeableDelaySeconds } = settings.ui;
const DOT_MS = 500;
const MOST_DOTS = 3;

export interface ButtonState {
  enabled: boolean;
  status: SessionStatus;
  serverDown: boolean;
  progress: Progress | null;
  secondsWithoutProgress: number;
  subtitleLabel: string;
}

export interface ButtonView {
  text: string;
  hint: string;
  look: "on" | "off" | "problem";
}

const movingDots = (now: number): string => ".".repeat(1 + (Math.floor(now / DOT_MS) % MOST_DOTS));

function describeProgress(progress: Progress, waitedSeconds: number, now: number): { text: string; hint?: string } {
  const { done, total, ahead } = progress;
  if (done >= total || ahead) return { text: translate("button.synced") };
  if (waitedSeconds <= noticeableDelaySeconds) return { text: translate("button.progress", { done, total }) };
  const key = waitedSeconds > longDelaySeconds ? "button.stillWorking" : "button.preparing";
  return { text: translate(key, { dots: movingDots(now), done, total }), hint: translate("button.hint.working") };
}

function describeState(state: ButtonState, now: number): { text: string; hint?: string } {
  const { enabled, status, serverDown, progress } = state;
  if (!enabled) return { text: translate("button.off") };
  if (status.isProblem) return { text: translate("button.problem"), hint: status.text };
  if (status.text) return { text: translate("button.status", { status: status.text }), hint: status.text };
  if (serverDown) return { text: translate("button.serverDown"), hint: translate("error.serverDown") };
  if (progress) return describeProgress(progress, state.secondsWithoutProgress, now);
  return { text: translate("button.name") };
}

export function describeButton(state: ButtonState, now = Date.now()): ButtonView {
  const { text, hint } = describeState(state, now);
  const subtitles = state.subtitleLabel && translate("button.hint.subtitles", { label: state.subtitleLabel });
  const look = !state.enabled ? "off" : state.status.isProblem ? "problem" : "on";
  return { text, look, hint: [hint ?? subtitles, translate("button.hint.toggle")].filter(Boolean).join("\n") };
}
