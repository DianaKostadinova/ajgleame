import { settings } from "../config/settings";
import type { ExtensionConfig, ServerAddress, StoredSettings } from "../shared/types";

const withoutTrailingSlash = (url: string): string => url.replace(/\/+$/, "");

let packagedAddress: Promise<ServerAddress> | null = null;

/** The server and key in config.json, which the deploy script writes into the download. */
async function readPackagedAddress(): Promise<ServerAddress> {
  const file: Partial<ServerAddress> = await fetch(chrome.runtime.getURL("config.json"))
    .then((response) => (response.ok ? response.json() : {}))
    .catch(() => ({}));
  return { server: file.server || settings.server.defaultUrl, key: file.key || "" };
}

/** The server to use: the viewer's own choice in the popup wins over the packaged one. */
export async function getConfig(): Promise<ExtensionConfig> {
  packagedAddress ??= readPackagedAddress();
  const packaged = await packagedAddress;
  const stored = await chrome.storage.local.get<StoredSettings>(["server", "key", "voice", "enabled"]);
  return {
    packaged,
    server: withoutTrailingSlash(stored.server || packaged.server),
    key: stored.key || packaged.key,
    voice: stored.voice ?? "",
    enabled: stored.enabled !== false,
  };
}
