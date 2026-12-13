// The album under How to use it: real recordings of the extension, in a ring.
// The one in front is big and plays; its neighbours stand smaller and turned at its sides.
// A click on a neighbour, an arrow, a dot, the arrow keys or a swipe turns the ring.
// Only one plays at a time: turning pauses the one that leaves the front.
(function () {
  "use strict";
  document.addEventListener("DOMContentLoaded", () => {
    const album = document.getElementById("album");
    if (!album) return;
    const items = [...album.querySelectorAll(".album-item")];
    const videos = items.map((li) => li.querySelector("video"));
    const dots = album.querySelector(".album-dots");
    const n = items.length;
    let at = 0;

    // where each place in the ring stands: sideways (% of the front one's width), size, turn
    const PLACE = { 0: [0, 1, 0], 1: [62, 0.72, -28], 2: [104, 0.5, -40] };
    function place() {
      items.forEach((li, i) => {
        let d = (i - at + n) % n;
        if (d > n / 2) d -= n;               // the shorter way round
        const p = PLACE[Math.abs(d)];
        if (!p) { li.dataset.pos = "far"; li.style.transform = "scale(.4)"; videos[i].controls = false; return; }
        const s = Math.sign(d);
        li.dataset.pos = String(d);
        li.style.transform = `translateX(${s * p[0]}%) scale(${p[1]}) rotateY(${s * p[2]}deg)`;
        li.setAttribute("aria-hidden", d === 0 ? "false" : "true");
        videos[i].tabIndex = d === 0 ? 0 : -1;
        videos[i].controls = d === 0;
      });
      [...dots.children].forEach((b, k) => b.setAttribute("aria-selected", k === at ? "true" : "false"));
      room();
    }
    // the stage leaves room under the ring for the front video's caption
    const stage = album.querySelector(".album-stage");
    function room() {
      const cap = items[at].querySelector(".album-cap");
      stage.style.setProperty("--cap", `${(cap ? cap.offsetHeight : 0) + 12}px`);
    }
    window.addEventListener("resize", room);
    function go(i) {
      i = (i + n) % n;
      if (i === at) return;
      videos[at].pause();
      at = i;
      if (videos[at].preload === "none") videos[at].preload = "metadata";
      place();
    }

    items.forEach((li, i) => {
      li.addEventListener("click", (e) => { if (i !== at) { e.preventDefault(); go(i); } });
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", `${i + 1} / ${n}`);
      b.addEventListener("click", () => go(i));
      dots.append(b);
    });
    for (const v of videos) v.addEventListener("play", () => { for (const o of videos) if (o !== v) o.pause(); });
    album.querySelector(".prev").addEventListener("click", () => go(at - 1));
    album.querySelector(".next").addEventListener("click", () => go(at + 1));
    album.addEventListener("keydown", (e) => {
      if (e.target.tagName === "VIDEO") return;   // the player keeps its own arrow keys
      if (e.key === "ArrowLeft") go(at - 1);
      if (e.key === "ArrowRight") go(at + 1);
    });
    let x0 = null;
    album.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    album.addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 50) go(at + (dx < 0 ? 1 : -1));
    });
    place();
  });
})();
