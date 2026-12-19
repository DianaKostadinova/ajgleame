// All text people see is in <language>.json. To add a language: copy mk.json, translate the
// values, add it to `languages`, and set "language" in config/settings.json.
import { settings } from "../config/settings";
import mk from "./mk.json";

export type TextKey = keyof typeof mk;
type Texts = Record<TextKey, string>;

const languages: Record<string, Texts> = { mk };
const texts = languages[settings.language] ?? mk;

/** The text for a key, with each {name} replaced by its value. */
export function translate(key: TextKey, values: Record<string, string | number> = {}): string {
  return texts[key].replace(/\{(\w+)\}/g, (placeholder, name: string) => String(values[name] ?? placeholder));
}
