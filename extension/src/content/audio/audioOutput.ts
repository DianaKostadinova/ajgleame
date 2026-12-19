let context: AudioContext | null = null;

/** The one audio context. Browsers keep it silent until the viewer has clicked on the page. */
export function getAudioContext(): AudioContext {
  context ??= new AudioContext();
  if (context.state === "suspended") context.resume().catch(() => {});
  return context;
}

export function decodeWav(base64: string): Promise<AudioBuffer> {
  const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  return getAudioContext().decodeAudioData(bytes.buffer);
}
