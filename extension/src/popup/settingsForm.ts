// The settings at the top of the popup: server, key, voice, and the two switches.
import { translate } from "../i18n/translate";
import { askBackground, callApi } from "../shared/backgroundMessages";
import { getElement } from "../shared/dom";
import { errorMessage } from "../shared/errors";
import type { Health, StoredSettings, Voice } from "../shared/types";
import { showStatus } from "./statusLine";

const serverField = getElement("server", HTMLInputElement);
const keyField = getElement("key", HTMLInputElement);
const voiceField = getElement("voice", HTMLSelectElement);
const enabledBox = getElement("enabled", HTMLInputElement);
const subtitlesBox = getElement("subs", HTMLInputElement);

const save = (values: StoredSettings): Promise<void> => chrome.storage.local.set(values);

function fillVoices(voices: Voice[], selected: string): void {
  voiceField.replaceChildren(...voices.map(({ id, name }) => new Option(name || id, id)));
  if (voices.some((voice) => voice.id === selected)) voiceField.value = selected;
}

function describeHealth({ models, fake }: Health): string {
  return translate(models === "ready" ? "popup.server.ready" : "popup.server.loading") +
    (fake ? translate("popup.server.fake") : "");
}

/** Asks the server how it is and which voices it has. */
async function checkServer(selectedVoice: string): Promise<void> {
  showStatus(translate("popup.server.checking"));
  try {
    const [health, voices] = await Promise.all([callApi<Health>("GET", "/health"), callApi<Voice[]>("GET", "/voices")]);
    fillVoices(voices, selectedVoice);
    showStatus(describeHealth(health), health.models === "ready" ? "ok" : "");
  } catch (error) {
    voiceField.replaceChildren(new Option(translate("popup.voiceNone"), ""));
    showStatus(translate("popup.server.error", { error: errorMessage(error) }), "bad");
  }
}

async function loadForm(): Promise<void> {
  const config = await askBackground("get-config", {});
  const { subs } = await chrome.storage.local.get<StoredSettings>("subs");
  serverField.value = config.server;
  serverField.placeholder = config.packaged.server;
  keyField.value = config.key;
  keyField.placeholder = config.packaged.key ? translate("popup.keyFromConfig") : "";
  enabledBox.checked = config.enabled;
  subtitlesBox.checked = subs !== false;
  await checkServer(config.voice);
}

async function saveForm(): Promise<void> {
  const { packaged } = await askBackground("get-config", {});
  const server = serverField.value.trim().replace(/\/+$/, "");
  const key = keyField.value.trim();
  // Store only what differs from config.json, so a newer download's address still wins.
  await save({
    server: server === packaged.server ? "" : server,
    key: key === packaged.key ? "" : key,
    voice: voiceField.value,
  });
  await checkServer(voiceField.value);
}

async function resetForm(): Promise<void> {
  await save({ server: "", key: "" });
  await loadForm();
}

export function startSettingsForm(): void {
  const showError = (error: unknown): void => showStatus(errorMessage(error), "bad");
  getElement("save", HTMLButtonElement).onclick = () => void saveForm().catch(showError);
  getElement("reset", HTMLButtonElement).onclick = () => void resetForm().catch(showError);
  enabledBox.onchange = () => void save({ enabled: enabledBox.checked });
  subtitlesBox.onchange = () => void save({ subs: subtitlesBox.checked });
  voiceField.onchange = () => void save({ voice: voiceField.value });
  loadForm().catch(showError);
}
