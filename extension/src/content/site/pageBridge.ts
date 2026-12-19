// Talks to our page script (src/page), which can reach the site's own player.
import { settings } from "../../config/settings";
import type { PageAnswer, PageCommand, PageCommands, PageEvent, PageRequest } from "../../shared/pageMessages";

type Listener = (event: PageEvent) => void;

const waiting = new Map<string, (answer: PageAnswer) => void>();
const listeners: Listener[] = [];
let lastId = 0;

window.addEventListener("message", ({ source, data }: MessageEvent<PageAnswer | PageEvent | undefined>) => {
  if (source !== window || !data) return;
  if (data.channel === "aj-answer") waiting.get(data.id)?.(data);
  else if (data.channel === "aj-event") listeners.forEach((listener) => listener(data));
});

export function onPageEvent(listener: Listener): void {
  listeners.push(listener);
}

/** Asks the page script for something. Throws when it fails or does not answer in time. */
export function askPage<C extends PageCommand>(
  command: C, payload: PageCommands[C]["request"], timeoutMs = settings.subtitleSearch.pageReplyTimeoutMs,
): Promise<PageCommands[C]["answer"]> {
  const id = `aj${++lastId}`;
  return new Promise<PageCommands[C]["answer"]>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${command} timed out`)), timeoutMs);
    waiting.set(id, (answer) => {
      clearTimeout(timer);
      if (answer.ok) resolve(answer.data as PageCommands[C]["answer"]);
      else reject(new Error(answer.error));
    });
    const request: PageRequest = { channel: "aj-request", id, command, payload };
    window.postMessage(request, location.origin);
  }).finally(() => waiting.delete(id));
}
