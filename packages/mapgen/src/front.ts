/**
 * The line between the two armies that rivers and mountain ridges follow: a column per row, wandering
 * a little, with its crossings chosen first so that they stay straight. With a turning board it is one
 * line through the centre; with a mirrored one, a line `gap` tiles short of the middle and its reflection.
 */
import type { Board } from './grid.js';
import type { Draw } from './random.js';

export interface FrontLine {
  /** The line's column in each row. */
  columns: number[];
  /** Rows where it can be crossed, spread over the board. */
  crossings: number[];
}

/** Rows to cross at: one near the middle and one towards a side (and its reflection by the symmetry). */
function crossingRows(board: Board, draw: Draw): number[] {
  const w = board.width;
  const side = draw.between(1, Math.max(1, Math.floor(w / 4)));
  if (board.symmetry === 'rotate') {
    // A line through the centre of a turning board: the reflected row crosses the other half.
    const rows = [side, w - 1 - side];
    if (w % 2 === 1 && board.length % 2 === 1 && w >= 11 && draw.chance(50)) rows.push((w - 1) / 2);
    return rows;
  }
  return [side, w - 1 - side - draw.between(0, 2)];
}

export function frontLine(board: Board, draw: Draw, gap: number): FrontLine {
  const { length, width, symmetry } = board;
  const turning = symmetry === 'rotate';
  const middle = turning ? Math.floor((length - 1) / 2) : Math.floor((length - 1) / 2) - gap;
  const crossings = crossingRows(board, draw);
  const columns = new Array<number>(width).fill(middle);
  const half = turning ? Math.floor((width - 1) / 2) : width - 1;
  const straight = (v: number) => crossings.some((c) => Math.abs(c - v) <= 1) || (turning && v >= half - 1);
  let column = middle;
  let shifted = false;
  for (let i = 0; i <= half; i++) {
    // From the centre outwards on a turning board, so that its two halves meet there.
    const v = turning ? half - i : i;
    const next = column + draw.pick([-1, 1]);
    shifted = !shifted && !straight(v) && Math.abs(next - middle) <= 1 && next > 1 && draw.chance(30);
    if (shifted) column = next;
    columns[v] = column;
  }
  if (turning) for (let v = half + 1; v < width; v++) columns[v] = length - 1 - columns[width - 1 - v]!;
  return { columns, crossings };
}

/** The columns a row's line covers: its own, joined to the previous row's where it shifts. */
export function lineSpan(line: FrontLine, v: number): number[] {
  const to = line.columns[v]!;
  const from = v > 0 ? line.columns[v - 1]! : to;
  const [lo, hi] = from < to ? [from, to] : [to, from];
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}
