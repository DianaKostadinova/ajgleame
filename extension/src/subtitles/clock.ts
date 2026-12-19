const SECONDS_PER_UNIT: Record<string, number> = { h: 3600, m: 60, s: 1, ms: 0.001, f: 1 / 30 };
const FRAMES_PER_SECOND = 30;

/** Seconds from "01:02:03.456", "02:03,456", "01:02:03:12" (frames last), "12.5s" or "12ms". */
export function parseClock(value: string): number | null {
  const text = value.trim();
  const withUnit = text.match(/^([\d.]+)(h|m|s|ms|f)$/);
  if (withUnit) return parseFloat(withUnit[1]!) * SECONDS_PER_UNIT[withUnit[2]!]!;

  const parts = text.replace(",", ".").split(":").map(parseFloat);
  const frames = parts.length === 4 ? parts.pop()! / FRAMES_PER_SECOND : 0;
  const seconds = parts.reduce((total, part) => total * 60 + part, 0) + frames;
  return Number.isNaN(seconds) ? null : seconds;
}
