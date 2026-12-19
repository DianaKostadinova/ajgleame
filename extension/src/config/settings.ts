// Every number and link the extension uses is in settings.json. Importing them through this file
// gives the rest of the code their types, so a misspelled setting is a build error.
import values from "./settings.json";

export type Settings = typeof values;
export const settings: Readonly<Settings> = values;
