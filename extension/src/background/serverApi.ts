import type { ApiRequest } from "../shared/backgroundMessages";
import { errorMessage, ServerError } from "../shared/errors";
import { getConfig } from "./config";

const LONGEST_DETAIL = 160;

/** The server's own explanation, from {"detail": "…"}. A tunnel error is an HTML page: no detail. */
function errorDetail(responseText: string): string {
  try {
    const { detail } = JSON.parse(responseText);
    return detail ? ` ${String(detail).slice(0, LONGEST_DETAIL)}` : "";
  } catch {
    return "";
  }
}

/** Calls our server with the demo key. Only the background script may reach it from Netflix/YouTube. */
export async function callServer({ method, path, body }: ApiRequest): Promise<unknown> {
  const { server, key } = await getConfig();
  const response = await fetch(server + path, {
    method,
    headers: { "X-AJ-Key": key, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch((error) => { throw new ServerError(`${method} ${path}: ${errorMessage(error)}`, 0); });

  const text = await response.text();
  if (!response.ok) {
    throw new ServerError(`${method} ${path}: HTTP ${response.status}${errorDetail(text)}`, response.status);
  }
  return text ? JSON.parse(text) : null;
}
