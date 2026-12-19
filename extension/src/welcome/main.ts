// The page that opens after installing: how to use it, and whether the server answers.
import { settings } from "../config/settings";
import { localizePage } from "../i18n/localizePage";
import { translate } from "../i18n/translate";
import { callApi } from "../shared/backgroundMessages";
import { getElement, showMessage } from "../shared/dom";
import type { Health } from "../shared/types";

async function showServerState(): Promise<void> {
  const badge = getElement("server", HTMLSpanElement);
  try {
    const { models } = await callApi<Health>("GET", "/health");
    if (models === "ready") showMessage(badge, translate("welcome.server.ready"), "ok");
    else showMessage(badge, translate("welcome.server.loading"));
  } catch {
    showMessage(badge, translate("welcome.server.down"), "bad");
  }
}

localizePage();
getElement("try-it", HTMLAnchorElement).href = settings.links.tryItVideo;
void showServerState();
