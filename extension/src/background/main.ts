import type { BackgroundMessages, MessageType, Reply } from "../shared/backgroundMessages";
import { errorMessage, ServerError } from "../shared/errors";
import { getConfig } from "./config";
import { adoptServer } from "./serverAdoption";
import { callServer } from "./serverApi";
import { findNewerVersion } from "./version";

type Handlers = {
  [T in MessageType]: (request: BackgroundMessages[T]["request"]) => Promise<BackgroundMessages[T]["answer"]>;
};

const handlers: Handlers = {
  "get-config": getConfig,
  "call-api": callServer,
  "adopt-server": ({ server, key }) => adoptServer(server, key),
  "find-newer-version": async () => findNewerVersion((await getConfig()).server),
};

async function answer(message: { type: MessageType }): Promise<Reply<unknown>> {
  try {
    const handle = handlers[message.type] as ((request: unknown) => Promise<unknown>) | undefined;
    if (!handle) throw new Error(`unknown message ${message.type}`);
    return { ok: true, data: await handle(message) };
  } catch (error) {
    return { ok: false, error: errorMessage(error), status: error instanceof ServerError ? error.status : undefined };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  void answer(message).then(sendResponse);
  return true; // tells Chrome the answer comes later
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") void chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
});
