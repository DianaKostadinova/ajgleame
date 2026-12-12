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
  let dubbing = false;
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

  async function loadVoices() {
    const select = $("voice");
    try {
      const voices = await AJ.api("/voices");
      if (voiceMap) select.add(new Option(AJ.t("By character (auto)", "По лик (автоматски)"), AUTO));
      for (const v of voices) select.add(new Option(v.name, v.id));
      // ?voice= wins; then a "voice" a cartoon may name in videos.json; otherwise the server's
      // default, the first in voices/voices.json
      const wanted = params.get("voice") || video.voice || (voiceMap ? AUTO : null);
      if (wanted && (voices.some((v) => v.id === wanted) || (wanted === AUTO && voiceMap))) select.value = wanted;
      defaultVoice = voices.length ? voices[0].id : null;
    } catch (e) {
      select.add(new Option(AJ.t("Default", "Основен"), ""));
    }
    select.addEventListener("change", () => startSession());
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
      const v = chosen === AUTO ? (voiceMap[String(Math.round(c.start * 1000))] || defaultVoice) : chosen;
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
    if (player && playerReady) player.setVolume(FULL);
    $("dubline").classList.remove("speaking");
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
        player.setVolume(FULL);
        $("dubline").classList.remove("speaking");
      }
    };
    current = { source, cue };
    player.setVolume(DUCK);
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
    if (e.data === YT.PlayerState.PLAYING) audio.resume();
    else if (e.data === YT.PlayerState.PAUSED || e.data === YT.PlayerState.BUFFERING) audio.suspend();
    else if (e.data === YT.PlayerState.ENDED) { stopLine(); if (learning) finishLearning(); }
  }

  // ---- learning the voices ---------------------------------------------------------------------
  // "Научи ги гласовите": the page records its own tab's sound (the user shares it) while the
  // cartoon plays once, measures the pitch of the original voice during every subtitle line and
  // keeps, in this browser, which voice fits each line: low -> Marko, higher -> Elena, highest ->
  // Mila. Only the pitch is kept, never the sound. Same thresholds as voices/speakers.py.

  const MAN_BELOW = 165, WOMAN_BELOW = 265;
  const learnKey = () => "aj_voices_" + video.youtube;
  let learning = null;

  function learnt() {
    try {
      const map = JSON.parse(localStorage.getItem(learnKey()) || "null");
      return map && Object.keys(map).length ? map : null;
    } catch (e) { return null; }
  }

  /** Pitch in Hz of one frame (16 kHz), or 0 when it is quiet or not a voice. */
  function pitch(f) {
    let e = 0, mean = 0;
    for (let i = 0; i < f.length; i++) mean += f[i];
    mean /= f.length;
    for (let i = 0; i < f.length; i++) { f[i] -= mean; e += f[i] * f[i]; }
    if (Math.sqrt(e / f.length) < 0.01) return 0;
    let best = 0, lag = 0;
    for (let k = 32; k <= 229; k++) {               // 500 .. 70 Hz
      let ac = 0;
      for (let i = 0; i + k < f.length; i++) ac += f[i] * f[i + k];
      if (ac > best) { best = ac; lag = k; }
    }
    return best / e > 0.45 ? 16000 / lag : 0;
  }

  async function toggleLearning() {
    if (learning) return finishLearning();
    if (dubbing) await toggleDubbing();
    let stream;
    try {
      say(AJ.t("In Chrome's window pick this tab and turn on \"Share tab audio\".", "Во прозорецот на Chrome избери го ова јазиче и вклучи „Share tab audio“."));
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true, audio: true, preferCurrentTab: true, selfBrowserSurface: "include", systemAudio: "exclude",
      });
    } catch (e) {
      say(AJ.t("No sound shared, so nothing was learnt.", "Звукот не е споделен, па ништо не е научено."));
      return;
    }
    stream.getVideoTracks().forEach((t) => t.stop());
    if (!stream.getAudioTracks().length) {
      say(AJ.t("The tab's sound was not shared: try again and turn on \"Share tab audio\".", "Звукот на јазичето не е споделен: пробај пак и вклучи „Share tab audio“."));
      return;
    }
    const ctx = new AudioContext();
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const step = Math.max(1, Math.round(ctx.sampleRate / 16000));
    const frames = [];                               // [player time, Hz]
    let buf = [];
    proc.onaudioprocess = (ev) => {
      if (player.getPlayerState() !== YT.PlayerState.PLAYING) { buf = []; return; }
      const t = playerTime() - 4096 / ctx.sampleRate;
      const x = ev.inputBuffer.getChannelData(0);
      for (let i = 0; i < x.length; i += step) buf.push(x[i]);
      while (buf.length >= 640) {                    // 40 ms frames every 10 ms
        frames.push([t, pitch(Float32Array.from(buf.slice(0, 640)))]);
        buf = buf.slice(160);
      }
    };
    src.connect(proc);
    proc.connect(ctx.destination);                   // a ScriptProcessor only runs when connected
    learning = { stream, ctx, frames };
    $("learn").textContent = AJ.t("■ Done", "■ Готово");
    player.setVolume(FULL);
    player.seekTo(0, true);
    player.playVideo();
    say(AJ.t("Listening… let the cartoon play to the end (or press Done).", "Слушам… остави го цртанот до крај (или кликни Готово)."));
  }

  function finishLearning() {
    const { stream, ctx, frames } = learning;
    learning = null;
    stream.getTracks().forEach((t) => t.stop());
    ctx.close();
    $("learn").textContent = AJ.t("🎧 Learn the voices", "🎧 Научи ги гласовите");
    const map = {}, counts = { marko: 0, elena: 0, mila: 0 };
    for (const c of cues) {
      const hz = frames.filter(([t, f]) => f > 0 && t >= c.start && t <= c.end).map(([, f]) => f).sort((a, b) => a - b);
      if (hz.length < 15) continue;                  // music, a noise, a whisper: the default voice
      const f0 = hz[hz.length >> 1];
      const v = f0 < MAN_BELOW ? "marko" : f0 < WOMAN_BELOW ? "elena" : "mila";
      map[String(Math.round(c.start * 1000))] = v;
      counts[v]++;
    }
    const n = Object.keys(map).length;
    if (!n) { say(AJ.t("No voices heard: was the cartoon's sound on and shared?", "Не се слушнаа гласови: дали звукот на цртанот беше вклучен и споделен?")); return; }
    localStorage.setItem(learnKey(), JSON.stringify(map));
    voiceMap = map;
    const select = $("voice");
    if (![...select.options].some((o) => o.value === AUTO)) select.add(new Option(AJ.t("By character (auto)", "По лик (автоматски)"), AUTO), 0);
    select.value = AUTO;
    say(AJ.t(`Learnt ${n} of ${cues.length} lines: Marko ${counts.marko}, Elena ${counts.elena}, Mila ${counts.mila}. Press Start dubbing.`,
              `Научени ${n} од ${cues.length} реплики: Марко ${counts.marko}, Елена ${counts.elena}, Мила ${counts.mila}. Кликни Почни синхронизација.`));
    player.pauseVideo();
    player.seekTo(0, true);
    startSession();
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
    document.title = `AJgleame: ${video.title}`;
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
    if (!voiceMap) voiceMap = learnt();
    await loadVoices();
    $("learn").disabled = !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia;
    $("learn").addEventListener("click", toggleLearning);
    $("start").addEventListener("click", toggleDubbing);
    await startSession();
    setInterval(tick, 50);
  }

  document.addEventListener("DOMContentLoaded", main);
})();
