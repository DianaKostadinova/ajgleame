// Runs on our own website: connects the extension to the server the page came from.
import { settings } from "../config/settings";
import { translate } from "../i18n/translate";
import { askBackground } from "../shared/backgroundMessages";
import { showNotice } from "./notice";

/** The demo key, from the page's own address or from any link on it that carries one. */
function findKey(): string {
  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href*='key=']"), (link) => link.href);
  for (const address of [location.href, ...links]) {
    const url = URL.canParse(address) ? new URL(address) : null;
    const key = url?.origin === location.origin ? url.searchParams.get("key") : null;
    if (key) return key;
  }
  return "";
}

async function connectToThisServer(): Promise<void> {
  const result = await askBackground("adopt-server", { server: location.origin, key: findKey() });
  if (result.newerVersion) {
    showNotice(translate("website.update", { version: result.newerVersion }), settings.ui.websiteUpdateNoticeMs,
      settings.links.installSection);
  } else if (result.changed) {
    showNotice(translate("website.connected"), settings.ui.websiteNoticeMs);
  }
}

// The page adds the key to its links while loading, so look a moment later.
function startSoon(): void {
  setTimeout(() => void connectToThisServer().catch(() => {}), settings.ui.websiteCheckDelayMs);
}

if (document.readyState === "complete") startSoon();
else window.addEventListener("load", startSoon);
