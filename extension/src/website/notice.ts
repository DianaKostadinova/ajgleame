const FADE_MS = 500;

/** A small message in the corner of the page that goes away by itself. With a link, it is clickable. */
export function showNotice(text: string, visibleMs: number, link?: string): void {
  const notice = document.createElement(link ? "a" : "div");
  if (notice instanceof HTMLAnchorElement && link) notice.href = link;
  notice.className = "aj-notice";
  notice.textContent = text;
  document.documentElement.append(notice);
  setTimeout(() => notice.classList.add("aj-fading"), visibleMs);
  setTimeout(() => notice.remove(), visibleMs + FADE_MS);
}
