import { translate } from "../../i18n/translate";
import { fitTextToPlayer, keepClicksFromPlayer, setText, showOnPlayer } from "./playerLayer";
import type { PanelView } from "./startPanelView";

const TEXT_SHARE = 0.034;
const SMALLEST_TEXT = 14;
const LARGEST_TEXT = 26;

export interface StartPanelActions {
  onWait(): void;
  onStartInEnglish(): void;
}

function makeButton(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    onClick();
  });
  return button;
}

/** The panel at the start of a video: wait for Macedonian, or start in English. */
export class StartPanel {
  private readonly panel = document.createElement("div");
  private readonly title = document.createElement("div");
  private readonly note = document.createElement("div");
  private readonly choices = document.createElement("div");
  private readonly waitButton: HTMLButtonElement;

  constructor({ onWait, onStartInEnglish }: StartPanelActions) {
    this.panel.id = "aj-start-panel";
    this.panel.setAttribute("role", "status");
    this.title.className = "aj-title";
    this.note.className = "aj-note";
    this.choices.className = "aj-choices";
    this.waitButton = makeButton(translate("start.wait.button"), "aj-recommended", onWait);
    this.choices.append(this.waitButton, makeButton(translate("start.english.button"), "aj-other", onStartInEnglish));
    this.panel.append(this.title, this.note, this.choices);
    keepClicksFromPlayer(this.panel);
  }

  show(player: HTMLElement, { kind, title, note, offersWaiting }: PanelView): void {
    showOnPlayer(this.panel, player);
    fitTextToPlayer(this.panel, player, TEXT_SHARE, SMALLEST_TEXT, LARGEST_TEXT);
    this.panel.className = `aj-${kind}`;
    setText(this.title, title);
    setText(this.note, note);
    this.waitButton.hidden = !offersWaiting;
  }

  hide(): void {
    this.panel.hidden = true;
  }

  remove(): void {
    this.panel.remove();
  }
}
