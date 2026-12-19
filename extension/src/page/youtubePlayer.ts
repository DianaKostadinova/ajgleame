// The parts of YouTube's own player API we use. It is not documented: checked on youtube.com, Dec 2026.
import type { CaptionTrack } from "../shared/pageMessages";

interface YouTubeTrack {
  languageCode: string;
  kind?: string;
  baseUrl: string;
  name?: { simpleText?: string; runs?: { text: string }[] };
}

interface PlayerResponse {
  videoDetails?: { videoId?: string };
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: YouTubeTrack[] } };
}

interface YouTubePlayer extends HTMLElement {
  getPlayerResponse?(): PlayerResponse;
  getOption(module: string, option: string): { languageCode?: string } | null;
  setOption(module: string, option: string, value: unknown): void;
  isSubtitlesOn?(): boolean;
  loadModule?(name: string): void;
  unloadModule?(name: string): void;
}

const findPlayer = (): YouTubePlayer | null => document.getElementById("movie_player") as YouTubePlayer | null;

function playerResponse(): PlayerResponse | undefined {
  try {
    const response = findPlayer()?.getPlayerResponse?.();
    if (response) return response;
  } catch { /* the player is still starting: use what came with the page */ }
  return (window as any).ytInitialPlayerResponse;
}

const trackName = ({ name, languageCode }: YouTubeTrack): string =>
  name?.simpleText || name?.runs?.map((run) => run.text).join("") || languageCode;

export function listYouTubeTracks(): { videoId: string | undefined; tracks: CaptionTrack[] } {
  const response = playerResponse();
  const tracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  return {
    videoId: response?.videoDetails?.videoId,
    tracks: tracks.map((track) => ({
      lang: track.languageCode, kind: track.kind ?? "", name: trackName(track), baseUrl: track.baseUrl,
    })),
  };
}

/** The track the viewer is watching with, or null when captions are off. */
function viewersTrack(player: YouTubePlayer): { languageCode?: string } | null {
  try {
    const track = player.getOption("captions", "track");
    // getOption keeps the last track even after captions are turned off.
    const isOn = player.isSubtitlesOn ? player.isSubtitlesOn() : Boolean(track?.languageCode);
    return isOn ? track : null;
  } catch {
    return null;
  }
}

/** Turns captions on while `task` runs, then puts the viewer's own choice back. */
export async function withCaptionsOn(language: string, task: () => Promise<unknown>): Promise<void> {
  const player = findPlayer();
  if (!player) { // the page is still loading: the player may ask for captions by itself
    await task();
    return;
  }
  const before = viewersTrack(player);
  try {
    player.loadModule?.("captions");
    player.setOption("captions", "track", { languageCode: language });
  } catch { /* the task finds out by itself that nothing came */ }
  await task();
  try {
    if (before) player.setOption("captions", "track", before);
    else player.unloadModule?.("captions");
  } catch { /* the player is gone: nothing to put back */ }
}
