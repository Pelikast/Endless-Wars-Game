/**
 * Our own explosion, for a player without Dual Strike: a fireball that swells from the tile,
 * then smoke that rises and thins, lit from the top left. Rows of 32 characters, one per pixel:
 * `k` outline, `o` outer flame, `m` flame, `c` core, `s` lit smoke, `d` smoke in shade, `g` its
 * outline, `.` none.
 */
export const DRAWN_SIZE = 32;
/** Frames shown as long as the game's own blast (35 frames in all). */
export const DRAWN_STEPS: readonly (readonly [number, number])[] = [3, 4, 4, 4, 4, 5, 4, 4, 3].map((frames, i) => [frames, i] as const);
const FIRE_RADII = [3, 6, 9, 11, 12];
/** Smoke puffs (x, y from the fireball's centre, radius) of frames 5 to 8: they rise and shrink. */
const PUFFS = [
  [[-5, 0, 7], [5, -1, 7], [0, -6, 8]],
  [[-5, -3, 6], [5, -4, 6], [0, -8, 7]],
  [[-5, -6, 4], [5, -7, 4], [0, -10, 5]],
  [[-4, -9, 2], [4, -10, 2], [0, -12, 3]],
] as const;
const CENTRE_X = 15;
const CENTRE_Y = 22;

/** The pixels of frame `frame` (0 to 8). */
export function blastRows(frame: number): string[] {
  const px: string[][] = Array.from({ length: DRAWN_SIZE }, () => Array<string>(DRAWN_SIZE).fill('.'));
  const disc = (cx: number, cy: number, r: number, paint: (dx: number, dy: number, d2: number) => string) => {
    for (let y = Math.max(0, cy - r); y <= Math.min(DRAWN_SIZE - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(DRAWN_SIZE - 1, cx + r); x++) {
        const d2 = (x - cx) ** 2 + (y - cy) ** 2;
        if (d2 <= r * r + r) px[y]![x] = paint(x - cx, y - cy, d2);
      }
    }
  };
  const fire = FIRE_RADII[frame];
  if (fire !== undefined) {
    const cy = CENTRE_Y - frame;
    disc(CENTRE_X, cy, fire, (dx, dy, d2) => {
      // The light sits up and left: the bright rings are measured from a point off the centre.
      const lit = (dx + 1) ** 2 + (dy + 1) ** 2;
      if (d2 > (fire - 1) ** 2 + fire - 1) return 'k';
      if (lit <= (fire * 0.45) ** 2) return 'c';
      return lit <= (fire * 0.75) ** 2 ? 'm' : 'o';
    });
    return px.map((r) => r.join(''));
  }
  for (const [ox, oy, r] of PUFFS[frame - FIRE_RADII.length] ?? []) {
    const cx = CENTRE_X + ox;
    const cy = CENTRE_Y - FIRE_RADII.length + oy;
    disc(cx, cy, r, (dx, dy, d2) => (d2 > (r - 1) ** 2 + r - 1 ? 'g' : dx + dy < 0 ? 's' : 'd'));
  }
  return px.map((r) => r.join(''));
}

/** The colours of our explosion: fire on land and in the air, spray at sea (15-bit colours). */
export const BLAST_COLOURS: Record<'fire' | 'water', Record<string, string>> = {
  fire: { k: '#782818', o: '#e05818', m: '#f8a830', c: '#f8f0b0', s: '#c0b8c8', d: '#807890', g: '#484060' },
  water: { k: '#203880', o: '#4880e0', m: '#90c8f8', c: '#f0f8f8', s: '#d8f0f8', d: '#90b8d8', g: '#305080' },
};
