// The server's API, as the content script uses it.
import { settings } from "../../config/settings";
import { callApi } from "../../shared/backgroundMessages";
import type { Cue, Progress, Voice } from "../../shared/types";

export interface NewSession {
  source: string;
  titleId: string;
  voice: string;
  cues: Cue[];
  /** Where the viewer is, in seconds: the server starts dubbing there. */
  playhead: number;
}

export interface DubbedLine {
  text: string;
  /** Base64 WAV, or null when there is nothing to say ([MUSIC]). */
  wav: string | null;
}

const sessionPath = (sessionId: string): string => `/sessions/${encodeURIComponent(sessionId)}`;

export const dubbingServer = {
  createSession({ source, titleId, voice, cues, playhead }: NewSession): Promise<{ session: string; cached: number }> {
    return callApi("POST", "/sessions", {
      source, title_id: titleId, lang: settings.session.language, voice, cues, at: playhead,
    });
  },

  async firstVoice(): Promise<string> {
    const voices = await callApi<Voice[]>("GET", "/voices");
    return voices[0]?.id ?? "";
  },

  getProgress(sessionId: string): Promise<Progress> {
    return callApi("GET", `${sessionPath(sessionId)}/progress`);
  },

  /** Waits until the line is dubbed. */
  getLine(sessionId: string, cueId: string, playhead: number): Promise<DubbedLine> {
    return callApi("GET", `${sessionPath(sessionId)}/cues/${encodeURIComponent(cueId)}?at=${playhead.toFixed(2)}`);
  },
};

export type DubbingServer = typeof dubbingServer;
