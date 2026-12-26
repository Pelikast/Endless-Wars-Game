/** Woods and mountains, in small clusters as the games' maps have them. */
import type { TerrainId } from '@awm/engine';
import type { Board, Spot } from './grid.js';
import type { Draw } from './random.js';

/** Grows clusters of `terrain` on plain tiles until about `share` of the board holds it. */
export function scatter(board: Board, draw: Draw, terrain: TerrainId, share: number, cluster: [number, number]): void {
  const target = Math.round(board.length * board.width * share);
  const plain = ([u, v]: Spot) => board.terrain(u, v) === 'plain';
  let placed = 0;
  for (let guard = 0; placed < target && guard < 200; guard++) {
    const open = board.spots().filter(plain);
    if (!open.length) return;
    const patch: Spot[] = [draw.pick(open)];
    const size = draw.between(...cluster);
    while (patch.length < size) {
      const near = patch.flatMap(([u, v]) => board.neighbours(u, v)).filter((s) => plain(s) && !patch.some((p) => p[0] === s[0] && p[1] === s[1]));
      if (!near.length) break;
      patch.push(draw.pick(near));
    }
    for (const [u, v] of patch) {
      if (!plain([u, v])) continue;
      board.paint(u, v, terrain);
      placed += 2;
    }
  }
}
