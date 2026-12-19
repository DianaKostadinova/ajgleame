// Netflix's and YouTube's players can only be reached from the page's own JavaScript. Our page script
// runs there and the content script talks to it with window.postMessage, using these messages.

export interface CaptionTrack {
  lang: string;
  kind: string;
  name: string;
  baseUrl: string;
}

export interface PageCommands {
  "netflix-subtitles": { request: { titleId: string }; answer: { text: string; label: string } };
  "youtube-tracks": { request: object; answer: { videoId: string | undefined; tracks: CaptionTrack[] } };
  "youtube-captions": { request: { videoId: string; track: CaptionTrack }; answer: string };
}

export type PageCommand = keyof PageCommands;

export interface PageRequest {
  channel: "aj-request";
  id: string;
  command: PageCommand;
  payload: PageCommands[PageCommand]["request"];
}

export type PageAnswer = { channel: "aj-answer"; id: string } & ({ ok: true; data: unknown } | { ok: false; error: string });

/** Things the page script tells us without being asked. */
export type PageEvent =
  | { channel: "aj-event"; event: "netflix-file"; text: string }
  | { channel: "aj-event"; event: "youtube-captions-available"; videoId: string };
