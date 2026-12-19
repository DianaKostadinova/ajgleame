/** One subtitle line. Times are seconds from the start of the video. */
export interface Cue {
  id: string;
  start: number;
  end: number;
  text: string;
}

export interface Progress {
  done: number;
  total: number;
  failed?: number;
  /** The next minutes are ready; the server dubs the rest as the video plays. */
  ahead?: boolean;
}

export interface Voice {
  id: string;
  name?: string;
}

export interface Health {
  models: "loading" | "ready" | "error";
  fake?: boolean;
}

/** What the viewer chose in the popup, as kept in chrome.storage. */
export interface StoredSettings {
  server?: string;
  key?: string;
  voice?: string;
  enabled?: boolean;
  subs?: boolean;
}

export interface ServerAddress {
  server: string;
  key: string;
}

export interface ExtensionConfig extends ServerAddress {
  /** The address that came with the download, before the viewer's own changes. */
  packaged: ServerAddress;
  voice: string;
  enabled: boolean;
}
