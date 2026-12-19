// Runs inside Netflix's and YouTube's own page, where their players can be reached.
import { errorMessage } from "../shared/errors";
import type { PageAnswer, PageCommand, PageCommands, PageRequest } from "../shared/pageMessages";
import { getNetflixSubtitles, netflixObserver } from "./netflixSubtitles";
import { watchNetwork } from "./networkWatcher";
import { getYouTubeCaptions, youtubeObserver } from "./youtubeCaptions";
import { listYouTubeTracks } from "./youtubePlayer";

type Handlers = {
  [C in PageCommand]: (payload: PageCommands[C]["request"]) => Promise<PageCommands[C]["answer"]>;
};

declare global {
  interface Window { ajPageScriptRuns?: boolean }
}

async function answer(request: PageRequest, handlers: Handlers): Promise<PageAnswer> {
  const base = { channel: "aj-answer", id: request.id } as const;
  try {
    const handle = handlers[request.command] as (payload: unknown) => Promise<unknown>;
    return { ...base, ok: true, data: await handle(request.payload) };
  } catch (error) {
    return { ...base, ok: false, error: errorMessage(error) };
  }
}

function start(): void {
  const isNetflix = location.hostname.endsWith("netflix.com");
  const originalFetch = watchNetwork(isNetflix ? netflixObserver : youtubeObserver);
  const handlers: Handlers = {
    "netflix-subtitles": ({ titleId }) => getNetflixSubtitles(titleId),
    "youtube-tracks": async () => listYouTubeTracks(),
    "youtube-captions": ({ videoId, track }) => getYouTubeCaptions(videoId, track, originalFetch),
  };
  window.addEventListener("message", (event: MessageEvent<PageRequest | undefined>) => {
    if (event.source !== window || event.data?.channel !== "aj-request") return;
    void answer(event.data, handlers).then((reply) => window.postMessage(reply, location.origin));
  });
}

if (!window.ajPageScriptRuns) {
  window.ajPageScriptRuns = true;
  start();
}
