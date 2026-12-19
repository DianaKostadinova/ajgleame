// YouTube gives captions only to requests that carry its player's own token (`pot`). So we keep the
// address of the player's caption request and ask again with it, in the language we need.
import { settings } from "../config/settings";
import { translate } from "../i18n/translate";
import type { CaptionTrack } from "../shared/pageMessages";
import { retryUntilFound } from "../shared/timing";
import { tellContentScript } from "./events";
import type { NetworkObserver } from "./networkWatcher";
import { withCaptionsOn } from "./youtubePlayer";

const { youtubeTokenAttempts, youtubeTokenDelayMs } = settings.subtitleSearch;

let playersRequest: URL | null = null;

const requestFor = (videoId: string): URL | null =>
  playersRequest?.searchParams.get("v") === videoId ? playersRequest : null;

/** Remembers the player's latest caption request. */
export const youtubeObserver: NetworkObserver = {
  onRequest(address) {
    if (!URL.canParse(address, location.href)) return;
    const url = new URL(address, location.href);
    if (url.pathname !== "/api/timedtext" || !url.searchParams.get("pot")) return;
    const videoId = url.searchParams.get("v") ?? "";
    const isNewVideo = !requestFor(videoId);
    playersRequest = url;
    if (isNewVideo) tellContentScript({ event: "youtube-captions-available", videoId });
  },
};

function addressWithToken(request: URL, track: CaptionTrack): string {
  const url = new URL(request);
  url.searchParams.set("lang", track.lang);
  if (track.kind) url.searchParams.set("kind", track.kind);
  else url.searchParams.delete("kind");
  url.searchParams.delete("tlang");
  url.searchParams.set("fmt", "vtt");
  return url.toString();
}

/** The caption file of a track, as WebVTT. */
export async function getYouTubeCaptions(
  videoId: string, track: CaptionTrack, originalFetch: typeof window.fetch,
): Promise<string> {
  if (!requestFor(videoId)) {
    await withCaptionsOn(track.lang, () =>
      retryUntilFound(() => requestFor(videoId), youtubeTokenAttempts, youtubeTokenDelayMs));
  }
  const request = requestFor(videoId);
  const addresses = [request && addressWithToken(request, track), track.baseUrl && `${track.baseUrl}&fmt=vtt`];
  for (const address of addresses) {
    if (!address) continue;
    const response = await originalFetch(address, { credentials: "include" });
    const text = await response.text();
    if (response.ok && text.trim()) return text;
  }
  throw new Error(translate("error.youtubeGaveNothing"));
}
