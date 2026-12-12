// Shared by every page: the demo key from the page's own link, kept on every link and API call.
(function () {
  "use strict";
  const KEY = new URLSearchParams(location.search).get("key") || "";

  /** url with ?key= added (relative urls stay relative). */
  function withKey(url) {
    if (!KEY) return url;
    const u = new URL(url, location.href);
    u.searchParams.set("key", KEY);
    return u.origin === location.origin ? u.pathname + u.search + u.hash : u.href;
  }

  /** fetch() against our server, with the key as ?key= and X-AJ-Key. Throws on HTTP errors. */
  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (KEY) headers["X-AJ-Key"] = KEY;
    if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      options = { ...options, body: JSON.stringify(options.json) };
    }
    const res = await fetch(withKey(path), { ...options, headers });
    if (!res.ok) {
      let detail = "";
      try { detail = (await res.json()).detail || ""; } catch (e) { /* not json */ }
      const err = new Error(detail || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  /** Add the key to every same-site link on the page. */
  function keepKeyOnLinks(root = document) {
    if (!KEY) return;
    root.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href");
      if (!href || href.startsWith("#") || /^[a-z]+:/i.test(href)) return;
      a.setAttribute("href", withKey(href));
    });
  }

  /** Fill every .status element from /health. */
  async function showHealth() {
    const els = document.querySelectorAll(".status");
    if (!els.length) return;
    let text = "Server offline", cls = "error";
    try {
      const h = await api("/health");
      if (h.models === "ready") { text = h.fake ? "Server ready (fake voices)" : "Server ready"; cls = "ready"; }
      else if (h.models === "loading") { text = "Models loading…"; cls = "loading"; setTimeout(showHealth, 5000); }
      else { text = "Models failed to load"; }
    } catch (e) {
      if (e.status === 401) text = "Open this page with its ?key= link";
    }
    els.forEach((el) => { el.textContent = text; el.className = "status " + cls; });
  }

  window.AJ = { KEY, withKey, api, keepKeyOnLinks, showHealth };
  document.addEventListener("DOMContentLoaded", () => { keepKeyOnLinks(); showHealth(); });
})();
