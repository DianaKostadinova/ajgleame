const MOUSE_EVENTS = ["mousedown", "mouseup", "pointerdown", "pointerup", "click", "dblclick"];

/** Puts an element on top of the player. Sites rebuild their player, so this is repeated. */
export function showOnPlayer(element: HTMLElement, player: HTMLElement): void {
  if (element.parentElement !== player) {
    if (getComputedStyle(player).position === "static") player.style.position = "relative";
    player.append(element);
  }
  element.hidden = false;
}

/** Keeps clicks on our element from also pausing the video behind it. */
export function keepClicksFromPlayer(element: HTMLElement): void {
  for (const name of MOUSE_EVENTS) element.addEventListener(name, (event) => event.stopPropagation());
}

/** Text that grows with the player, between two limits in pixels. */
export function fitTextToPlayer(element: HTMLElement, player: HTMLElement, share: number, min: number, max: number): void {
  element.style.fontSize = `${Math.round(Math.max(min, Math.min(max, player.clientHeight * share)))}px`;
}

/** Changes the text only when it is different: these sites react to every change on the page. */
export function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
