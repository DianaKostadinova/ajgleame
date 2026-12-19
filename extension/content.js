// AJgledame content script (isolated world): finds the subtitles, starts a dubbing
// session, and plays each Macedonian line at its cue's start while the video's own
// sound is turned down. All server calls go through background.js.
(function () {
  "use strict";
  if (window.__ajContent) return;
  window.__ajContent = true;

  const SITE = location.hostname.endsWith("netflix.com") ? "netflix" : "youtube";
  const TICK_MS = 100;
  const LOOKAHEAD = 20;     // seconds of cues kept requested
  const MAX_INFLIGHT = 3;
  const DUCK = 0;           // video.volume while a clip plays: the original is silent under our line
  const SEEK_JUMP = 1;
  const GATE_LINES = 3;     // at the start, hold the video until this many lines are ready...
  const GATE_AHEAD = 15;    // ...of those starting in the next this many seconds
  const GATE_MAX = 30000;   // ...but never longer than this (ms)      // seconds off the expected time = a seek
  const log = (...a) => console.log("[AJgledame]", ...a);

  // ---------- plumbing ----------
  // After the extension is reloaded or updated, this old copy stays in open tabs but can no
  // longer reach it: every chrome.* call throws "Extension context invalidated". Stop quietly.
  const alive = () => { try { return !!chrome.runtime.id; } catch (e) { return false; } };
  function bg(msg) {
    if (!alive()) return Promise.reject(new Error("extension was reloaded"));
    return chrome.runtime.sendMessage(msg).then((r) => {
      if (!r || !r.ok) throw new Error((r && r.error) || "no response from extension");
      return r.data;
    });
  }
  const api = (method, path, body) => bg({ type: "api", method, path, body });

  let reqId = 0;
  const pending = new Map();
  function page(cmd, extra, timeoutMs) {
    const id = "aj" + ++reqId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.postMessage(Object.assign({ aj: "req", id, cmd }, extra), "*");
      setTimeout(() => pending.has(id) && (pending.delete(id), reject(new Error(cmd + " timed out"))), timeoutMs || 20000);
    });
  }

  // The last timed-text file page.js saw the Netflix player download.
  let nfLastFile = null;
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== window || !m) return;
    if (m.aj === "res" && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.ok ? p.resolve(m.data) : p.reject(new Error(m.data));
    } else if (m.aj === "page" && m.type === "nf-file") {
      nfLastFile = { text: m.text, url: m.url, at: Date.now(), path: location.pathname };
      log("Netflix player downloaded subtitles", m.key);
    } else if (m.aj === "page" && m.type === "yt-pot") {
      // The player just asked for captions (the viewer turned on CC): we can get them now.
      if (m.videoId === titleId() && !S.session && !S.cues) kick();
    }
  });

  // ---------- which video ----------
  function titleId() {
    if (SITE === "netflix") {
      const m = location.pathname.match(/^\/watch\/(\d+)/);
      return m ? m[1] : null;
    }
    if (location.pathname !== "/watch") return null;
    return new URLSearchParams(location.search).get("v");
  }

  function findVideo() {
    const vids = Array.from(document.querySelectorAll("video"));
    if (SITE === "youtube") {
      const v = document.querySelector("#movie_player video.html5-main-video");
      if (v) return v;
    }
    let best = null, area = 0;
    for (const v of vids) {
      const r = v.getBoundingClientRect();
      if (r.width * r.height > area && v.readyState > 0) { best = v; area = r.width * r.height; }
    }
    return best || vids[0] || null;
  }

  function playerBox(video) {
    if (SITE === "youtube") return document.getElementById("movie_player") || video.parentElement;
    return video.closest('[data-uia="player"], .watch-video--player-view, .watch-video') ||
      video.parentElement;
  }

  const ytAdShowing = () => SITE === "youtube" &&
    !!document.querySelector("#movie_player.ad-showing, #movie_player.ad-interrupting");

  // ---------- getting cues ----------
  async function netflixCues(id, gen) {
    // page.js picks English through the player and hands back the file the player downloaded.
    try {
      const got = await page("nf-subs", { movieId: id }, 40000);
      if (gen !== S.gen) throw new Error("cancelled");
      const cues = AJSubs.parseSubtitles(got.text);
      if (cues.length) return { cues, label: got.label };
    } catch (e) {
      if (gen !== S.gen) throw e;
      log("Netflix subtitles via the player failed:", e.message);
    }
    // Otherwise whatever subtitle file the player downloaded on this page.
    if (nfLastFile && nfLastFile.path === location.pathname) {
      const cues = AJSubs.parseSubtitles(nfLastFile.text);
      if (cues.length) return { cues, label: "subtitles on screen" };
    }
    throw new Error("no subtitles found: turn on subtitles, or load a file from the popup");
  }

  async function youtubeCues(id, gen) {
    // During an ad the player asks for no captions, so we could not get its token yet.
    while (ytAdShowing()) {
      setStatus("чекам да заврши рекламата…");
      await sleep(1000);
      if (gen !== S.gen) throw new Error("cancelled");
    }
    let info = null;
    for (let i = 0; i < 20; i++) {
      info = await page("yt-tracks", {}, 2000).catch(() => null);
      if (gen !== S.gen) throw new Error("cancelled");
      if (info && info.videoId === id) break;
      await sleep(500);
    }
    if (!info || info.videoId !== id || !info.tracks.length) throw new Error("this video has no captions");
    const score = (t) => (/^en/i.test(t.lang) ? 0 : 10) + (t.kind === "asr" ? 1 : 0);
    const tracks = info.tracks.slice().sort((a, b) => score(a) - score(b));
    let lastErr = null;
    for (const t of tracks.slice(0, 3)) {
      try {
        const text = await page("yt-fetch", { args: { videoId: id, lang: t.lang, kind: t.kind, baseUrl: t.baseUrl } });
        const cues = AJSubs.parseSubtitles(text);
        if (cues.length) return { cues, label: t.name + (t.kind === "asr" ? " (auto)" : "") };
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("captions were empty");
  }

  // ---------- state ----------
  const S = {
    enabled: true,
    subs: true,         // Macedonian subtitles on the video
    voice: "",
    title: titleId(),   // title id the current state belongs to
    cues: null, label: "", manual: false,
    session: null,
    gen: 0,             // bumps on every reset, so stale replies are ignored
    clips: new Map(),   // cue id -> {state: "loading"|"ready"|"error", buffer, until}
    inflight: 0,
    played: new Set(),
    lastT: null, lastWall: 0,
    progress: null, status: "",
    startingGen: -1,    // gen of the start in progress
    retries: 0,
    serverDown: false, backoff: 3000, backoffUntil: 0,
  };
  const byStart = () => S.cues || [];

  function resetSession() {
    releaseGate();
    S.gen++;
    stopClip();
    S.session = null; S.clips.clear(); S.inflight = 0; S.played.clear();
    S.progress = null; S.lastDone = null; S.lastT = null;
  }

  function resetTitle() {
    resetSession();
    S.cues = null; S.label = ""; S.manual = false; S.title = titleId(); S.status = ""; S.retries = 0;
  }

  let kickTimer = null;
  function kick() { clearTimeout(kickTimer); kickTimer = setTimeout(ensureSession, 50); }

  async function ensureSession() {
    if (!S.enabled || S.startingGen === S.gen || S.session) return;
    const id = titleId();
    if (!id) return;
    const gen = S.gen;
    S.startingGen = gen;
    try {
      let cues = S.cues;
      if (!cues) {
        setStatus("барам титлови…");
        const got = SITE === "netflix" ? await netflixCues(id, gen) : await youtubeCues(id, gen);
        if (gen !== S.gen || id !== titleId()) return;
        cues = S.cues = got.cues; S.label = got.label;
        log(`${cues.length} cues from ${S.label}`);
      }
      let voice = S.voice;
      if (!voice) {
        const voices = await api("GET", "/voices");
        voice = (voices && voices[0] && voices[0].id) || "";
        if (gen !== S.gen) return;
      }
      setStatus("праќам на сервер…");
      const r = await api("POST", "/sessions", { source: SITE, title_id: id, lang: "mk", voice, cues });
      if (gen !== S.gen) return;
      S.session = r.session;
      S.gate = { deadline: Date.now() + GATE_MAX, paused: false, video: null, text: "" };
      S.progress = { done: r.cached || 0, total: cues.length };
      setStatus("");
      log("session", r.session, "cached", r.cached);
      pollProgress(gen);
    } catch (e) {
      log("start failed:", e.message);
      if (gen === S.gen) {
        setStatus(e.message, true);
        // Try again a few times (the server may be waking up, captions may come later).
        if (S.retries++ < 4) setTimeout(() => { if (gen === S.gen) kick(); }, 15000);
      }
    } finally {
      if (S.startingGen === gen) S.startingGen = -1;
    }
  }

  async function pollProgress(gen) {
    while (gen === S.gen && S.session) {
      try {
        const p = await api("GET", `/sessions/${S.session}/progress`);
        if (gen !== S.gen) return;
        S.progress = p;
        // When the count last moved, so the button can say we are still working.
        if (!S.lastDone || S.lastDone.n !== p.done) S.lastDone = { n: p.done, at: Date.now() };
        serverUp();
        renderButton();
        if (p.total && p.done >= p.total) return;
      } catch (e) {
        if (gen !== S.gen) return;
        if (/HTTP 404/.test(e.message)) { resetSession(); kick(); return; } // server restarted
        if (/HTTP 5(0[0-3]|2\d)|Failed to fetch|NetworkError/.test(e.message)) serverDown();
      }
      await sleep(2000);
    }
  }

  // Server or tunnel down: hold all cue requests for a while (3 s, doubling to 10 s).
  function serverDown() {
    S.serverDown = true;
    if (Date.now() >= S.backoffUntil) {
      S.backoffUntil = Date.now() + S.backoff;
      S.backoff = Math.min(S.backoff * 2, 10000);
    }
  }
  function serverUp() {
    if (!S.serverDown) return;
    S.serverDown = false; S.backoff = 3000; S.backoffUntil = 0;
    for (const [id, clip] of S.clips) if (clip.state === "error") S.clips.delete(id);
  }

  // ---------- audio ----------
  let ctx = null;
  function audio() {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  }

  function b64ToBuffer(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function requestClip(cue, t) {
    const gen = S.gen, session = S.session;
    S.clips.set(cue.id, { state: "loading" });
    S.inflight++;
    api("GET", `/sessions/${encodeURIComponent(session)}/cues/${encodeURIComponent(cue.id)}?at=${t.toFixed(2)}`)
      .then(async (r) => {
        if (gen !== S.gen) return;
        if (!r.wav) { S.clips.set(cue.id, { state: "empty" }); return; } // [MUSIC] etc: nothing to say
        const buffer = await audio().decodeAudioData(b64ToBuffer(r.wav));
        if (gen !== S.gen) return;
        S.clips.set(cue.id, { state: "ready", buffer, text: r.text });
        serverUp();
      })
      .catch((e) => {
        if (gen !== S.gen) return;
        log("cue", cue.id, "failed:", e.message);
        if (/HTTP 404/.test(e.message)) { resetSession(); kick(); return; } // server restarted: post again
        // 504 only means "still dubbing, ask again". Anything else 5xx, or no answer at all, means
        // the server or the tunnel is down: back off for all cues, 3 s doubling to 30 s.
        const down = /HTTP 5(0[0-3]|2\d)|Failed to fetch|NetworkError/.test(e.message);
        if (down) serverDown();
        S.clips.set(cue.id, { state: "error", until: down ? S.backoffUntil : Date.now() + 1000 });
      })
      .finally(() => { if (gen === S.gen) S.inflight--; });
  }

  let current = null; // {src, cueId}
  function playClip(cue, clip, video, offset, delay) {
    stopClip(true);
    const a = audio();
    const src = a.createBufferSource();
    src.buffer = clip.buffer;
    src.connect(a.destination);
    const me = { src, cueId: cue.id };
    current = me;
    src.onended = () => { if (current === me) { current = null; unduck(); } };
    src.start(a.currentTime + Math.max(0, delay || 0), Math.max(0, offset || 0));
    duck(video);
  }

  function stopClip(keepDuck) {
    if (current) {
      const c = current;
      current = null;
      try { c.src.onended = null; c.src.stop(); } catch (e) {}
    }
    if (!keepDuck) unduck();
  }

  // ---------- turning the video down ----------
  const D = { video: null, saved: null, ours: false };
  function setVolume(v, value) {
    D.ours = true;
    try { v.volume = value; } catch (e) {}
    setTimeout(() => (D.ours = false), 0);
  }
  function duck(video) {
    const k = voiceRemover(video);
    if (k) { fadeTo(k, 1); return; }
    if (D.video && D.video !== video) unduck();
    if (D.saved == null) {
      D.video = video;
      D.saved = video.volume;
      video.addEventListener("volumechange", onVolumeChange);
    }
    setVolume(video, Math.min(D.saved, DUCK));
  }
  function unduck() {
    if (K.on) fadeTo(K, 0);
    const v = D.video;
    if (!v || D.saved == null) return;
    v.removeEventListener("volumechange", onVolumeChange);
    setVolume(v, D.saved);
    D.video = null; D.saved = null;
  }
  function onVolumeChange() {
    const v = D.video;
    if (!v || D.ours || D.saved == null) return;
    const target = Math.min(D.saved, DUCK);
    if (Math.abs(v.volume - target) < 0.005) return;
    // The player reset it (Netflix does), or the user moved the slider: keep their level
    // as the one to return to, and keep the dub on top.
    if (Math.abs(v.volume - D.saved) > 0.005) D.saved = v.volume;
    log("volume was changed to", v.volume.toFixed(2), "- turning it down again");
    setVolume(v, Math.min(D.saved, DUCK));
  }

  // ---------- keeping the music: removing the centre of the mix ----------
  // On YouTube the video's sound goes through our AudioContext. Dialogue sits in the centre of
  // a stereo mix, music and effects more to the sides: L-R drops the centre and keeps most of
  // the rest, plus the lows of L+R for the bass. Under our line we fade to that instead of
  // muting. On a mono video L-R is silence, which is the same as muting. Netflix's protected
  // video would go silent through Web Audio, so there it stays the volume (duck above).
  const K = { video: null, full: null, removed: null, on: false, failed: false };
  function voiceRemover(video) {
    if (SITE !== "youtube" || K.failed) return null;
    if (K.video === video) return K;
    const a = audio();
    if (a.state !== "running") return null; // through a stopped context the video would go quiet
    try {
      const src = a.createMediaElementSource(video);
      const full = a.createGain();
      src.connect(full).connect(a.destination);
      // Mono becomes L = R here (so it cancels), instead of R = silence.
      const stereo = new GainNode(a, { channelCount: 2, channelCountMode: "explicit", channelInterpretation: "speakers" });
      const split = a.createChannelSplitter(2);
      src.connect(stereo).connect(split);
      const side = a.createGain(), minusR = new GainNode(a, { gain: -1 });
      split.connect(side, 0);
      split.connect(minusR, 1).connect(side);
      const mid = new GainNode(a, { gain: 0.5 });
      split.connect(mid, 0); split.connect(mid, 1);
      // Two filters for a steep cut: the lows only, below voices.
      const bass = new BiquadFilterNode(a, { type: "lowpass", frequency: 100 });
      const bass2 = new BiquadFilterNode(a, { type: "lowpass", frequency: 100 });
      const sideLevel = new GainNode(a, { gain: 0.6 }); // L-R sounds louder than the mix it replaces
      const removed = new GainNode(a, { gain: 0 });
      side.connect(sideLevel).connect(removed); mid.connect(bass).connect(bass2).connect(removed);
      removed.connect(a.destination);
      Object.assign(K, { video, full, removed, on: false });
      log("voice removal ready");
      return K;
    } catch (e) {
      K.failed = true; // e.g. a copy of this script from before a reload already took the video
      log("no voice removal:", e.message);
      return null;
    }
  }
  function fadeTo(k, on) {
    const now = audio().currentTime;
    k.full.gain.setTargetAtTime(on ? 0 : 1, now, 0.03);
    k.removed.gain.setTargetAtTime(on ? 1 : 0, now, 0.03);
    k.on = !!on;
  }

  // ---------- holding the start until the first lines are ready ----------
  // So a new video never starts in English: pause it (with a note on the player) until the
  // first few lines are dubbed, then play.
  function holdStart(v, t) {
    const g = S.gate;
    const next = byStart().filter((c) => c.end > t && c.start < t + GATE_AHEAD).slice(0, GATE_LINES);
    const ready = next.filter((c) => {
      const st = (S.clips.get(c.id) || {}).state;
      return st === "ready" || st === "empty";
    }).length;
    if (ready >= next.length || Date.now() > g.deadline) { releaseGate(); return false; }
    if (!v.paused && !v.ended) { v.pause(); g.paused = true; g.video = v; }
    g.text = g.paused ? `🇲🇰 Се подготвува македонскиот глас… ${ready}/${next.length}` : "";
    return true;
  }
  function releaseGate() {
    const g = S.gate;
    S.gate = null;
    if (g && g.paused && g.video && g.video.paused) g.video.play().catch(() => {});
  }

  // ---------- the 100 ms loop ----------
  function tick() {
    if (!alive()) return shutdown();
    if (titleId() !== S.title) { resetTitle(); kick(); }
    renderButton();
    if (!S.enabled || !S.session || !S.cues) { renderSubs(null); return; }
    const v = findVideo();
    if (!v || ytAdShowing()) { stopClip(); S.lastT = null; renderSubs(null); return; }

    const t = v.currentTime;
    renderSubs(v, t);
    const now = performance.now();
    if (S.lastT != null) {
      const expected = v.paused ? S.lastT : S.lastT + ((now - S.lastWall) / 1000) * (v.playbackRate || 1);
      if (Math.abs(t - expected) > SEEK_JUMP) onSeek(t);
    }
    S.lastT = t; S.lastWall = now;

    if (v.paused || v.ended) { if (current) stopClip(); }

    // Keep the next LOOKAHEAD seconds requested, nearest first.
    const cues = byStart();
    for (const c of cues) {
      if (c.end <= t) continue;
      if (c.start > t + LOOKAHEAD || S.inflight >= MAX_INFLIGHT) break;
      const clip = S.clips.get(c.id);
      if (Date.now() < S.backoffUntil) break;
      if (!clip || (clip.state === "error" && Date.now() > clip.until)) requestClip(c, t);
    }

    if (S.gate && holdStart(v, t)) return;
    if (v.paused || v.ended) return;

    // Start the clip whose cue begins now (scheduled to the exact start if it is < 1 tick away).
    for (const c of cues) {
      if (c.start > t + TICK_MS / 1000) break;
      if (c.end <= t || S.played.has(c.id)) continue;
      const clip = S.clips.get(c.id);
      if (!clip || clip.state !== "ready") continue;
      const rate = v.playbackRate || 1;
      const lead = (c.start - t) / rate;
      const offset = Math.max(0, t - c.start);
      if (offset > clip.buffer.duration - 0.3) { S.played.add(c.id); continue; } // too late
      S.played.add(c.id);
      playClip(c, clip, v, offset, lead);
    }

    // Forget audio well behind the playhead.
    for (const [id, clip] of S.clips) {
      const c = cueById(id);
      if (c && c.end < t - 60 && clip.state !== "loading") S.clips.delete(id);
    }
  }

  let cueIndex = null;
  function cueById(id) {
    if (!cueIndex || cueIndex.cues !== S.cues) {
      cueIndex = { cues: S.cues, map: new Map((S.cues || []).map((c) => [c.id, c])) };
    }
    return cueIndex.map.get(id);
  }

  function onSeek(t) {
    log("seek to", t.toFixed(1));
    stopClip();
    // Drop what is queued: forget clips that are not ready, so the window refills from t.
    S.gen++;
    S.inflight = 0;
    for (const [id, clip] of S.clips) if (clip.state !== "ready") S.clips.delete(id);
    S.played.clear();
    for (const c of byStart()) if (c.end <= t) S.played.add(c.id);
    const session = S.session;
    if (session) pollProgress(S.gen);
  }

  // ---------- Macedonian subtitles on the player ----------
  // The line of the cue playing now, once its Macedonian take has arrived. While ours show, the
  // site's own (English) captions are hidden so the two do not overlap.
  let subBox = null, subStyle = null;
  const SITE_CAPTIONS = ".ytp-caption-window-container, .player-timedtext";
  function renderSubs(v, t) {
    let text = "";
    if (v && S.gate && S.gate.text) text = S.gate.text;
    else if (v && S.subs && S.enabled && S.cues) {
      for (const c of byStart()) {
        if (c.start > t) break;
        if (t > c.end + 0.3) continue;
        const clip = S.clips.get(c.id);
        if (clip && clip.state === "ready" && clip.text) text = clip.text;
      }
    }
    if (!subStyle) {
      subStyle = document.createElement("style");
      (document.head || document.documentElement).appendChild(subStyle);
    }
    const hide = v && S.subs && S.enabled && S.session ? `${SITE_CAPTIONS}{display:none!important}` : "";
    if (subStyle.textContent !== hide) subStyle.textContent = hide;
    if (!text) { if (subBox) subBox.style.display = "none"; return; }
    const box = playerBox(v);
    if (!box) return;
    if (!subBox) {
      subBox = document.createElement("div");
      subBox.style.cssText = [
        "position:absolute", "left:50%", "bottom:11%", "transform:translateX(-50%)",
        "max-width:84%", "z-index:2147483646", "pointer-events:none", "text-align:center",
        "font-family:system-ui,'Segoe UI',sans-serif", "font-weight:600", "line-height:1.3",
        "color:#fff", "background:rgba(0,0,0,.72)", "padding:.25em .6em", "border-radius:.35em",
        "text-shadow:0 1px 2px #000", "white-space:pre-line",
      ].join(";");
    }
    if (subBox.parentElement !== box) {
      if (getComputedStyle(box).position === "static") box.style.position = "relative";
      box.appendChild(subBox);
    }
    const size = Math.max(15, Math.min(34, box.clientHeight * 0.042));
    subBox.style.fontSize = size.toFixed(0) + "px";
    if (subBox.textContent !== text) subBox.textContent = text;
    subBox.style.display = "block";
  }

  // ---------- button on the player ----------
  let btn = null;
  function setStatus(text, bad) { S.status = text; S.statusBad = !!bad; renderButton(); }

  function renderButton() {
    if (!titleId()) { if (btn) btn.remove(); return; }
    const v = findVideo();
    if (!v) return;
    const box = playerBox(v);
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.style.cssText = [
        "position:absolute", "top:14px", "right:14px", "z-index:2147483647",
        "font:600 13px/1 system-ui,sans-serif", "padding:7px 10px", "border-radius:16px",
        "border:1px solid rgba(255,255,255,.35)", "color:#fff", "cursor:pointer",
        "background:rgba(0,0,0,.55)", "backdrop-filter:blur(4px)", "pointer-events:auto",
      ].join(";");
      const stop = (e) => e.stopPropagation();
      ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick"].forEach((ev) => btn.addEventListener(ev, stop));
      btn.addEventListener("click", (e) => {
        e.stopPropagation(); e.preventDefault();
        audio(); // user gesture: unlocks audio
        if (alive()) chrome.storage.local.set({ enabled: !S.enabled });
      });
    }
    if (box && btn.parentElement !== box) {
      if (getComputedStyle(box).position === "static") box.style.position = "relative";
      box.appendChild(btn);
    }
    let text, title = S.label ? "Титлови: " + S.label : "";
    if (!S.enabled) text = "AJ · исклучено";
    else if (S.status) { text = "AJ · " + (S.statusBad ? "⚠" : S.status); title = S.status; }
    else if (S.serverDown) { text = "AJ · серверот не одговара…"; title = "Серверот не одговара, пробувам повторно"; }
    else if (S.progress) {
      const { done, total } = S.progress;
      const still = S.lastDone ? (Date.now() - S.lastDone.at) / 1000 : 0;
      const dots = ".".repeat(1 + Math.floor(Date.now() / 500) % 3);
      // "ahead": the next minutes are ready; the server dubs the rest as the video plays
      if (done >= total || S.progress.ahead) text = "AJ · 🇲🇰 синхронизирано";
      else if (still > 20) text = `AJ · почекај малку, се преведува${dots} ${done}/${total}`;
      else if (still > 6) text = `AJ · се подготвува${dots} ${done}/${total}`;
      else text = `AJ · ${done}/${total}`;
      if (still > 6 && done < total && !S.progress.ahead) title = "Се преведува и се снима македонскиот глас. Првите реплики земаат најмногу време.";
    } else text = "AJ";
    if (btn.textContent !== text) btn.textContent = text;
    btn.title = title + (title ? "\n" : "") + "Клик: вклучи/исклучи";
    btn.style.background = !S.enabled ? "rgba(0,0,0,.45)" : S.statusBad ? "rgba(160,30,30,.8)" : "rgba(200,16,46,.85)";
  }

  // ---------- settings and messages ----------
  chrome.storage.local.get(["enabled", "voice", "subs"]).then((s) => {
    S.enabled = s.enabled !== false;
    S.subs = s.subs !== false;
    S.voice = s.voice || "";
    kick();
  });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local") return;
    if (ch.subs) S.subs = ch.subs.newValue !== false;
    if (ch.enabled) {
      S.enabled = ch.enabled.newValue !== false;
      if (!S.enabled) resetSession(); else kick();
    }
    if (ch.voice && (ch.voice.newValue || "") !== S.voice) {
      S.voice = ch.voice.newValue || "";
      resetSession(); kick();
    }
    if (ch.server || ch.key) { resetSession(); kick(); }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "manual-cues") {
      if (!titleId()) { sendResponse({ ok: false, error: "отвори видео прво" }); return; }
      resetTitle();
      S.cues = msg.cues; S.label = msg.name; S.manual = true;
      kick();
      sendResponse({ ok: true });
    } else if (msg.type === "status") {
      // For the popup: what is happening on this tab.
      sendResponse({
        ok: true, site: SITE, video: !!titleId(), enabled: S.enabled, label: S.label,
        status: S.status, bad: !!S.statusBad, serverDown: S.serverDown, progress: S.progress,
      });
    }
  });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const timer = setInterval(tick, TICK_MS);
  function shutdown() {
    clearInterval(timer);
    S.gen++;
    stopClip();
    if (btn) btn.remove();
    if (subBox) subBox.remove();
    if (subStyle) subStyle.remove();
    releaseGate();
    if (K.full) { K.full.gain.value = 1; K.removed.gain.value = 0; }
    window.__ajContent = false; // the new copy, if injected, may take over
  }
})();
