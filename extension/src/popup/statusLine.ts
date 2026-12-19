import { getElement, showMessage, type Tone } from "../shared/dom";

const line = getElement("status", HTMLDivElement);

/** The line under the buttons: what the last action in the popup led to. */
export function showStatus(text: string, tone: Tone = ""): void {
  showMessage(line, text, tone);
}
