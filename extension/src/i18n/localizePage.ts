// Fills a page's texts from the translation file. In the HTML:
//   data-text="key"   the element's text        data-html="key"  text with <b> or <span> in it
//   data-title="key"  the hint on hover
import { settings } from "../config/settings";
import { translate, type TextKey } from "./translate";

function forEachWith(name: string, apply: (element: HTMLElement, key: TextKey) => void): void {
  for (const element of document.querySelectorAll<HTMLElement>(`[data-${name}]`)) {
    apply(element, element.dataset[name] as TextKey);
  }
}

export function localizePage(): void {
  document.documentElement.lang = settings.language;
  forEachWith("text", (element, key) => { element.textContent = translate(key); });
  forEachWith("title", (element, key) => { element.title = translate(key); });
  // Safe: these texts come from our own file, never from a page or a server.
  forEachWith("html", (element, key) => { element.innerHTML = translate(key); });
}
