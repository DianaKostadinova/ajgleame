/** The biggest video on the page that has loaded: previews and thumbnails are smaller. */
export function findLargestVideo(): HTMLVideoElement | null {
  const videos = Array.from(document.querySelectorAll("video"));
  const area = (video: HTMLVideoElement): number => {
    const { width, height } = video.getBoundingClientRect();
    return width * height;
  };
  const loaded = videos.filter((video) => video.readyState > 0 && area(video) > 0);
  return loaded.sort((a, b) => area(b) - area(a))[0] ?? videos[0] ?? null;
}
