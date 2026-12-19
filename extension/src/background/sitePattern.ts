const escapeForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** Does an origin ("https://abc.example.com") fit a manifest pattern ("https://*.example.com/*")? */
export function matchesSite(origin: string, pattern: string): boolean {
  const site = pattern.replace(/\/\*$/, "");
  const expression = site.split("*").map(escapeForRegExp).join("[a-z0-9-]+");
  return new RegExp(`^${expression}$`).test(origin);
}
