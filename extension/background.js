// Service worker: every call to the AJgledame server goes through here.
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

// The website at a new tunnel link: switch to it if it is a real AJgledame server that takes
// one of the keys we know. Also say whether the server has a newer extension.
async function adoptServer(server, pageKey) {
  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$|^http:\/\/localhost:8000$/.test(server)) return {};
  const c = await config();
  const health = await fetch(server + "/health").then((r) => r.json()).catch(() => null);
  if (!health || !("models" in health)) return {}; // not our server
  // Any page on trycloudflare.com could pretend to be us, so switch only when the page's link
  // carries the demo key we already have, and the server turns away requests without it.
  const key = pageKey && [c.key, c.packaged.key].includes(pageKey) ? pageKey : null;
  const ok = async (k) => {
    const r = await fetch(server + "/voices", { headers: k ? { "X-AJ-Key": k } : {} }).catch(() => null);
    return !!(r && r.ok);
  };
  if (key === null || !(await ok(key)) || (await ok(""))) return {}; // not ours: say nothing
  let changed = false;
  if (server !== c.server || key !== c.key) {
    await chrome.storage.local.set({
      server: server === c.packaged.server ? "" : server,
      key: key === c.packaged.key ? "" : key,
    });
    changed = true;
  }
  return { changed, newer: await newerVersion(server) };
}

/** The server's extension version if it is newer than this one (GET /extension.json). */
async function newerVersion(server) {
  try {
    const r = await fetch(server + "/extension.json");
    if (!r.ok) return null;
    const theirs = String((await r.json()).version || "");
    const mine = chrome.runtime.getManifest().version;
    const n = (v) => v.split(".").map((x) => parseInt(x, 10) || 0);
    const [a, b] = [n(theirs), n(mine)];
    for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0) ? theirs : null;
  } catch (e) { /* no such route yet */ }
  return null;
}

// First install: show how to use it.
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg.type) {
      case "config": return config();
      case "api": return api(msg.method || "GET", msg.path, msg.body);
      case "adopt-server": return adoptServer(msg.server, msg.key);
      case "newer": return newerVersion((await config()).server);
      default: throw new Error("unknown message " + msg.type);
    }
  })().then(
    (data) => sendResponse({ ok: true, data }),
    (err) => sendResponse({ ok: false, error: String(err && err.message || err) })
  );
  return true; // async response
});
