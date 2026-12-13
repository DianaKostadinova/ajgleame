// The album under How to use it: real recordings of the extension, one at a time.
// Arrows, dots, the keyboard (← →) and a swipe turn it; the video you leave is paused.
(function () {
  "use strict";
  document.addEventListener("DOMContentLoaded", () => {
    const album = document.getElementById("album");
    if (!album) return;
    const slides = [...album.querySelectorAll(".album-slide")];
    const dots = album.querySelector(".album-dots");
    let at = 0;

    slides.forEach((s, i) => {
      const d = document.createElement("button");
      d.type = "button";
      d.setAttribute("role", "tab");
      d.setAttribute("aria-label", `${i + 1} / ${slides.length}`);
      d.addEventListener("click", () => show(i));
      dots.append(d);
    });

    function show(i) {
      const n = (i + slides.length) % slides.length;
      if (n === at && dots.children[n].getAttribute("aria-selected") === "true") return;
      const dir = n > at || (at === slides.length - 1 && n === 0) ? 1 : -1;
      const old = slides[at].querySelector("video");
      old.pause();
      slides[at].hidden = true;
      slides[at].removeAttribute("aria-current");
      at = n;
      slides[at].style.setProperty("--from", `${dir * 24}px`);
      slides[at].hidden = false;
      slides[at].setAttribute("aria-current", "true");
      const v = slides[at].querySelector("video");
      if (v.preload === "none") v.preload = "metadata";
      [...dots.children].forEach((d, k) => d.setAttribute("aria-selected", k === at ? "true" : "false"));
    }

    album.querySelector(".prev").addEventListener("click", () => show(at - 1));
    album.querySelector(".next").addEventListener("click", () => show(at + 1));
    album.addEventListener("keydown", (e) => {
      if (e.target.tagName === "VIDEO") return;   // the player keeps its own arrow keys
      if (e.key === "ArrowLeft") show(at - 1);
      if (e.key === "ArrowRight") show(at + 1);
    });
    // swipe on touch screens; a short tap still reaches the video
    let x0 = null;
    album.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    album.addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 50) show(at + (dx < 0 ? 1 : -1));
    });
    [...dots.children].forEach((d, k) => d.setAttribute("aria-selected", k === 0 ? "true" : "false"));
  });
})();
