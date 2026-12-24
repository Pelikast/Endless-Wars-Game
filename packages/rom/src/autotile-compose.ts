/**
 * The drawing of each neighbourhood shape the game's maps may not have (`AutotileShapes.table`):
 * the block that shows it, else one put together from quarters of the terrain's other blocks.
 */
import { SHAPES, vectors, type ShapeSpec } from './autotile-shapes.js';
import { putEntry } from './pixels.js';

/** A block the game's maps use, what it shows (`ShapeSpec.vector`) and how often they use it. */
export interface Drawn {
  id: number;
  vector: string;
  count: number;
}

/** A quarter offered for a composition: its tilemap entry, a block it comes from and how often that shape is used. */
interface Quarter {
  entry: number;
  id: number;
  count: number;
}

/** Most used quarters tried for each corner: beyond them lie oddities, and the choices multiply. */
const TRIED = 10;

const byUse = (a: Drawn, b: Drawn) => b.count - a.count || a.id - b.id;

/** How many features of `vector` differ from `want`, in [from, to). */
function misses(vector: string, want: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) if (vector[i] !== want[i]) n++;
  return n;
}

/** Colour difference along the seam between two quarters side by side (`across`) or one above the other. */
function seam(a: Uint8ClampedArray, b: Uint8ClampedArray, across: boolean): number {
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const p = (across ? i * 8 + 7 : 56 + i) * 4;
    const q = (across ? i * 8 : i) * 4;
    for (let c = 0; c < 3; c++) sum += Math.abs(a[p + c]! - b[q + c]!);
  }
  return sum;
}

/** Composes blocks of a tileset, appending them after the game's own. */
export class BlockComposer {
  private added: number[] = [];
  private readonly ids = new Map<string, number>();
  private readonly pixels = new Map<number, Uint8ClampedArray>();
  private readonly first: number;

  /** `tiles`, `palette`: the clear look, to compare colours. */
  constructor(private readonly blocks: Uint16Array, private readonly tiles: Uint8Array, private readonly palette: ArrayLike<number>) {
    this.first = blocks.length / 4;
  }

  /** The game's blocks followed by the composed ones. */
  result(): Uint16Array {
    const out = new Uint16Array(this.blocks.length + this.added.length);
    out.set(this.blocks);
    out.set(this.added, this.blocks.length);
    return out;
  }

  /**
   * A block showing the features `use` keeps of `want`, from the quarters of `drawn` blocks that
   * show them, chosen for the smoothest seams; null when a corner has no quarter for it.
   */
  compose(spec: ShapeSpec, want: string, drawn: readonly Drawn[], use: (feature: number) => boolean): number | null {
    const corners = spec.quarters.map((features, q) => this.offer(drawn, want, features.filter(use), q));
    if (corners.some((c) => !c.length)) return null;
    const [tl, tr, bl, br] = corners as [Quarter[], Quarter[], Quarter[], Quarter[]];
    // Two quarters of one block meet as the game drew them.
    const cost = (a: Quarter, b: Quarter, across: boolean) => (a.id === b.id ? 0 : seam(this.quarter(a.entry), this.quarter(b.entry), across));
    const table = (a: Quarter[], b: Quarter[], across: boolean) => a.map((x) => b.map((y) => cost(x, y, across)));
    const [top, bottom, left, right] = [table(tl, tr, true), table(bl, br, true), table(tl, bl, false), table(tr, br, false)];
    let best: Quarter[] = [];
    let least = Infinity;
    let used = 0;
    tl.forEach((a, i) =>
      tr.forEach((b, j) =>
        bl.forEach((c, k) =>
          br.forEach((d, l) => {
            const sum = top[i]![j]! + bottom[k]![l]! + left[i]![k]! + right[j]![l]!;
            const count = a.count + b.count + c.count + d.count;
            if (sum < least || (sum === least && count > used)) [best, least, used] = [[a, b, c, d], sum, count];
          }),
        ),
      ),
    );
    return this.add(best.map((q) => q.entry));
  }

  private offer(drawn: readonly Drawn[], want: string, features: readonly number[], q: number): Quarter[] {
    const byEntry = new Map<number, Quarter>();
    for (const d of [...drawn].sort(byUse)) {
      if (features.some((f) => d.vector[f] !== want[f])) continue;
      const entry = this.blocks[d.id * 4 + q]!;
      const found = byEntry.get(entry);
      if (found) found.count += d.count;
      else byEntry.set(entry, { entry, id: d.id, count: d.count });
    }
    return [...byEntry.values()].sort((a, b) => b.count - a.count).slice(0, TRIED);
  }

  private quarter(entry: number): Uint8ClampedArray {
    let px = this.pixels.get(entry);
    if (!px) {
      px = new Uint8ClampedArray(8 * 8 * 4);
      putEntry(px, this.tiles, entry, this.palette, 0, 0, 8);
      this.pixels.set(entry, px);
    }
    return px;
  }

  /** Id of a block with these four entries: the game's own when it has it. */
  private add(entries: number[]): number {
    if (!this.ids.size) for (let id = this.first - 1; id >= 0; id--) this.ids.set(this.blocks.subarray(id * 4, id * 4 + 4).join(), id);
    const key = entries.join();
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.first + this.added.length / 4;
      this.added.push(...entries);
      this.ids.set(key, id);
    }
    return id;
  }
}

/** The block for one vector of a terrain, from the closest match to the last resort. */
function resolve(spec: ShapeSpec, want: string, drawn: readonly Drawn[], composer: BlockComposer): number {
  const exact = drawn.filter((d) => d.vector === want).sort(byUse)[0];
  if (exact) return exact.id;
  const composed = composer.compose(spec, want, drawn, () => true);
  if (composed !== null) return composed;
  const closest = (list: readonly Drawn[]) =>
    [...list].sort((a, b) => misses(a.vector, want, 0, spec.hard) - misses(b.vector, want, 0, spec.hard) || misses(a.vector, want, spec.hard, want.length) - misses(b.vector, want, spec.hard, want.length) || byUse(a, b))[0]!;
  const best = closest(drawn);
  if (!misses(best.vector, want, 0, spec.hard)) return best.id;
  return composer.compose(spec, want, drawn, (f) => f < spec.hard) ?? best.id;
}

/** `AutotileShapes.table` of the terrains in `drawn` (by code), composing what is missing. */
export function shapeTable(drawn: ReadonlyMap<number, Drawn[]>, composer: BlockComposer): Record<string, number> {
  const table: Record<string, number> = {};
  for (const [code, list] of drawn) {
    const spec = SHAPES[code];
    if (!spec || !list.length) continue;
    for (const want of vectors(list[0]!.vector.length)) if (spec.possible?.(want) ?? true) table[`${code}:${want}`] = resolve(spec, want, list, composer);
  }
  return table;
}
