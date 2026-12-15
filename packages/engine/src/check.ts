/** Field checks shared by the readers of map files (`mapfile.ts`, `dialoguefile.ts`, `scripted.ts`). */

export const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** A tile `{ x, y }` on a `w` × `h` map, or null. */
export const tileOf = (t: unknown, w: number, h: number) => {
  const o = t as { x?: unknown; y?: unknown } | null;
  return o && isInt(o.x, 0, w - 1) && isInt(o.y, 0, h - 1) ? { x: o.x, y: o.y } : null;
};
