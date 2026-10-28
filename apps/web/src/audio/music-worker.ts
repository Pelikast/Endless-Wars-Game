/// <reference lib="webworker" />
import { renderM4a, renderSequence, Sdat, SparseMemory, type RenderedSong, type SoundKit } from '@awm/rom';

/**
 * Renders the ROMs' music off the main thread (a song takes about a second). The page sends
 * each kit once, then render requests; every request gets one reply with the same key, its
 * song or null (no such song, or no kit for that game).
 */
export type MusicRequest = { type: 'kit'; kit: SoundKit } | { type: 'render'; key: string; game: string; id: number; seconds: number };
export type MusicReply = { key: string; song: RenderedSong | null };

const reply = (r: MusicReply, transfer: Transferable[] = []) => postMessage(r, transfer);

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
      players.set(kit.game, (id, seconds) => {
        const song = kit.m4aSongs[id];
        return song ? renderM4a(mem, kit.driver, song, seconds, 22050) : null;
      });
    }
    return;
  }
  const song = players.get(m.game)?.(m.id, m.seconds) ?? null;
  reply({ key: m.key, song }, song ? [song.left.buffer, song.right.buffer] : []);
};
