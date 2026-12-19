// Optional voice-line files. Drop recordings into src/audio/voice/ (e.g. box-box.mp3); Vite bundles whatever is
// there at build time. A line with no file simply isn't requested (no 404s), and the game shows subtitles only.
const files = import.meta.glob('./voice/*.{mp3,ogg,m4a,wav}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

/** URL of the bundled voice line `name` (file name without extension), or null when there is no such file. */
export function voiceUrl(name: string): string | null {
  for (const k in files) {
    const base = k.slice(k.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    if (base === name) return files[k];
  }
  return null;
}
