// Runs in the page's own JS world at document_start (manifest "world": "MAIN").
// Netflix: picks the English subtitle track through the player's API and keeps the
//          timed-text file the player downloads for it.
// YouTube: keeps the player's own /api/timedtext URL (it carries the `pot` token
//          that YouTube now requires) and lists the caption tracks.
// Talks to content.js with window.postMessage: {aj: "page", ...} out, {aj: "req"} in.
(function () {
  "use strict";
  if (window.__ajPage) return;
  window.__ajPage = true;

  const NETFLIX = location.hostname.endsWith("netflix.com");
  const post = (msg) => window.postMessage(Object.assign({ aj: "page" }, msg), "*");

  // ---------- Netflix ----------
  // Checked on netflix.com (Dec 2026): the track list no longer passes through JSON.parse
  // on the page. The player has an API with the subtitle tracks, and downloads the
  // selected track as an IMSC 1.1 TTML file over XHR. So: pick English through that API,
  // keep the file the player downloads, then put the viewer's own choice back.
  const nfFiles = []; // {movieId, key, text}

  function nfPlayer() {
    try {
      const vp = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
      const ids = vp.getAllPlayerSessionIds();
      const id = ids.find((x) => /watch/.test(x)) || ids[0];
      return id ? vp.getVideoPlayerBySessionId(id) : null;
    } catch (e) {
      return null;
    }
  }
  const nfKey = (t) => (t ? `${t.bcp47}:${t.trackType}` : "");
  const nfMovie = () => (location.pathname.match(/^\/watch\/(\d+)/) || [])[1] || "";

  // A timed-text file the player downloaded: remember it with the track selected right now.
  function maybeSubtitleFile(url, text) {
    if (!text || text.length < 30) return;
    const head = text.slice(0, 400);
    if (!(head.startsWith("WEBVTT") || /<tt[\s>]/.test(head))) return;
    let key = "";
    try { const p = nfPlayer(); key = nfKey(p && p.getTimedTextTrack()); } catch (e) {}
    nfFiles.push({ movieId: nfMovie(), key, text });
    if (nfFiles.length > 6) nfFiles.shift();
    post({ type: "nf-file", url: String(url), key, text });
  }

  async function nfSubs(movieId) {
    let p = null;
    for (let i = 0; i < 100; i++) { // up to 20 s for the player to come up
      p = nfPlayer();
      if (p && p.getTimedTextTrackList && p.getTimedTextTrackList().length) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!p) throw new Error("Netflix player not found");
    const list = p.getTimedTextTrackList().filter((t) => !t.isNoneTrack && !t.isForcedNarrative);
    const rank = (t) => (/^en/i.test(t.bcp47 || "") ? 0 : 10) + (t.trackType === "PRIMARY" ? 0 : 1);
    const target = list.slice().sort((a, b) => rank(a) - rank(b))[0];
    if (!target) throw new Error("this title has no subtitles");
    const key = nfKey(target);
    const label = `${target.displayName}${target.trackType === "ASSISTIVE" ? " CC" : ""}`;
    const have = () => nfFiles.find((f) => f.movieId === movieId && f.key === key);
    if (have()) return { text: have().text, label };

    const original = p.getTimedTextTrack();
    const n = nfFiles.length;
    p.setTimedTextTrack(target);
    let file = null;
    for (let i = 0; i < 75 && !file; i++) { // up to 15 s for the download
      await new Promise((r) => setTimeout(r, 200));
      file = nfFiles.slice(n).find((f) => f.key === key) || have();
    }
    try { if (original && nfKey(original) !== key) p.setTimedTextTrack(original); } catch (e) {}
    if (!file) throw new Error("Netflix did not download the subtitles");
    return { text: file.text, label };
  }

  // ---------- YouTube ----------
  let ytPotUrl = null;
  function noteTimedText(url) {
    try {
      const u = new URL(url, location.href);
      if (u.pathname === "/api/timedtext" && u.searchParams.get("pot")) {
        const fresh = !ytPotUrl || new URL(ytPotUrl).searchParams.get("v") !== u.searchParams.get("v");
        ytPotUrl = u.toString();
        if (fresh) post({ type: "yt-pot", videoId: u.searchParams.get("v") });
      }
    } catch (e) {}
  }

  function ytPlayer() { return document.getElementById("movie_player"); }
  function ytResponse() {
    const p = ytPlayer();
    try { if (p && p.getPlayerResponse) return p.getPlayerResponse(); } catch (e) {}
    return window.ytInitialPlayerResponse;
  }
  function ytTracks() {
    const r = ytResponse();
    const list = (r && r.captions && r.captions.playerCaptionsTracklistRenderer &&
      r.captions.playerCaptionsTracklistRenderer.captionTracks) || [];
    return {
      videoId: r && r.videoDetails && r.videoDetails.videoId,
      tracks: list.map((t) => ({
        lang: t.languageCode, kind: t.kind || "",
        name: (t.name && (t.name.simpleText || (t.name.runs || []).map((x) => x.text).join(""))) || t.languageCode,
        baseUrl: t.baseUrl,
      })),
    };
  }

  async function ytFetch({ videoId, lang, kind, baseUrl }) {
    const potFor = () => ytPotUrl && new URL(ytPotUrl).searchParams.get("v") === videoId;
    if (!potFor()) {
      // Make the player request captions once, so we see its token.
      const p = ytPlayer();
      let before = null;
      try { before = p.getOption("captions", "track"); } catch (e) {}
      // getOption keeps the last track even with CC off; isSubtitlesOn says if they are shown.
      let wasOn = !!(before && before.languageCode);
      try { if (p.isSubtitlesOn) wasOn = !!p.isSubtitlesOn(); } catch (e) {}
      try {
        p.loadModule && p.loadModule("captions");
        p.setOption("captions", "track", { languageCode: lang });
      } catch (e) {}
      for (let i = 0; i < 50 && !potFor(); i++) await new Promise((r) => setTimeout(r, 100));
      try {
        if (wasOn) p.setOption("captions", "track", before);
        else p.unloadModule && p.unloadModule("captions");
      } catch (e) {}
    }
    const tries = [];
    if (potFor()) {
      const u = new URL(ytPotUrl);
      u.searchParams.set("lang", lang);
      if (kind) u.searchParams.set("kind", kind); else u.searchParams.delete("kind");
      u.searchParams.delete("tlang");
      u.searchParams.set("fmt", "vtt");
      tries.push(u.toString());
    }
    if (baseUrl) tries.push(baseUrl + "&fmt=vtt");
    for (const u of tries) {
      const res = await origFetch(u, { credentials: "include" });
      const text = await res.text();
      if (res.ok && text.trim()) return text;
    }
    throw new Error("YouTube returned no captions (turn on CC once and try again)");
  }

  // ---------- network hooks (both sites) ----------
  const origFetch = window.fetch;
  window.fetch = function (input) {
    const url = typeof input === "string" ? input : (input && input.url) || String(input);
    if (!NETFLIX) noteTimedText(url);
    const pr = origFetch.apply(this, arguments);
    if (NETFLIX && /nflxvideo\.net|\/timedtext|\?o=/.test(url)) {
      pr.then((r) => r.clone().text()).then((t) => maybeSubtitleFile(url, t)).catch(() => {});
    }
    return pr;
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__ajUrl = String(url);
    if (!NETFLIX) noteTimedText(this.__ajUrl);
    else this.addEventListener("load", function () {
      try {
        let t = null;
        if (this.responseType === "" || this.responseType === "text") t = this.responseText;
        else if (this.responseType === "arraybuffer" && this.response && this.response.byteLength < 5e6) {
          const b = new Uint8Array(this.response, 0, Math.min(16, this.response.byteLength));
          if (b[0] === 0x3c || b[0] === 0x57 || b[0] === 0xef) t = new TextDecoder().decode(this.response);
        }
        if (t) maybeSubtitleFile(this.__ajUrl, t);
      } catch (e) {}
    });
    return open.apply(this, arguments);
  };

  // ---------- requests from content.js ----------
  window.addEventListener("message", async (e) => {
    const m = e.data;
    if (e.source !== window || !m || m.aj !== "req") return;
    const reply = (ok, data) => window.postMessage({ aj: "res", id: m.id, ok, data }, "*");
    try {
      if (m.cmd === "nf-subs") reply(true, await nfSubs(m.movieId));
      else if (m.cmd === "yt-tracks") reply(true, ytTracks());
      else if (m.cmd === "yt-fetch") reply(true, await ytFetch(m.args));
      else reply(false, "unknown command");
    } catch (err) {
      reply(false, String(err && err.message || err));
    }
  });
})();
