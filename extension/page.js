// Runs in the page's own JS world at document_start (manifest "world": "MAIN").
// Netflix: sees the subtitle track list in the playback data the player parses,
//          and keeps a copy of any timed-text file the player downloads.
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
  const nfTracks = {}; // movieId -> [{lang, name, kind, forced, none, urls: {profile: url}}]
  const WANT_PROFILES = ["webvtt-lssdh-ios8", "dfxp-ls-sdh", "simplesdh"];

  function nfUrls(dl) {
    const out = {};
    for (const [profile, d] of Object.entries(dl || {})) {
      const u = (d && d.urls && d.urls[0] && (d.urls[0].url || d.urls[0])) ||
        (d && d.downloadUrls && Object.values(d.downloadUrls)[0]);
      if (typeof u === "string") out[profile] = u;
    }
    return out;
  }

  function findTimedText(obj, depth) {
    if (!obj || typeof obj !== "object" || depth > 3) return null;
    if (Array.isArray(obj.timedtexttracks)) return obj;
    for (const k of ["result", "data", "manifest", "video"]) {
      const r = findTimedText(obj[k], depth + 1);
      if (r) return r;
    }
    return null;
  }

  function onNetflixData(obj) {
    const m = findTimedText(obj, 0);
    if (!m) return;
    const movieId = String(m.movieId || m.viewableId || (m.video_tracks && m.video_tracks[0] && m.video_tracks[0].movieId) || "");
    const tracks = m.timedtexttracks.map((t) => ({
      lang: t.language || t.bcp47 || "",
      name: t.languageDescription || t.language || "",
      kind: t.rawTrackType || t.trackType || "",
      forced: !!t.isForcedNarrative,
      none: !!t.isNoneTrack,
      urls: nfUrls(t.ttDownloadables),
    })).filter((t) => !t.none && Object.keys(t.urls).length);
    if (!tracks.length) return;
    nfTracks[movieId] = tracks;
    post({ type: "nf-tracks", movieId, tracks });
  }

  if (NETFLIX) {
    const parse = JSON.parse;
    JSON.parse = function () {
      const v = parse.apply(this, arguments);
      try { if (v && typeof v === "object") onNetflixData(v); } catch (e) {}
      return v;
    };
    // Ask the manifest for the WebVTT and DFXP profiles too, so text tracks come with them.
    const stringify = JSON.stringify;
    JSON.stringify = function (value) {
      try {
        const p = value && value.params;
        if (p && Array.isArray(p.profiles) && (p.viewableId || p.manifestVersion || p.type === "standard")) {
          for (const pr of WANT_PROFILES) if (!p.profiles.includes(pr)) p.profiles.push(pr);
          if ("showAllSubDubTracks" in p) p.showAllSubDubTracks = true;
        }
      } catch (e) {}
      return stringify.apply(this, arguments);
    };
  }

  // A timed-text file the Netflix player downloaded itself (fallback when no track list was seen).
  function maybeSubtitleFile(url, text) {
    if (!text || text.length < 30) return;
    const head = text.slice(0, 400);
    if (head.startsWith("WEBVTT") || (/<tt[\s>]/.test(head) && /ttml/i.test(head))) {
      post({ type: "nf-file", url: String(url), text });
    }
  }

  // ---------- YouTube ----------
  let ytPotUrl = null;
  function noteTimedText(url) {
    try {
      const u = new URL(url, location.href);
      if (u.pathname === "/api/timedtext" && u.searchParams.get("pot")) {
        ytPotUrl = u.toString();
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
      const wasOn = before && before.languageCode;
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
      if (m.cmd === "nf-tracks") reply(true, nfTracks[m.movieId] || null);
      else if (m.cmd === "fetch-text") {
        const r = await origFetch(m.url);
        if (!r.ok) throw new Error("HTTP " + r.status);
        reply(true, await r.text());
      } else if (m.cmd === "yt-tracks") reply(true, ytTracks());
      else if (m.cmd === "yt-fetch") reply(true, await ytFetch(m.args));
      else reply(false, "unknown command");
    } catch (err) {
      reply(false, String(err && err.message || err));
    }
  });
})();
