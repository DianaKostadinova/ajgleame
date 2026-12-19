const PARTS = 3;
const toNumbers = (version: string): number[] => version.split(".").map((part) => parseInt(part, 10) || 0);

/** True when version `a` is newer than `b` ("0.10.0" is newer than "0.9.1"). */
export function isNewer(a: string, b: string): boolean {
  const [left, right] = [toNumbers(a), toNumbers(b)];
  for (let i = 0; i < PARTS; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** The version of the extension on the server, if it is newer than this one. */
export async function findNewerVersion(server: string): Promise<string | null> {
  try {
    const response = await fetch(`${server}/extension.json`);
    if (!response.ok) return null;
    const { version = "" } = await response.json();
    return isNewer(version, chrome.runtime.getManifest().version) ? version : null;
  } catch {
    return null;
  }
}
