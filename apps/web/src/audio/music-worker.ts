/// <reference lib="webworker" />
import { renderM4a, renderSequence, Sdat, SparseMemory, type RenderedSong, type SoundKit } from '@awm/rom';

/** Renders the ROMs' music off the main thread (a song takes about a second). */
export type MusicRequest = { type: 'kit'; kit: SoundKit } | { type: 'render'; key: string; game: string; id: number; seconds: number };

const players = new Map<string, (id: number, seconds: number) => RenderedSong | null>();

self.onmessage = (e: MessageEvent<MusicRequest>) => {
  const m = e.data;
  if (m.type === 'kit') {
    const kit = m.kit;
    if (kit.game === 'awds') {
      const sdat = new Sdat(kit.sdat);
      // 22 kHz keeps a three-minute song near 30 MB; the samples rarely go higher.
      players.set(kit.game, (id, seconds) => renderSequence(sdat, id, seconds, 22050));
    } else {
      const mem = new SparseMemory(kit.segments);
      players.set(kit.game, (id, seconds) => (kit.m4aSongs[id] ? renderM4a(mem, kit.driver, kit.m4aSongs[id], seconds, 22050) : null));
    }
    return;
  }
  const song = players.get(m.game)?.(m.id, m.seconds) ?? null;
  if (!song) {
    postMessage({ key: m.key, song: null });
    return;
  }
  postMessage({ key: m.key, song }, [song.left.buffer, song.right.buffer]);
};
