// What the popup says about the open tab. No page elements here, so every case can be tested.
import { translate } from "../i18n/translate";
import type { Tone } from "../shared/dom";
import type { TabStatus } from "../shared/tabMessages";

export function describeTab(tab: TabStatus | undefined): { text: string; tone: Tone } {
  if (!tab) return { text: translate("popup.tab.noSite"), tone: "" };
  const { siteName: site, status, progress } = tab;
  if (!tab.hasVideo) return { text: translate("popup.tab.noVideo", { site }), tone: "" };
  if (!tab.enabled) return { text: translate("popup.tab.off", { site }), tone: "" };
  if (tab.serverDown) return { text: translate("error.serverDown"), tone: "bad" };
  if (tab.isProblem) return { text: status, tone: "bad" };
  if (status) return { text: translate("popup.tab.status", { site, status }), tone: "" };
  if (!progress) return { text: translate("popup.tab.noSite"), tone: "" };
  const { done, total } = progress;
  return { text: translate(done >= total ? "popup.tab.allReady" : "popup.tab.progress", { site, done, total }), tone: "ok" };
}
