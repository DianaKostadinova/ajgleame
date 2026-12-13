// YouTube demo: embed a cartoon, send its English subtitles to the server, and play each
// Macedonian line at its time with YouTube's own sound turned down.
(function () {
  "use strict";

  const LEAD = 10;        // ask for a line this many seconds before it starts
  const IN_FLIGHT = 2;    // at most this many line requests at once
  const LATE = 1.0;       // a line whose audio arrives later than this after its start is skipped
  const DUCK = 0;         // YouTube volume while a Macedonian line plays: the original is silent
  const FULL = 100;

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  let videos = [], video = null, player = null, playerReady = false;
  let cues = [], session = null, sessionToken = 0;
  // "By character": videos/<id>.voices.json maps a line's start in ms ("12400") to the voice that fits the
  // original speaker (made by voices/speakers.py from the cartoon's own audio). Each voice gets its
  // own server session with its own lines, so no server change is needed.
  const AUTO = "auto";
  let voiceMap = null, sessions = [];
  const cueSession = new Map();     // cue id -> the session that dubs it
  let audio = null;                 // AudioContext: decodes on load, plays after the Start click
  let dubbing = true;               // on from the start: pressing play on the cartoon is enough
  const lines = new Map();          // cue id -> {text, emotion, buffer} once fetched
  const asked = new Set();          // cue ids requested (or being requested)
  let inFlight = 0;
  let next = 0;                     // index of the next cue to play
  let waitingFor = null;            // cue that is due but whose audio has not arrived
  let current = null;               // {source, cue} playing now
  let lastT = 0, lastTick = 0, late = 0, played = 0;

  // ---- subtitles -------------------------------------------------------------------------------

  function seconds(stamp) {
    const p = stamp.trim().replace(",", ".").split(":").map(Number);
    return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
  }

  /** WebVTT -> [{id, start, end, text}], ids c1, c2, ... in time order. */
  function parseVtt(vtt) {
    const out = [];
    for (const block of vtt.replace(/\r/g, "").split(/\n{2,}/)) {
      const rows = block.split("\n");
      const i = rows.findIndex((r) => r.includes("-->"));
      if (i < 0) continue;
      const [a, b] = rows[i].split("-->");
      const text = rows.slice(i + 1).join("\n").trim();
      if (!text) continue;
      const cue = { start: seconds(a), end: seconds(b.trim().split(/\s+/)[0]), text };
      const prev = out[out.length - 1];
      if (prev && prev.text === cue.text && cue.start - prev.end < 0.1) { prev.end = cue.end; continue; }
      out.push(cue);
    }
    out.sort((x, y) => x.start - y.start);
    return out.map((c, n) => ({ id: "c" + (n + 1), ...c }));
  }

  /** Subtitle text without tags and with &nbsp; &amp; ... decoded (DOMParser runs and loads nothing). */
  function plain(text) {
    const doc = new DOMParser().parseFromString(text, "text/html");
    return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
  }

  // ---- page ------------------------------------------------------------------------------------

  function say(text) { $("msg").textContent = text || ""; }

  function showVideos() {
    const box = $("videos");
    box.innerHTML = "";
    for (const v of videos) {
      const a = document.createElement("a");
      a.href = AJ.withKey("youtube.html?v=" + encodeURIComponent(v.youtube));
      a.className = v === video ? "on" : "";
      const img = document.createElement("img");
      img.src = `https://i.ytimg.com/vi/${encodeURIComponent(v.youtube)}/mqdefault.jpg`;
      img.alt = "";
      const span = document.createElement("span");
      span.textContent = v.title;
      a.append(img, span);
      box.append(a);
    }
  }

  async function loadVoices(retry) {
    const select = $("voice");
    try {
      const voices = await AJ.api("/voices");
      select.innerHTML = "";
      // Every cartoon here is a demo the server has cast by hand: "By character" sends "auto" and
      // the server gives each line its character's voice. A voice picked below is used for all.
      select.add(new Option(AJ.t("By character", "По лик"), AUTO));
      // voices.json names them in Macedonian ("Машки глас 1"); the English page says "Male voice 1"
      const named = (n) => AJ.t(n.replace("Машки глас", "Male voice").replace("Женски глас", "Female voice"), n);
      for (const v of voices) select.add(new Option(named(v.name), v.id));
      // ?voice= wins; then a "voice" a cartoon may name in videos.json; otherwise the server's
      // default, the first in voices/voices.json
      const wanted = params.get("voice") || video.voice || AUTO;
      if (wanted === AUTO || voices.some((v) => v.id === wanted)) select.value = wanted;
      defaultVoice = voices.length ? voices[0].id : null;
    } catch (e) {
      // the server is starting or out of reach: say so, and ask again in 5 s
      if (!select.options.length) select.add(new Option(AJ.t("Default", "Основен"), ""));
      setTimeout(() => loadVoices(true), 5000);
    }
    if (!retry) select.addEventListener("change", () => startSession());
    hearVoiceButton();
  }

  // 🔊 next to the list: a few seconds of the chosen voice (sounds/voices/<id>.mp3, its own clip).
  // "By character" has no single voice, so the button waits for a voice to be picked.
  let sample = null;
  function hearVoiceButton() {
    const select = $("voice"), btn = $("hearVoice");
    if (!btn) return;
    const sync = () => {
      const id = select.value;
      btn.disabled = !id || id === AUTO;
      btn.title = btn.disabled ? AJ.t("Pick a voice from the list to hear it", "Избери глас од листата за да го слушнеш") : AJ.t("Play a few seconds of this voice", "Пушти неколку секунди од овој глас");
    };
    if (!btn.dataset.ready) {
      btn.dataset.ready = "1";
      select.addEventListener("change", () => { if (sample) sample.pause(); sync(); });
      btn.addEventListener("click", () => {
        if (sample && !sample.paused) { sample.pause(); return; }
        sample = new Audio(`sounds/voices/${encodeURIComponent(select.value)}.mp3`);
        sample.onplay = () => btn.classList.add("playing");
        sample.onpause = sample.onended = () => btn.classList.remove("playing");
        sample.play().catch(() => btn.classList.remove("playing"));
      });
    }
    sync();
  }

  function showLine(cue, line) {
    $("mk").textContent = line ? line.text : "";
    $("en").textContent = plain(cue.text);
    $("dubline").classList.toggle("speaking", !!(line && line.buffer));
  }

  // ---- server session --------------------------------------------------------------------------

  let defaultVoice = null;

  /** The voice for each cue: the menu's voice, or with "By character" the one voices.json names. */
  function voiceGroups() {
    const chosen = $("voice").value || null;
    const groups = new Map();
    for (const c of cues) {
      const v = chosen !== AUTO ? chosen
        : voiceMap ? (voiceMap[String(Math.round(c.start * 1000))] || defaultVoice) : AUTO;
      if (!groups.has(v)) groups.set(v, []);
      groups.get(v).push(c);
    }
    return groups;
  }

  async function startSession() {
    const token = ++sessionToken;
    stopLine();
    lines.clear(); asked.clear(); inFlight = 0; waitingFor = null; session = null;
    sessions = []; cueSession.clear();
    late = 0; played = 0;
    $("stat").textContent = AJ.t("Sending the subtitles…", "Се праќаат титловите…");
    try {
      const made = await Promise.all([...voiceGroups()].map(async ([voice, group]) => {
        const r = await AJ.api("/sessions", {
          method: "POST",
          json: { source: "youtube", title_id: video.youtube, lang: "mk", voice, cues: group },
        });
        return [r.session, group];
      }));
      if (token !== sessionToken) return;
      for (const [id, group] of made) {
        sessions.push(id);
        for (const c of group) cueSession.set(c.id, id);
      }
      session = sessions[0];
      seek(playerTime());
      watchProgress(token);
    } catch (e) {
      $("stat").textContent = AJ.t("Could not start dubbing.", "Синхронизацијата не можеше да почне.");
      say(e.status === 401
        ? AJ.t("The server needs the demo key: open this page from its ?key= link.", "На серверот му треба демо клучот: отвори ја страницата од нејзиниот ?key= линк.")
        : AJ.t("Server error: ", "Грешка на серверот: ") + e.message);
    }
  }

  async function watchProgress(token) {
    while (token === sessionToken) {
      try {
        const all = await Promise.all(sessions.map((id) => AJ.api(`/sessions/${id}/progress`)));
        if (token !== sessionToken) return;
        const p = all.reduce((a, b) => ({ done: a.done + b.done, total: a.total + b.total,
                                          failed: (a.failed || 0) + (b.failed || 0) }));
        const pct = p.total ? Math.round((100 * p.done) / p.total) : 0;
        $("bar").style.width = pct + "%";
        let text = AJ.t(`${p.done} of ${p.total} lines dubbed`, `${p.done} од ${p.total} реплики готови`);
        if (p.failed) text += AJ.t(`, ${p.failed} failed`, `, ${p.failed} неуспешни`);
        if (played) text += AJ.t(` · ${played} played`, ` · ${played} пуштени`);
        if (late) text += AJ.t(`, ${late} too late`, `, ${late} задоцнети`);
        $("stat").textContent = text;
      } catch (e) {
        if (e.status === 404) { startSession(); return; }   // the server restarted
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  function decode(b64) {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return audio.decodeAudioData(bytes.buffer);
  }

  async function fetchLine(cue) {
    const token = sessionToken;
    asked.add(cue.id);
    inFlight++;
    try {
      const r = await AJ.api(`/sessions/${cueSession.get(cue.id)}/cues/${encodeURIComponent(cue.id)}?at=${playerTime().toFixed(1)}`);
      const buffer = r.wav ? await decode(r.wav) : null;
      if (token !== sessionToken) return;
      lines.set(cue.id, { text: r.text, emotion: r.emotion, buffer });
      if (waitingFor === cue) {
        waitingFor = null;
        if (playerTime() - cue.start <= LATE + 0.5) playLine(cue);
        else late++;
      }
    } catch (e) {
      if (token === sessionToken) asked.delete(cue.id);  // 504 (still dubbing) or a hiccup: ask again
      if (e.status === 404) startSession();
    } finally {
      if (token === sessionToken) inFlight--;
    }
  }

  // ---- playback --------------------------------------------------------------------------------

  function playerTime() {
    return player && playerReady && player.getCurrentTime ? player.getCurrentTime() || 0 : 0;
  }

  function stopLine() {
    if (current) {
      current.source.onended = null;
      try { current.source.stop(); } catch (e) { /* already stopped */ }
      current = null;
    }
    $("dubline").classList.remove("speaking");
  }

  // The original is silent whenever someone speaks in it (a subtitle is on screen), not only while our
  // clip plays: a Macedonian line shorter than the English one, a line with no Macedonian, or one
  // that is late must not let the English voice through. Music between lines still plays.
  const isSound = (c) => /^\s*[\[(].*[\])]\s*$/s.test(c.text) || !/[a-z]/.test(c.text);
  let volume = null;
  function speaking(t) {
    return cues.some((c) => !isSound(c) && t >= c.start - 0.15 && t <= c.end + 0.25);
  }
  function setVolume(v) {
    if (v !== volume && player && playerReady) { player.setVolume(v); volume = v; }
  }

  function playLine(cue) {
    const line = lines.get(cue.id);
    if (!line) return;
    stopLine();
    showLine(cue, line);
    if (!line.buffer || !dubbing) return;
    const source = audio.createBufferSource();
    source.buffer = line.buffer;
    source.connect(audio.destination);
    source.onended = () => {
      if (current && current.source === source) {
        current = null;
        $("dubline").classList.remove("speaking");
      }
    };
    current = { source, cue };
    setVolume(DUCK);
    source.start();
    played++;
  }

  /** The playhead jumped (or a new session started): pick up from t. */
  function seek(t) {
    stopLine();
    waitingFor = null;
    next = cues.findIndex((c) => c.start >= t - 0.2);
    if (next < 0) next = cues.length;
    lastT = t;
  }

  function tick() {
    if (!session || !playerReady) return;
    const now = performance.now() / 1000;
    const t = playerTime();
    const state = player.getPlayerState();
    const expected = lastT + (state === YT.PlayerState.PLAYING ? (now - lastTick) * (player.getPlaybackRate() || 1) : 0);
    if (Math.abs(t - expected) > 1.2) seek(t);
    lastT = t; lastTick = now;

    // ask for the lines coming up, nearest first
    for (let i = next; i < cues.length && inFlight < IN_FLIGHT; i++) {
      const c = cues[i];
      if (c.start > t + LEAD) break;
      if (!asked.has(c.id)) fetchLine(c);
    }

    setVolume(dubbing && (current || speaking(t)) ? DUCK : FULL);
    if (!dubbing || state !== YT.PlayerState.PLAYING) return;
    while (next < cues.length && cues[next].start <= t) {
      const cue = cues[next++];
      if (t - cue.start > LATE + 0.5) continue;           // long past (a seek landed mid-way)
      if (lines.has(cue.id)) playLine(cue);
      else { waitingFor = cue; showLine(cue, null); }
    }
  }

  async function toggleDubbing() {
    if (audio.state === "suspended") await audio.resume();
    dubbing = !dubbing;
    $("start").textContent = dubbing ? AJ.t("■ Stop dubbing", "■ Запри") : AJ.t("▶ Start dubbing", "▶ Почни синхронизација");
    if (dubbing) {
      seek(playerTime());
      player.playVideo();
    } else {
      stopLine();
    }
  }

  function onState(e) {
    // a click on the cartoon's play button counts as a click on this page too, so the sound may start
    if (e.data === YT.PlayerState.PLAYING) audio.resume();
    else if (e.data === YT.PlayerState.PAUSED || e.data === YT.PlayerState.BUFFERING) audio.suspend();
    else if (e.data === YT.PlayerState.ENDED) { stopLine(); }
  }


  // ---- start -----------------------------------------------------------------------------------

  window.onYouTubeIframeAPIReady = function () {
    window.ytReady = true;
    if (video) makePlayer();
  };

  /** Our line goes under the video; YouTube's own English captions would only get in the way. */
  function hideYouTubeCaptions() {
    try {
      player.setOption("captions", "track", {});
      player.unloadModule("captions");
    } catch (e) { /* not loaded yet */ }
  }

  function makePlayer() {
    if (player) return;
    player = new YT.Player("player", {
      videoId: video.youtube,
      playerVars: { rel: 0, playsinline: 1, cc_load_policy: 0, modestbranding: 1 },
      events: {
        onReady: () => {
          playerReady = true;
          $("start").disabled = false;
          hideYouTubeCaptions();
        },
        onApiChange: hideYouTubeCaptions,   // the captions module loads after onReady
        onStateChange: onState,
        onError: () => say(AJ.t("YouTube would not play this video here. Pick another cartoon.", "YouTube не го пушта ова видео тука. Избери друг цртан.")),
      },
    });
  }

  async function main() {
    try {
      videos = await (await fetch(AJ.withKey("videos/videos.json"))).json();
    } catch (e) {
      $("stat").textContent = AJ.t("No cartoons yet.", "Уште нема цртани.");
      say("site/videos/videos.json is missing.");
      return;
    }
    video = videos.find((v) => v.youtube === params.get("v")) || videos[0];
    if (!video) { say("site/videos/videos.json is empty."); return; }
    document.title = `${video.title} · ${AJ.t("AJgledame", "Ај гледаме")}`;
    $("title").textContent = video.title;
    showVideos();
    if (window.ytReady) makePlayer();

    try {
      const res = await fetch(AJ.withKey(video.vtt));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      cues = parseVtt(await res.text());
    } catch (e) {
      say(AJ.t(`Could not load the subtitles (${video.vtt}).`, `Титловите не можеа да се вчитаат (${video.vtt}).`));
      return;
    }
    if (!cues.length) { say(AJ.t("The subtitle file has no lines.", "Фајлот со титлови нема реплики.")); return; }
    audio = new AudioContext();   // starts suspended; the Start click resumes it
    try {
      const res = await fetch(AJ.withKey(`videos/${encodeURIComponent(video.youtube)}.voices.json`));
      if (res.ok) voiceMap = await res.json();
    } catch (e) { voiceMap = null; }
    await loadVoices();
    $("start").addEventListener("click", toggleDubbing);
    $("start").textContent = AJ.t("■ Stop dubbing", "■ Запри");
    await startSession();
    setInterval(tick, 50);
  }

  document.addEventListener("DOMContentLoaded", main);
})();
