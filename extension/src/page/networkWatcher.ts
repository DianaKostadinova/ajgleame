// Watches what the page itself requests, without changing any request or answer.

export interface NetworkObserver {
  onRequest?(url: string): void;
  /** Return true to be given the text of this address's answer. */
  wantsAnswer?(url: string): boolean;
  onAnswer?(url: string, text: string): void;
}

const LARGEST_SUBTITLE_BYTES = 5_000_000;
/** "<" (XML), "W" (WEBVTT) and the first byte of a UTF-8 byte order mark. */
const TEXT_FIRST_BYTES = [0x3c, 0x57, 0xef];

/** The answer as text, or null for video, audio and other binary data. */
function textOf(request: XMLHttpRequest): string | null {
  if (request.responseType === "" || request.responseType === "text") return request.responseText;
  if (request.responseType !== "arraybuffer") return null;
  const data = request.response as ArrayBuffer | null;
  if (!data?.byteLength || data.byteLength >= LARGEST_SUBTITLE_BYTES) return null;
  return TEXT_FIRST_BYTES.includes(new Uint8Array(data, 0, 1)[0]!) ? new TextDecoder().decode(data) : null;
}

const addressOf = (input: RequestInfo | URL): string => (input instanceof Request ? input.url : String(input));

function watchFetch(observer: NetworkObserver): typeof window.fetch {
  const originalFetch = window.fetch;
  window.fetch = function (this: unknown, ...request) {
    const url = addressOf(request[0]);
    observer.onRequest?.(url);
    const answer = originalFetch.apply(this as Window, request);
    if (observer.wantsAnswer?.(url)) {
      answer.then((r) => r.clone().text()).then((text) => observer.onAnswer?.(url, text)).catch(() => {});
    }
    return answer;
  };
  return originalFetch.bind(window);
}

function watchXhr(observer: NetworkObserver): void {
  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...request: unknown[]) {
    const url = String(request[1]);
    observer.onRequest?.(url);
    if (observer.onAnswer) {
      this.addEventListener("load", () => {
        const text = textOf(this);
        if (text) observer.onAnswer?.(url, text);
      });
    }
    return originalOpen.apply(this, request as Parameters<typeof originalOpen>);
  } as typeof originalOpen;
}

/** Starts watching and returns the page's original fetch, for requests of our own. */
export function watchNetwork(observer: NetworkObserver): typeof window.fetch {
  watchXhr(observer);
  return watchFetch(observer);
}
