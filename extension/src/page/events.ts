import type { PageEvent } from "../shared/pageMessages";

type WithoutChannel<T> = T extends unknown ? Omit<T, "channel"> : never;

export function tellContentScript(event: WithoutChannel<PageEvent>): void {
  window.postMessage({ channel: "aj-event", ...event }, location.origin);
}
