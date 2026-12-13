const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg).then((r) => {
  if (!r || !r.ok) throw new Error((r && r.error) || "no response");
  return r.data;
});
function status(text, cls) { $("status").textContent = text; $("status").className = cls || ""; }

async function load() {
  const c = await send({ type: "config" });
  const s = await chrome.storage.local.get(["server", "key"]);
  $("server").value = c.server;
  $("server").placeholder = c.packaged.server;
  $("key").value = s.key || c.key;
  $("key").placeholder = c.packaged.key ? "(од config.json)" : "";
  $("enabled").checked = c.enabled;
  $("subs").checked = (await chrome.storage.local.get("subs")).subs !== false;
  await checkServer(c.voice);
}

async function checkServer(selected) {
  status("Проверувам сервер…");
  try {
    const [health, voices] = await Promise.all([
      send({ type: "api", path: "/health" }),
      send({ type: "api", path: "/voices" }),
    ]);
    const sel = $("voice");
    sel.innerHTML = "";
    for (const v of voices || []) {
      const o = document.createElement("option");
      o.value = v.id; o.textContent = v.name || v.id;
      sel.appendChild(o);
    }
    if (selected && voices.some((v) => v.id === selected)) sel.value = selected;
    status(`Сервер: модели ${health.models === "ready" ? "спремни" : "се вчитуваат"}${health.fake ? " (fake)" : ""}`,
      health.models === "ready" ? "ok" : "");
  } catch (e) {
    $("voice").innerHTML = '<option value="">—</option>';
    status("Серверот не одговара: " + e.message, "bad");
  }
}

$("save").onclick = async () => {
  const c = await send({ type: "config" });
  const server = $("server").value.trim().replace(/\/+$/, "");
  const key = $("key").value.trim();
  await chrome.storage.local.set({
    // Save only real overrides, so a new config.json still wins otherwise.
    server: server && server !== c.packaged.server ? server : "",
    key: key && key !== c.packaged.key ? key : "",
    voice: $("voice").value,
  });
  await checkServer($("voice").value);
};

$("reset").onclick = async () => {
  await chrome.storage.local.set({ server: "", key: "" });
  await load();
};

$("enabled").onchange = () => chrome.storage.local.set({ enabled: $("enabled").checked });
$("subs").onchange = () => chrome.storage.local.set({ subs: $("subs").checked });
$("voice").onchange = () => chrome.storage.local.set({ voice: $("voice").value });

$("file").onchange = async () => {
  const f = $("file").files[0];
  if (!f) return;
  try {
    const text = await f.text();
    const cues = AJSubs.parseSubtitles(text);
    if (!cues.length) throw new Error("во фајлот нема реплики");
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const r = await chrome.tabs.sendMessage(tab.id, { type: "manual-cues", cues, name: f.name });
    if (!r || !r.ok) throw new Error((r && r.error) || "отвори Netflix или YouTube видео");
    status(`Вчитани ${cues.length} реплики од ${f.name}`, "ok");
  } catch (e) {
    status("Титлови: " + e.message, "bad");
  }
};

// What is happening on the open tab, from its content script.
async function tabStatus() {
  const box = $("tab");
  let s = null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    s = await chrome.tabs.sendMessage(tab.id, { type: "status" });
  } catch (e) { /* no content script here: not Netflix or YouTube */ }
  let text = "Отвори цртан на Netflix или YouTube што има англиски титлови.", cls = "";
  if (s && s.ok) {
    const where = s.site === "netflix" ? "Netflix" : "YouTube";
    if (!s.video) text = `${where}: пушти видео и AJgledame ќе почне сама.`;
    else if (!s.enabled) text = `${where}: исклучено. Вклучи погоре.`;
    else if (s.serverDown) { text = "Серверот не одговара, пробувам повторно…"; cls = "bad"; }
    else if (s.bad) { text = s.status; cls = "bad"; }
    else if (s.status) text = `${where}: ${s.status}`;
    else if (s.progress) {
      const { done, total } = s.progress;
      text = done >= total ? `${where}: сите ${total} реплики се синхронизирани.` : `${where}: ${done} од ${total} реплики се готови.`;
      cls = "ok";
    }
  }
  box.textContent = text;
  box.className = cls;
}

// A newer extension on the server: say so, with a link to the website's download.
send({ type: "newer" }).then(async (v) => {
  if (!v) return;
  const c = await send({ type: "config" });
  const a = document.createElement("a");
  a.href = c.server + "/?key=" + encodeURIComponent(c.key) + "#install";
  a.target = "_blank";
  a.textContent = "симни ја";
  $("update").append(`Има нова верзија (${v}): `, a, " и замени ја оваа во chrome://extensions.");
}).catch(() => {});

load().catch((e) => status(e.message, "bad"));
tabStatus();
setInterval(tabStatus, 1500);
