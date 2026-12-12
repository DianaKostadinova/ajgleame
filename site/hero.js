// The hero card: a short official Friends clip embedded from YouTube (TBS's own channel, the
// video stays on YouTube), with its first lines dubbed by our server, a voice per character.
// Only our Macedonian lines and when they start are kept here, not the show's script.
(function () {
  "use strict";
  const VIDEO = "7dVyEbHRTlU";          // Friends: Chandler Quits His Job (Season 1 Clip) | TBS
  const END = 15.3;                      // stop after the fifth line
  // Each character keeps one voice: Phoebe in Mila's, Chandler in Marko's.
  const LINES = [
    { at: 3.57, who: "Фиби", mk: "Еј, сите, сите, Чендлер доаѓа.", wav: "sounds/friends-1.wav" },
    { at: 6.14, who: "Фиби", mk: "Има неверојатна вест.", wav: "sounds/friends-2.wav" },
    { at: 8.07, who: "Фиби", mk: "Сите да се однесуваме како, знаете…", wav: "sounds/friends-3.wav" },
    { at: 10.98, who: "Чендлер", mk: "Еј.", wav: "sounds/friends-4a.wav" },
    { at: 11.95, who: "Фиби", mk: "Добро, заборави.", wav: "sounds/friends-4b.wav" },
    { at: 13.2, who: "Фиби", mk: "Но ќе беше навистина добро.", wav: "sounds/friends-5.wav" },
  ];
  const $ = (id) => document.getElementById(id);
  const audio = LINES.map((l) => Object.assign(new Audio(l.wav), { preload: "auto" }));
  let player = null, next = 0, timer = null, speaking = null;

  function show(mk, muted) {
    $("hero-mk").textContent = mk || "";
    $("hero-sub").textContent = mk || "";
    $("hero-sub").hidden = !mk;
    $("hero-orig").classList.toggle("on", !!muted);
  }

  function speak(i) {
    const a = audio[i];
    if (speaking && speaking !== a) speaking.pause();
    speaking = a;
    player.mute();
    show(`${LINES[i].who}: ${LINES[i].mk}`, true);
    a.currentTime = 0;
    a.onended = () => { if (speaking === a) { speaking = null; player.unMute(); $("hero-orig").classList.remove("on"); } };
    a.play().catch(() => { player.unMute(); show(AJ.t("Press 🔊 to hear the Macedonian", "Кликни 🔊 за да го слушнеш македонскиот"), false); });
  }

  function tick() {
    const t = player.getCurrentTime();
    if (t >= END) { stop(true); return; }
    while (next < LINES.length && LINES[next].at <= t) {
      if (t - LINES[next].at < 0.8) speak(next);
      next++;
    }
  }

  function stop(finished) {
    clearInterval(timer); timer = null;
    if (speaking) { speaking.pause(); speaking = null; }
    if (player) { player.unMute(); if (finished) { player.pauseVideo(); player.seekTo(0, true); } }
    show("", false);
    $("hear").classList.remove("playing");
  }

  function play() {
    if (!player) return;
    // a click on our own button lets the page play sound; unlock every line now
    audio.forEach((a) => { a.muted = true; a.play().then(() => { a.pause(); a.muted = false; a.currentTime = 0; }).catch(() => { a.muted = false; }); });
    next = 0;
    player.seekTo(0, true);
    player.playVideo();
    $("hear").classList.add("playing");
  }

  function onState(e) {
    if (e.data === YT.PlayerState.PLAYING) {
      const t = player.getCurrentTime();
      next = LINES.findIndex((l) => l.at > t - 0.2);
      if (next < 0) next = LINES.length;
      if (!timer) timer = setInterval(tick, 100);
    } else if (e.data === YT.PlayerState.PAUSED || e.data === YT.PlayerState.ENDED) {
      clearInterval(timer); timer = null;
      if (speaking) { speaking.pause(); speaking = null; player.unMute(); }
      $("hero-orig").classList.remove("on");
    }
  }

  /** Our Macedonian line goes under the video; YouTube's English captions would cover it. */
  function noCaptions() {
    try { player.unloadModule("captions"); player.setOption("captions", "track", {}); } catch (e) { /* not loaded yet */ }
  }

  const ready = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = function () {
    if (ready) ready();
    player = new YT.Player("hero-player", {
      videoId: VIDEO,
      playerVars: { rel: 0, modestbranding: 1, playsinline: 1, cc_load_policy: 0, iv_load_policy: 3, end: Math.ceil(END) + 1 },
      events: { onReady: noCaptions, onApiChange: noCaptions, onStateChange: onState },
    });
  };
  document.addEventListener("DOMContentLoaded", () => $("hear").addEventListener("click", play));
})();
