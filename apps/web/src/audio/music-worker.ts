/// <reference lib="webworker" />
import { renderSequence, Sdat } from '@awm/rom';

/** Renders the ROM's music off the main thread (a song takes about a second). */
export type MusicRequest = { type: 'kit'; sdat: Uint8Array } | { type: 'render'; id: number; seconds: number };

let sdat: Sdat | null = null;

self.onmessage = (e: MessageEvent<MusicRequest>) => {
  const m = e.data;
  if (m.type === 'kit') {
    sdat = new Sdat(m.sdat);
    return;
  }
  // 22 kHz keeps a three-minute song near 30 MB; the samples rarely go higher.
  const song = sdat ? renderSequence(sdat, m.id, m.seconds, 22050) : null;
  if (!song) {
    postMessage({ id: m.id, song: null });
    return;
  }
  postMessage({ id: m.id, song }, [song.left.buffer, song.right.buffer]);
};
