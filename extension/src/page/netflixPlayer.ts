// The parts of Netflix's own player API we use. It is not documented: checked on netflix.com, Dec 2026.

export interface NetflixTrack {
  bcp47?: string;
  trackType: string;
  displayName: string;
  isNoneTrack?: boolean;
  isForcedNarrative?: boolean;
}

export interface NetflixPlayer {
  getTimedTextTrackList(): NetflixTrack[];
  getTimedTextTrack(): NetflixTrack | null;
  setTimedTextTrack(track: NetflixTrack): void;
}

/** The player showing the episode, or null while the page is still starting it. */
export function findNetflixPlayer(): NetflixPlayer | null {
  try {
    const { videoPlayer } = (window as any).netflix.appContext.state.playerApp.getAPI();
    const sessions: string[] = videoPlayer.getAllPlayerSessionIds();
    const session = sessions.find((id) => id.includes("watch")) ?? sessions[0];
    return session ? videoPlayer.getVideoPlayerBySessionId(session) : null;
  } catch {
    return null;
  }
}

export const trackKey = (track: NetflixTrack | null | undefined): string =>
  track ? `${track.bcp47}:${track.trackType}` : "";

const rank = (track: NetflixTrack): number =>
  (/^en/i.test(track.bcp47 ?? "") ? 0 : 10) + (track.trackType === "PRIMARY" ? 0 : 1);

/** English if there is any, and the ordinary track rather than the one for the hard of hearing. */
export function chooseTrack(tracks: NetflixTrack[]): NetflixTrack | undefined {
  return tracks.filter((track) => !track.isNoneTrack && !track.isForcedNarrative).sort((a, b) => rank(a) - rank(b))[0];
}
