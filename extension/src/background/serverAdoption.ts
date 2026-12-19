// The server's link changes when its tunnel restarts, and an installed extension would keep calling
// the old one. When someone opens our website at its new link, the extension switches to it.
import { settings } from "../config/settings";
import type { ServerAdoption } from "../shared/backgroundMessages";
import type { ExtensionConfig } from "../shared/types";
import { getConfig } from "./config";
import { matchesSite } from "./sitePattern";
import { findNewerVersion } from "./version";

async function isOurKindOfServer(server: string): Promise<boolean> {
  const health = await fetch(`${server}/health`).then((r) => r.json()).catch(() => null);
  return Boolean(health) && "models" in health;
}

async function acceptsKey(server: string, key: string): Promise<boolean> {
  const response = await fetch(`${server}/voices`, { headers: key ? { "X-AJ-Key": key } : {} }).catch(() => null);
  return response?.ok ?? false;
}

/**
 * Anyone can put a page on the tunnel's domain and pretend to be us. So the page must already know
 * our demo key, and its server must accept that key and refuse requests without one.
 */
async function canTrust(server: string, pageKey: string, config: ExtensionConfig): Promise<boolean> {
  if (!settings.server.allowedSites.some((pattern) => matchesSite(server, pattern))) return false;
  if (!pageKey || ![config.key, config.packaged.key].includes(pageKey)) return false;
  return (await isOurKindOfServer(server)) && (await acceptsKey(server, pageKey)) && !(await acceptsKey(server, ""));
}

/** Switches to the website's server if it is really ours, and looks for a newer extension there. */
export async function adoptServer(server: string, pageKey: string): Promise<ServerAdoption> {
  const config = await getConfig();
  if (!(await canTrust(server, pageKey, config))) return {};

  const changed = server !== config.server || pageKey !== config.key;
  if (changed) {
    // Store only what differs from config.json, so a newer download's address still wins.
    await chrome.storage.local.set({
      server: server === config.packaged.server ? "" : server,
      key: pageKey === config.packaged.key ? "" : pageKey,
    });
  }
  return { changed, newerVersion: await findNewerVersion(server) };
}
