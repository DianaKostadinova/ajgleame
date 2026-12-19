import type { ButtonView } from "./buttonView";
import { keepClicksFromPlayer, setText, showOnPlayer } from "./playerLayer";

/** The AJ button in the corner of the player: shows what is happening, and turns dubbing on or off. */
export class DubButton {
  private readonly button = document.createElement("button");

  constructor(onClick: () => void) {
    this.button.id = "aj-button";
    this.button.type = "button";
    keepClicksFromPlayer(this.button);
    this.button.addEventListener("click", (event) => {
      event.preventDefault();
      onClick();
    });
  }

  show(player: HTMLElement, { text, hint, look }: ButtonView): void {
    showOnPlayer(this.button, player);
    setText(this.button, text);
    if (this.button.title !== hint) this.button.title = hint;
    if (this.button.dataset.look !== look) this.button.dataset.look = look;
  }

  remove(): void {
    this.button.remove();
  }
}
