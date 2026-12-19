import { fitTextToPlayer, setText, showOnPlayer } from "./playerLayer";

const TEXT_SHARE = 0.042;
const SMALLEST_TEXT = 15;
const LARGEST_TEXT = 34;
const HIDE_SITE_CAPTIONS = "aj-hides-site-captions"; // see content.css

/** Our Macedonian subtitles over the video, in place of the site's own. */
export class SubtitleOverlay {
  private readonly box = document.createElement("div");

  constructor() {
    this.box.id = "aj-subtitles";
  }

  show(player: HTMLElement, text: string): void {
    showOnPlayer(this.box, player);
    fitTextToPlayer(this.box, player, TEXT_SHARE, SMALLEST_TEXT, LARGEST_TEXT);
    setText(this.box, text);
  }

  hide(): void {
    this.box.hidden = true;
  }

  /** Hides the site's captions while ours show, so that the two do not overlap. */
  replaceSiteCaptions(replace: boolean): void {
    document.documentElement.classList.toggle(HIDE_SITE_CAPTIONS, replace);
  }

  remove(): void {
    this.box.remove();
    this.replaceSiteCaptions(false);
  }
}
