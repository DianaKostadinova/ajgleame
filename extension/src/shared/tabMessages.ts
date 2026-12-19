// The messages the popup sends to the content script in the open tab.
import type { Cue, Progress } from "./types";

export interface TabStatus {
  siteName: string;
  hasVideo: boolean;
  enabled: boolean;
  status: string;
  isProblem: boolean;
  serverDown: boolean;
  progress: Progress | null;
}

export type TabRequest =
  | { type: "get-status" }
  | { type: "use-subtitles"; cues: Cue[]; name: string };

export type TabReply = { ok: true; status?: TabStatus } | { ok: false; error: string };

export async function askOpenTab(request: TabRequest): Promise<TabReply | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return undefined;
  return chrome.tabs.sendMessage(tab.id, request);
}
