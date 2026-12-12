// Welcome page: say whether the server the extension came with is answering.
const el = document.getElementById("server");
chrome.runtime.sendMessage({ type: "api", path: "/health" }).then((r) => {
  if (!r || !r.ok) throw new Error((r && r.error) || "no answer");
  const ready = r.data && r.data.models === "ready";
  el.textContent = ready ? "Серверот е достапен, гласовите се спремни" : "Серверот се пали, гласовите ќе бидат спремни за неколку минути";
  el.className = ready ? "ok" : "";
}).catch(() => {
  el.textContent = "Серверот моментално не одговара. Пробај повторно подоцна.";
  el.className = "bad";
});
