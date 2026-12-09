/**
 * The Endless Wars logo, drawn for the project (nothing from any game): hand-made
 * letter masks, then the volume is computed (face in bands lit from the top left,
 * extrusion to the bottom right, dark outline, hard drop shadow). Colours are
 * 15-bit (multiples of 8). Pure data, no DOM: the client draws it on a canvas,
 * `scripts/icons.mjs` writes the PWA icons from it.
 */

/** Logo palette; index 0 is transparent. */
export const LOGO_PALETTE = [
  '',
  '#181830', // 1 ink: outline (never pure black)
  '#101028', // 2 drop shadow
  '#f0f0e0', // 3 steel highlight
  '#c0d0e8', // 4 steel light
  '#8898c8', // 5 steel base
  '#5868a0', // 6 steel shade
  '#384070', // 7 steel extrusion
  '#282850', // 8 steel extrusion, deep
  '#f8f0b8', // 9 brass highlight
  '#f8d048', // 10 brass light
  '#e09830', // 11 brass base
  '#b06020', // 12 brass shade
  '#783818', // 13 brass extrusion
  '#502010', // 14 brass extrusion, deep
  '#e05038', // 15 signal red
  '#283860', // 16 plate
  '#405080', // 17 plate light edge
  '#202848', // 18 night background
] as const;

type Glyphs = Record<string, string[]>;

/** Medium letters: 15 px tall, 3 px stems (title). */
const MEDIUM: Glyphs = {
  E: ['########', '########', '########', '###.....', '###.....', '###.....', '#######.', '#######.', '#######.', '###.....', '###.....', '###.....', '########', '########', '########'],
  N: ['###...###', '####..###', '#####.###', '#########', '#########', '###.#####', '###..####', '###..####', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###'],
  D: ['#######..', '########.', '#########', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###', '#########', '########.', '#######..'],
  L: ['###.....', '###.....', '###.....', '###.....', '###.....', '###.....', '###.....', '###.....', '###.....', '###.....', '###.....', '###.....', '########', '########', '########'],
  S: ['.########', '#########', '#########', '###......', '###......', '###......', '########.', '#########', '.########', '......###', '......###', '......###', '#########', '#########', '########.'],
  W: ['###.....###', '###.....###', '###.....###', '###.....###', '###.....###', '###.###.###', '###.###.###', '###.###.###', '###.###.###', '###.###.###', '###.###.###', '###########', '###########', '.####.####.', '..##...##..'],
  A: ['..#####..', '.#######.', '#########', '###...###', '###...###', '###...###', '#########', '#########', '#########', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###'],
  R: ['########.', '#########', '#########', '###...###', '###...###', '###...###', '#########', '########.', '#######..', '###.###..', '###..###.', '###..###.', '###...###', '###...###', '###...###'],
  ' ': ['....', '....', '....', '....', '....', '....', '....', '....', '....', '....', '....', '....', '....', '....', '....'],
};

/** Small letters: 7 px tall, 2 px stems (compact header). */
const SMALL: Glyphs = {
  E: ['#####', '##...', '##...', '####.', '##...', '##...', '#####'],
  N: ['##..##', '###.##', '######', '######', '##.###', '##..##', '##..##'],
  D: ['#####.', '##..##', '##..##', '##..##', '##..##', '##..##', '#####.'],
  L: ['##...', '##...', '##...', '##...', '##...', '##...', '#####'],
  S: ['.####', '##...', '##...', '.###.', '...##', '...##', '####.'],
  W: ['##...##', '##...##', '##.#.##', '##.#.##', '#######', '###.###', '.#...#.'],
  A: ['.####.', '##..##', '##..##', '######', '##..##', '##..##', '##..##'],
  R: ['#####.', '##..##', '##..##', '#####.', '##.##.', '##..##', '##..##'],
  ' ': ['...', '...', '...', '...', '...', '...', '...'],
};

/** A five-pointed star, 11 px (the military touch). */
const STAR = ['.....#.....', '....###....', '....###....', '###########', '.#########.', '..#######..', '..#######..', '.####.####.', '.###...###.', '##.......##', '...........'];

/** Bigger star for the 32 px emblem. */
const STAR_BIG = [
  '.......#.......',
  '......###......',
  '......###......',
  '.....#####.....',
  '###############',
  '.#############.',
  '..###########..',
  '...#########...',
  '...#########...',
  '..###########..',
  '..#####.#####..',
  '.#####...#####.',
  '.####.....####.',
  '###.........###',
];

/** Small star for the 16 px favicon. */
const STAR_SMALL = ['....#....', '...###...', '#########', '.#######.', '..#####..', '..#####..', '.###.###.', '.##...##.', '##.....##'];

export interface Sprite {
  w: number;
  h: number;
  /** Palette indices (LOGO_PALETTE), row by row; 0 = transparent. */
  px: Uint8Array;
  /** 1 where the letters' face is (the shine passes there). */
  face: Uint8Array;
}

type Material = 'steel' | 'brass';
/** Face bands from the top (light from the top left): highlight, light, base, shade. */
const BANDS: Record<Material, number[]> = { steel: [3, 4, 5, 6], brass: [9, 10, 11, 12] };
const EXTRUDE: Record<Material, [number, number]> = { steel: [7, 8], brass: [13, 14] };

interface Run {
  text: string;
  glyphs: Glyphs;
  material: Material;
  x: number;
  y: number;
  /** Extra pixels between letters. */
  track?: number;
  /** Band boundaries as row fractions of the letter height. */
  bands?: number[];
}

const runWidth = (r: Run) => [...r.text].reduce((w, c, i) => w + r.glyphs[c]![0]!.length + (i ? 1 + (r.track ?? 0) : 0), 0);

interface Mark {
  mask: string[];
  material: Material;
  x: number;
  y: number;
}

/** A logo being drawn: palette indices, where the letters' face is, and its material (1 steel, 2 brass). */
interface Canvas {
  W: number;
  H: number;
  px: Uint8Array;
  face: Uint8Array;
  mat: Uint8Array;
}

/** Margin around the drawing, so the outline never touches its edge. */
const PAD = 1;

/** Shifts runs and marks right of any mark sticking out to the left, and returns the size they cover. */
function placeAll(runs: Run[], marks: Mark[]): { w: number; h: number } {
  const left = Math.min(0, ...marks.map((m) => m.x));
  for (const r of runs) r.x -= left;
  for (const m of marks) m.x -= left;
  let w = 0;
  let h = 0;
  for (const r of runs) {
    w = Math.max(w, r.x + runWidth(r));
    h = Math.max(h, r.y + r.glyphs.E!.length);
  }
  for (const m of marks) {
    w = Math.max(w, m.x + m.mask[0]!.length);
    h = Math.max(h, m.y + m.mask.length);
  }
  return { w, h };
}

/** Paints a mask's face at (ox, oy) in the material's bands, from its top (`bands`: row fractions). */
function stamp(c: Canvas, mask: string[], ox: number, oy: number, material: Material, bands: number[]): void {
  const rows = mask.length;
  mask.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch !== '#') return;
      const i = (oy + y + PAD) * c.W + ox + x + PAD;
      const band = bands.findIndex((b) => y / rows < b);
      c.face[i] = 1;
      c.mat[i] = material === 'steel' ? 1 : 2;
      c.px[i] = BANDS[material][band < 0 ? 3 : band]!;
    }),
  );
}

/** Bevel: face pixels on a top or left edge catch the light. */
function bevelEdges({ W, H, px, face, mat }: Canvas): void {
  const lit = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (face[i] && (!face[i - W] || !face[i - 1])) lit[i] = 1;
    }
  for (let i = 0; i < W * H; i++) if (lit[i]) px[i] = mat[i] === 1 ? 3 : 9;
}

/** Extrusion to the bottom right, two tones. */
function extrude({ W, H, px, face, mat }: Canvas, depth: number): void {
  for (let d = 1; d <= depth; d++)
    for (let y = H - 1; y >= 0; y--)
      for (let x = W - 1; x >= 0; x--) {
        const src = (y - d) * W + (x - d);
        const i = y * W + x;
        if (y - d < 0 || x - d < 0 || !face[src] || px[i]) continue;
        const [near, deep] = EXTRUDE[mat[src] === 1 ? 'steel' : 'brass'];
        px[i] = d === 1 ? near : deep;
      }
}

/** Outline around everything drawn so far (8 neighbours). */
function outlineAll({ W, H, px }: Canvas): void {
  const body = px.map((c) => (c ? 1 : 0));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (body[i]) continue;
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < W && ny < H && body[ny * W + nx]) near = true;
        }
      if (near) px[i] = 1;
    }
}

/** Hard drop shadow to the bottom right. */
function dropShadow({ W, H, px }: Canvas, shadow: number): void {
  const solid = px.map((c) => (c ? 1 : 0));
  for (let y = H - 1; y >= shadow; y--)
    for (let x = W - 1; x >= shadow; x--) if (!px[y * W + x] && solid[(y - shadow) * W + x - shadow]) px[y * W + x] = 2;
}

/** Builds a logo from runs of letters and marks, adding extrusion, outline and shadow. */
function compose(runs: Run[], marks: Mark[], depth: number, shadow: number, { bevel = true, outline = true } = {}): Sprite {
  const { w, h } = placeAll(runs, marks);
  const W = w + depth + shadow + 2 * PAD;
  const H = h + depth + shadow + 2 * PAD;
  const c: Canvas = { W, H, px: new Uint8Array(W * H), face: new Uint8Array(W * H), mat: new Uint8Array(W * H) };
  for (const r of runs) {
    let x = r.x;
    for (const ch of r.text) {
      const g = r.glyphs[ch]!;
      stamp(c, g, x, r.y, r.material, r.bands ?? [0.2, 0.47, 0.74]);
      x += g[0]!.length + 1 + (r.track ?? 0);
    }
  }
  for (const m of marks) stamp(c, m.mask, m.x, m.y, m.material, [0.3, 0.75, 2]);
  if (bevel) bevelEdges(c);
  extrude(c, depth);
  if (outline) outlineAll(c);
  if (shadow) dropShadow(c, shadow);
  return { w: W, h: H, px: c.px, face: c.face };
}

export type LogoKind = 'title' | 'titleLine' | 'compact';

/**
 * - `title`: ENDLESS over WARS (steel and brass), a star at each side of WARS;
 * - `titleLine`: the other candidate, one line with a star between the words;
 * - `compact`: one small line for headers.
 */
export function buildLogo(kind: LogoKind): Sprite {
  if (kind === 'compact') {
    const a: Run = { text: 'ENDLESS', glyphs: SMALL, material: 'steel', x: 0, y: 0, bands: [0.3, 0.6, 0.85] };
    const b: Run = { text: 'WARS', glyphs: SMALL, material: 'brass', x: runWidth(a) + 5, y: 0, bands: [0.3, 0.6, 0.85] };
    return compose([a, b], [], 1, 1, { bevel: false });
  }
  if (kind === 'titleLine') {
    const a: Run = { text: 'ENDLESS', glyphs: MEDIUM, material: 'steel', x: 0, y: 0 };
    const sx = runWidth(a) + 4;
    const b: Run = { text: 'WARS', glyphs: MEDIUM, material: 'brass', x: sx + STAR[0]!.length + 4, y: 0 };
    return compose([a, b], [{ mask: STAR, material: 'brass', x: sx, y: 2 }], 2, 2);
  }
  const top: Run = { text: 'ENDLESS', glyphs: MEDIUM, material: 'steel', x: 0, y: 0, track: 1 };
  const width = runWidth(top);
  const wars: Run = { text: 'WARS', glyphs: MEDIUM, material: 'brass', x: 0, y: 19, track: 2 };
  wars.x = Math.round((width - runWidth(wars)) / 2);
  const left = wars.x - STAR[0]!.length - 4;
  const right = wars.x + runWidth(wars) + 4;
  return compose(
    [top, wars],
    [
      { mask: STAR, material: 'steel', x: left, y: 21 },
      { mask: STAR, material: 'steel', x: right, y: 21 },
    ],
    2,
    2,
  );
}

/**
 * The emblem alone (icons, favicon): a brass star on a riveted steel plate,
 * drawn for 32 px (icons) and separately for 16 px (favicon).
 */
export function buildEmblem(size: 16 | 32): Sprite {
  const n = size;
  const px = new Uint8Array(n * n);
  const small = size === 16;
  // Night square (icons are masked to any shape), then the plate lit from the top left.
  if (!small) px.fill(18);
  const [x0, y0, x1, y1] = small ? [0, 0, 15, 15] : [3, 3, 28, 28];
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const corner = (x === x0 || x === x1) && (y === y0 || y === y1);
      if (corner) continue;
      const edge = x === x0 || y === y0 || x === x1 || y === y1;
      px[y * n + x] = edge ? 1 : x === x0 + 1 || y === y0 + 1 ? 17 : x === x1 - 1 || y === y1 - 1 ? 8 : 16;
    }
  if (!small)
    for (const [x, y] of [
      [6, 6],
      [25, 6],
      [6, 25],
      [25, 25],
    ] as const) {
      px[y * n + x] = 4;
      px[(y + 1) * n + x + 1] = 8;
    }
  const star = small
    ? compose([], [{ mask: STAR_SMALL, material: 'brass', x: 0, y: 0 }], 1, 0, { outline: false })
    : compose([], [{ mask: STAR_BIG, material: 'brass', x: 0, y: 0 }], 1, 1);
  // compose pads by one pixel on each side.
  const ox = small ? 2 : Math.floor((n - star.w) / 2) + 1;
  const oy = small ? 2 : Math.floor((n - star.h) / 2) + 1;
  for (let y = 0; y < star.h; y++)
    for (let x = 0; x < star.w; x++) {
      const c = star.px[y * star.w + x]!;
      if (c && x + ox < n && y + oy < n) px[(y + oy) * n + x + ox] = c === 2 ? 8 : c;
    }
  return { w: n, h: n, px, face: new Uint8Array(n * n) };
}

/** RGBA bytes of a sprite at an integer scale (canvas ImageData, PNG files). */
export function spriteRgba(s: Sprite, scale = 1, background?: string): Uint8ClampedArray<ArrayBuffer> {
  const rgb = LOGO_PALETTE.map((h) => (h ? [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] : null));
  const bg = background ? [parseInt(background.slice(1, 3), 16), parseInt(background.slice(3, 5), 16), parseInt(background.slice(5, 7), 16)] : null;
  const W = s.w * scale;
  const out = new Uint8ClampedArray(W * s.h * scale * 4);
  for (let y = 0; y < s.h * scale; y++)
    for (let x = 0; x < W; x++) {
      const c = rgb[s.px[Math.floor(y / scale) * s.w + Math.floor(x / scale)]!] ?? bg;
      if (!c) continue;
      const o = (y * W + x) * 4;
      out[o] = c[0]!;
      out[o + 1] = c[1]!;
      out[o + 2] = c[2]!;
      out[o + 3] = 255;
    }
  return out;
}
