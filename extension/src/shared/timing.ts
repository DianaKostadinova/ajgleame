export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Calls `find` until it returns something, at most `attempts` times. Null when it never does. */
export async function retryUntilFound<T>(
  find: () => T | null | undefined, attempts: number, delayMs: number,
): Promise<T | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const found = find();
    if (found) return found;
    await sleep(delayMs);
  }
  return find() ?? null;
}
