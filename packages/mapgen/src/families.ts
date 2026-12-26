/** Each family's landscape: its water, rivers or ridges, then its woods and mountains. */
import { frontLine, lineSpan, type FrontLine } from './front.js';
import type { Board, Spot } from './grid.js';
import type { Draw } from './random.js';
import { scatter } from './scenery.js';
import type { Family, Plan } from './types.js';
import { beaches, reefs, seaBand, tidyWater } from './water.js';

/** What a landscape tells the steps after it. */
export interface Landscape {
  /** Where the armies cross to each other (bridges, passes): roads go through them. */
  crossings: Spot[];
}

/** Share of the board under woods and mountains, in percent, per family: [woods, mountains]. */
const SCENERY: Record<Family, [[number, number], [number, number]]> = {
  plains: [[9, 15], [1, 4]],
  highlands: [[13, 19], [11, 17]],
  river: [[8, 14], [2, 8]],
  coast: [[8, 13], [2, 7]],
  islands: [[9, 14], [2, 6]],
  passes: [[9, 15], [3, 7]],
  battle: [[9, 16], [3, 10]],
};

const lineRows = (board: Board): number => (board.symmetry === 'rotate' ? Math.floor((board.width - 1) / 2) + 1 : board.width);

/** The line's crossing tiles in the rows that are painted (the others are their reflection). */
const crossingSpots = (board: Board, line: FrontLine): Spot[] => line.crossings.filter((v) => v < lineRows(board)).map((v): Spot => [line.columns[v]!, v]);

function river(board: Board, draw: Draw): Landscape {
  const line = frontLine(board, draw, board.symmetry === 'mirror' ? draw.between(2, 3) : 0);
  for (let v = 0; v < lineRows(board); v++) for (const u of lineSpan(line, v)) board.paint(u, v, 'river');
  const crossings = crossingSpots(board, line);
  for (const [u, v] of crossings) board.paint(u, v, 'bridge');
  return { crossings };
}

/** A mountain ridge with its passes; a pass of a two-pass ridge is two tiles wide. */
function passes(board: Board, draw: Draw): Landscape {
  const line = frontLine(board, draw, board.symmetry === 'mirror' ? draw.between(0, 1) : 0);
  const wide = line.crossings.length < 3 && board.width >= 12;
  const open = new Set(line.crossings.flatMap((c) => (wide ? [c, c === 0 ? c + 1 : c - 1] : [c])));
  for (let v = 0; v < lineRows(board); v++) {
    if (open.has(v)) continue;
    for (const u of lineSpan(line, v)) board.paint(u, v, 'mountain');
    // A second rank here and there gives the ridge some body.
    if (draw.chance(65)) board.paint(line.columns[v]! - 1, v, draw.chance(70) ? 'mountain' : 'wood');
  }
  return { crossings: crossingSpots(board, line) };
}

function coast(board: Board, draw: Draw): Landscape {
  const depth = board.symmetry === 'rotate' || board.width < 11 ? 2 : draw.between(2, 3);
  seaBand(board, draw, depth);
  tidyWater(board);
  beaches(board, draw, draw.between(25, 45));
  reefs(board, draw, draw.between(1, 3));
  return { crossings: [] };
}

/** A ragged sea all around the board. */
function ringSea(board: Board, draw: Draw): void {
  for (const [u, v] of board.spots()) {
    if (!board.homeHalf(u)) continue;
    const edge = u === 0 || v === 0 || v === board.width - 1;
    const nearEdge = u === 1 || v === 1 || v === board.width - 2;
    if (edge || (nearEdge && draw.chance(22))) board.paint(u, v, 'sea');
  }
}

/** A small neutral island off a corner, a city on it: a prize for the transports. */
function islet(board: Board, draw: Draw): void {
  const middle = Math.floor((board.length - 1) / 2);
  for (let v = 0; v < 2; v++) for (let u = middle - 3; u <= middle + 3; u++) board.paint(u, v, 'sea');
  const u = middle - draw.between(1, 2);
  board.paint(u, 0, 'shoal');
  board.paint(u + 1, 0, 'city');
}

/** Two home islands with a channel between them, joined by a neck of land or bridges. */
function islands(board: Board, draw: Draw): Landscape {
  ringSea(board, draw);
  const half = Math.floor((board.length - 1) / 2);
  const from = half - (board.length >= 17 ? 2 : 1);
  for (let v = 0; v < board.width; v++) for (let u = from; u * 2 < board.length; u++) board.paint(u, v, 'sea');
  if (board.width >= 13 && draw.chance(45)) islet(board, draw);
  const first = draw.between(2, Math.max(2, Math.floor(board.width / 2) - 2));
  const rows = board.symmetry === 'rotate' ? [first] : [first, board.width - 1 - first];
  // A neck of land is two rows wide and vehicles pass each other on it; a bridge is one.
  const neck = draw.chance(65);
  const crossings: Spot[] = [];
  for (const v of rows) {
    let start = from;
    while (start > 1 && board.terrain(start - 1, v) === 'sea') start--;
    for (let u = start; u * 2 < board.length; u++) {
      board.paint(u, v, neck ? 'plain' : 'bridge');
      if (neck) board.paint(u, v + (v * 2 < board.width ? 1 : -1), 'plain');
    }
    crossings.push([start, v]);
  }
  tidyWater(board);
  beaches(board, draw, draw.between(25, 45));
  reefs(board, draw, draw.between(1, 4));
  return { crossings };
}

/** Now and then a lake breaks up open ground. */
function ponds(board: Board, draw: Draw): Landscape {
  if (draw.chance(35) && board.width >= 9) {
    const u = draw.between(2, Math.max(2, Math.floor(board.length / 2) - 3));
    const v = draw.pick([0, board.width - 3]);
    for (let du = 0; du < 2; du++) for (let dv = 0; dv < draw.between(2, 3); dv++) board.paint(u + du, v + dv, 'sea');
  }
  return { crossings: [] };
}

const SHAPES: Record<Family, (board: Board, draw: Draw) => Landscape> = { plains: ponds, highlands: () => ({ crossings: [] }), river, coast, islands, passes, battle: ponds };

export function drawLandscape(board: Board, draw: Draw, plan: Plan): Landscape {
  const landscape = SHAPES[plan.family](board, draw);
  const [woods, mountains] = SCENERY[plan.family];
  scatter(board, draw, 'mountain', draw.between(...mountains) / 100, [1, 4]);
  scatter(board, draw, 'wood', draw.between(...woods) / 100, [1, 3]);
  return landscape;
}
