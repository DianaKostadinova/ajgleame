import { settings } from "../config/settings";
import { translate } from "../i18n/translate";
import { askBackground } from "../shared/backgroundMessages";
import { getElement } from "../shared/dom";

/** Says so when the server has a newer extension, with a link to download it. */
export async function showUpdateNotice(): Promise<void> {
  const version = await askBackground("find-newer-version", {});
  if (!version) return;
  const { server, key } = await askBackground("get-config", {});
  const link = document.createElement("a");
  link.href = `${server}/?key=${encodeURIComponent(key)}${settings.links.installSection}`;
  link.target = "_blank";
  link.textContent = translate("popup.update.link");
  getElement("update", HTMLDivElement).append(
    translate("popup.update.before", { version }), link, translate("popup.update.after"));
}
