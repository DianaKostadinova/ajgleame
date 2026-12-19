/** An element that must be in the page's HTML. `type` gives it its right TypeScript type. */
export function getElement<T extends HTMLElement>(id: string, type: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`no ${type.name} #${id} in the page`);
  return element;
}

export type Tone = "ok" | "bad" | "";

export function showMessage(element: HTMLElement, text: string, tone: Tone = ""): void {
  element.textContent = text;
  element.className = tone;
}
