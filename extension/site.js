// Runs on pages of the AJgledame website (https://*.trycloudflare.com, or localhost:8000).
// A quick tunnel gets a new link when it restarts, and an installed extension would keep
// calling the old one. So: when someone opens the site at its new link, the extension checks
// that this really is an AJgledame server that accepts the key, and switches to it.
(function () {
  "use strict";
  if (window.__ajSite) return;
  window.__ajSite = true;

  function keyOnPage() {
    const fromUrl = new URLSearchParams(location.search).get("key");
    if (fromUrl) return fromUrl;
    // aj.js puts the key on every same-site link.
    for (const a of document.querySelectorAll("a[href*='key=']")) {
      try {
        const u = new URL(a.href, location.href);
        if (u.origin === location.origin && u.searchParams.get("key")) return u.searchParams.get("key");
      } catch (e) { /* not a url */ }
    }
    return "";
  }

  function toast(text, href) {
    const el = document.createElement(href ? "a" : "div");
    if (href) { el.href = href; el.target = "_self"; }
    el.textContent = text;
    el.style.cssText = [
      "position:fixed", "right:16px", "bottom:16px", "z-index:2147483647", "max-width:340px",
      "font:600 14px/1.35 system-ui,sans-serif", "color:#fff", "background:#1d1b22",
      "padding:12px 16px", "border-radius:12px", "box-shadow:0 8px 24px rgba(0,0,0,.25)",
      "text-decoration:none", "transition:opacity .4s",
    ].join(";");
    document.documentElement.appendChild(el);
    setTimeout(() => { el.style.opacity = "0"; }, href ? 12000 : 6000);
    setTimeout(() => el.remove(), href ? 12500 : 6500);
  }

  async function run() {
    let r;
    try {
      r = await chrome.runtime.sendMessage({ type: "adopt-server", server: location.origin, key: keyOnPage() });
    } catch (e) {
      return; // extension reloaded meanwhile
    }
    if (!r || !r.ok || !r.data) return;
    const d = r.data;
    if (d.newer) {
      toast(`🌳 Има нова верзија на AJgledame (${d.newer}). Кликни за да ја симнеш.`, "#install");
    } else if (d.changed) {
      toast("🌳 AJgledame екстензијата сега е поврзана со овој сервер.");
    }
  }

  // aj.js fills in the links after load; give it a moment.
  if (document.readyState === "complete") setTimeout(run, 300);
  else window.addEventListener("load", () => setTimeout(run, 300));
})();
