// Loading a subtitle file by hand, for a video that has none.
import { translate } from "../i18n/translate";
import { getElement } from "../shared/dom";
import { errorMessage } from "../shared/errors";
import { askOpenTab } from "../shared/tabMessages";
import { parseSubtitles } from "../subtitles/parseSubtitles";
import { showStatus } from "./statusLine";

const fileField = getElement("file", HTMLInputElement);

async function sendToOpenTab(file: File): Promise<void> {
  const cues = parseSubtitles(await file.text());
  if (!cues.length) throw new Error(translate("popup.file.empty"));
  const reply = await askOpenTab({ type: "use-subtitles", cues, name: file.name }).catch(() => undefined);
  if (!reply) throw new Error(translate("popup.file.noVideo"));
  if (!reply.ok) throw new Error(reply.error);
  showStatus(translate("popup.file.loaded", { count: cues.length, name: file.name }), "ok");
}

export function startSubtitleFile(): void {
  fileField.onchange = () => {
    const file = fileField.files?.[0];
    if (!file) return;
    sendToOpenTab(file).catch((error) => showStatus(translate("popup.file.error", { error: errorMessage(error) }), "bad"));
  };
}
