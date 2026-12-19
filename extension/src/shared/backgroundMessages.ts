// The messages other parts of the extension send to the background script. Request and answer types
// are in one table, so sender and receiver cannot disagree.
import { ServerError } from "./errors";
import type { ExtensionConfig } from "./types";

export interface ApiRequest {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
}

export interface ServerAdoption {
  changed?: boolean;
  newerVersion?: string | null;
}

export interface BackgroundMessages {
  "get-config": { request: object; answer: ExtensionConfig };
  "call-api": { request: ApiRequest; answer: unknown };
  "adopt-server": { request: { server: string; key: string }; answer: ServerAdoption };
  "find-newer-version": { request: object; answer: string | null };
}

export type MessageType = keyof BackgroundMessages;
export type Reply<T> = { ok: true; data: T } | { ok: false; error: string; status?: number };

/** Sends a message to the background script and returns its answer, or throws its error. */
export async function askBackground<T extends MessageType>(
  type: T, request: BackgroundMessages[T]["request"],
): Promise<BackgroundMessages[T]["answer"]> {
  const reply: Reply<BackgroundMessages[T]["answer"]> | undefined = await chrome.runtime.sendMessage({ type, ...request });
  if (!reply) throw new Error("no response from the extension");
  if (reply.ok) return reply.data;
  throw reply.status === undefined ? new Error(reply.error) : new ServerError(reply.error, reply.status);
}

export async function callApi<T>(method: ApiRequest["method"], path: string, body?: unknown): Promise<T> {
  return (await askBackground("call-api", { method, path, body })) as T;
}
