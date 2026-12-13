// The album under How to use it: real recordings of the extension, all shown in a grid.
// Only one plays at a time: starting one pauses the others.
(function () {
  "use strict";
  document.addEventListener("DOMContentLoaded", () => {
    const album = document.getElementById("album");
    if (!album) return;
    const videos = [...album.querySelectorAll("video")];
    for (const v of videos) {
      v.addEventListener("play", () => { for (const o of videos) if (o !== v) o.pause(); });
    }
  });
})();
