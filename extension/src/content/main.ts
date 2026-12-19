// Runs on Netflix and YouTube: starts the dubbing and passes on the viewer's settings.
import { settings } from "../config/settings";
import { translate } from "../i18n/translate";
import type { TabReply, TabRequest } from "../shared/tabMessages";
import type { StoredSettings } from "../shared/types";
import { DubbingController } from "./dubbingController";
import { NetflixSite } from "./site/netflixSite";
import { YouTubeSite } from "./site/youtubeSite";

declare global {
  interface Window { ajContentScriptRuns?: boolean }
}

type SettingChanges = { [K in keyof StoredSettings]?: { newValue?: StoredSettings[K] } };

/** After an update, this old copy stays in open tabs but can no longer reach the extension. */
function isExtensionReachable(): boolean {
  try { return Boolean(chrome.runtime.id); } catch { return false; }
}

async function applySavedSettings(controller: DubbingController): Promise<void> {
  const saved = await chrome.storage.local.get<StoredSettings>(["enabled", "voice", "subs"]);
  controller.showsSubtitles = saved.subs !== false;
  controller.setVoice(saved.voice ?? "");
  controller.setEnabled(saved.enabled !== false);
}

function applyChangedSettings(controller: DubbingController, changes: SettingChanges): void {
  if (changes.subs) controller.showsSubtitles = changes.subs.newValue !== false;
  if (changes.enabled) controller.setEnabled(changes.enabled.newValue !== false);
  if (changes.voice) controller.setVoice(changes.voice.newValue ?? "");
  if (changes.server || changes.key) controller.restart();
}

function answerPopup(controller: DubbingController, request: TabRequest): TabReply {
  if (request.type === "get-status") return { ok: true, status: controller.describe() };
  const isUsed = controller.useSubtitles({ cues: request.cues, label: request.name });
  return isUsed ? { ok: true } : { ok: false, error: translate("error.openVideoFirst") };
}

function start(): void {
  const site = location.hostname.endsWith("netflix.com") ? new NetflixSite() : new YouTubeSite();
  const controller = new DubbingController(site, () => {
    if (isExtensionReachable()) void chrome.storage.local.set({ enabled: !controller.enabled });
  });

  const timer = setInterval(() => {
    if (isExtensionReachable()) return controller.tick();
    clearInterval(timer);
    controller.remove();
    window.ajContentScriptRuns = false;
  }, settings.playback.tickMs);

  void applySavedSettings(controller);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local") applyChangedSettings(controller, changes as SettingChanges);
  });
  chrome.runtime.onMessage.addListener((request: TabRequest, _sender, sendResponse) => {
    sendResponse(answerPopup(controller, request));
  });
}

if (!window.ajContentScriptRuns) {
  window.ajContentScriptRuns = true;
  start();
}
