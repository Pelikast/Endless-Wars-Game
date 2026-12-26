/** Seas: their shape, their beaches and reefs, and the clean-up that keeps them looking drawn by hand. */
import { isProperty, type TerrainId } from '@awm/engine';
import type { Board, Spot } from './grid.js';
import type { Draw } from './random.js';

export const isWater = (t: TerrainId): boolean => t === 'sea' || t === 'reef';

/** A sea along one long side (both, when the board turns): bays and headlands two tiles wide or more, around `depth`. */
export function seaBand(board: Board, draw: Draw, depth: number): void {
  let d = depth;
  let run = 0;
  for (let u = 0; u * 2 < board.length; u++, run--) {
    if (run <= 0) {
      d = Math.max(depth - 1, Math.min(depth + 1, d + draw.pick([-1, 1])));
      run = draw.between(2, 3);
    }
    for (let v = 0; v < d; v++) board.paint(u, v, 'sea');
  }
}

/** Whether (u, v) belongs to a 2 x 2 block of water; off the board counts as water (the sea goes on). */
export function inOpenWater(board: Board, u: number, v: number): boolean {
  const wet = (a: number, b: number) => !board.inside(a, b) || isWater(board.terrain(a, b));
  return [-1, 1].some((du) => [-1, 1].some((dv) => wet(u + du, v) && wet(u, v + dv) && wet(u + du, v + dv)));
}

/** One-tile channels become land, and lone land tiles in the sea are drowned: ships and coasts need room. */
export function tidyWater(board: Board): void {
  for (let changed = true; changed; ) {
    changed = false;
    for (const [u, v] of board.spots()) {
      const t = board.terrain(u, v);
      if (t === 'sea' && !inOpenWater(board, u, v)) {
        board.paint(u, v, 'plain');
        changed = true;
      } else if (!isWater(t) && !isProperty(t) && t !== 'bridge' && t !== 'road' && board.neighbours(u, v).every(([a, b]) => isWater(board.terrain(a, b)))) {
        board.paint(u, v, 'sea');
        changed = true;
      }
    }
  }
}

/** Beaches: runs of shoal on the coast's plain tiles, where Landers call. */
export function beaches(board: Board, draw: Draw, percent: number): void {
  const coast = board.spots().filter(([u, v]) => board.homeHalf(u) && board.terrain(u, v) === 'plain' && board.touches(u, v, isWater));
  let want = Math.round((coast.length * percent) / 100);
  while (want > 0) {
    const open = coast.filter(([u, v]) => board.terrain(u, v) === 'plain');
    if (!open.length) return;
    let at: Spot | undefined = draw.pick(open);
    for (let run = draw.between(1, 3); at && run > 0 && want > 0; run--, want--) {
      const [u, v]: Spot = at;
      board.paint(u, v, 'shoal');
      at = board.neighbours(u, v).find(([a, b]) => board.terrain(a, b) === 'plain' && board.touches(a, b, isWater));
    }
  }
}

/** A few reefs out at sea, away from every coast. */
export function reefs(board: Board, draw: Draw, pairs: number): void {
  for (let i = 0; i < pairs; i++) {
    const open = board.spots().filter(([u, v]) => board.terrain(u, v) === 'sea' && board.neighbours(u, v).every(([a, b]) => board.terrain(a, b) === 'sea'));
    if (!open.length) return;
    board.paint(...draw.pick(open), 'reef');
  }
}
