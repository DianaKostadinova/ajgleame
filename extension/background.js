// Service worker: every call to the AJgleame server goes through here.
// Server link and demo key come from config.json (written into the zip by the
// deploy script), overridden by whatever the popup saved in chrome.storage.

let packaged = null;
async function packagedConfig() {
  if (packaged) return packaged;
  try {
    const r = await fetch(chrome.runtime.getURL("config.json"));
    packaged = r.ok ? await r.json() : {};
  } catch (e) {
    packaged = {};
  }
  return packaged;
}

async function config() {
  const base = await packagedConfig();
  const s = await chrome.storage.local.get(["server", "key", "voice", "enabled"]);
  return {
    packaged: { server: base.server || "http://localhost:8000", key: base.key || "" },
    server: (s.server || base.server || "http://localhost:8000").replace(/\/+$/, ""),
    key: s.key || base.key || "",
    voice: s.voice || "",
    enabled: s.enabled !== false,
  };
}

async function api(method, path, body) {
  const c = await config();
  const res = await fetch(c.server + path, {
    method,
    headers: Object.assign({ "X-AJ-Key": c.key }, body ? { "Content-Type": "application/json" } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    // FastAPI says {"detail": "..."}; a tunnel error is a whole HTML page: keep just the status then.
    let detail = "";
    try { detail = JSON.parse(text).detail; } catch (e) {}
    throw new Error(`${method} ${path}: HTTP ${res.status}${detail ? " " + String(detail).slice(0, 160) : ""}`);
  }
  return text ? JSON.parse(text) : null;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case "config": return config();
      case "api": return api(msg.method || "GET", msg.path, msg.body);
      default: throw new Error("unknown message " + msg.type);
    }
  })().then(
    (data) => sendResponse({ ok: true, data }),
    (err) => sendResponse({ ok: false, error: String(err && err.message || err) })
  );
  return true; // async response
});
