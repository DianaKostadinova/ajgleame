// Netflix downloads a subtitle file only for the track that is selected. So we select English, keep
// the file the player downloads for it, and put the viewer's own choice back.
import { settings } from "../config/settings";
import { retryUntilFound } from "../shared/timing";
import { tellContentScript } from "./events";
import { chooseTrack, findNetflixPlayer, trackKey, type NetflixPlayer, type NetflixTrack } from "./netflixPlayer";
import type { NetworkObserver } from "./networkWatcher";

interface DownloadedFile {
  titleId: string;
  key: string;
  text: string;
}

const { netflixAttemptDelayMs, netflixDownloadAttempts, netflixFilesKept, netflixPlayerAttempts } = settings.subtitleSearch;
const SHORTEST_FILE = 30;

const files: DownloadedFile[] = [];
const currentTitleId = (): string => location.pathname.match(/^\/watch\/(\d+)/)?.[1] ?? "";

function isSubtitleFile(text: string): boolean {
  return text.length >= SHORTEST_FILE && (text.startsWith("WEBVTT") || /<tt[\s>]/.test(text.slice(0, 400)));
}

function selectedTrack(): NetflixTrack | null {
  try { return findNetflixPlayer()?.getTimedTextTrack() ?? null; } catch { return null; }
}

/** Keeps every subtitle file the player downloads, with the track that was selected at the time. */
export const netflixObserver: NetworkObserver = {
  wantsAnswer: (url) => /nflxvideo\.net|\/timedtext|\?o=/.test(url),
  onAnswer(_url, text) {
    if (!isSubtitleFile(text)) return;
    files.push({ titleId: currentTitleId(), key: trackKey(selectedTrack()), text });
    if (files.length > netflixFilesKept) files.shift();
    tellContentScript({ event: "netflix-file", text });
  },
};

async function waitForPlayer(): Promise<NetflixPlayer> {
  const player = await retryUntilFound(() => {
    const candidate = findNetflixPlayer();
    return candidate?.getTimedTextTrackList?.().length ? candidate : null;
  }, netflixPlayerAttempts, netflixAttemptDelayMs);
  if (!player) throw new Error("Netflix player not found");
  return player;
}

/** Selects a track just long enough for the player to download its file. */
async function downloadTrack(player: NetflixPlayer, track: NetflixTrack, titleId: string): Promise<string> {
  const key = trackKey(track);
  const existing = files.find((file) => file.key === key && file.titleId === titleId);
  if (existing) return existing.text;

  const earlierFiles = new Set(files);
  const viewersTrack = player.getTimedTextTrack();
  player.setTimedTextTrack(track);
  const file = await retryUntilFound(
    () => files.find((candidate) => candidate.key === key && !earlierFiles.has(candidate)),
    netflixDownloadAttempts, netflixAttemptDelayMs);
  if (viewersTrack && trackKey(viewersTrack) !== key) selectQuietly(player, viewersTrack);
  if (!file) throw new Error("Netflix did not download the subtitles");
  return file.text;
}

/** Putting the viewer's choice back must not cost us the file we already have. */
function selectQuietly(player: NetflixPlayer, track: NetflixTrack): void {
  try { player.setTimedTextTrack(track); } catch { /* the player is gone */ }
}

export async function getNetflixSubtitles(titleId: string): Promise<{ text: string; label: string }> {
  const player = await waitForPlayer();
  const track = chooseTrack(player.getTimedTextTrackList());
  if (!track) throw new Error("this title has no subtitles");
  const label = track.displayName + (track.trackType === "ASSISTIVE" ? " CC" : "");
  return { text: await downloadTrack(player, track, titleId), label };
}
