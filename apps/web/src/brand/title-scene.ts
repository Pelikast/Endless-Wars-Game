import { ARMY_ORDER, armyPalette, backdropRgba, blockPixels, buildingPixels, spritePixels, tallPixels, terrainBlocks, type ArtKit, type Backdrop } from '@awm/rom';
import type { TerrainId } from '@awm/engine';
import { UI } from './pixels.js';
import type { FieldMap } from './title-maps.js';

/** Dual Strike's menu wallpaper has the game's caption from this line down: only the picture above is shown. */
const CAPTION = 128;

/** What the scene is drawn from: Dual Strike's menu wallpaper, a campaign map of the main ROM in its graphics, else our night grid. */
export type SceneSource = { kind: 'backdrop'; backdrop: Backdrop } | { kind: 'map'; art: ArtKit; map: FieldMap } | { kind: 'none' };

const PROPERTIES = new Set<TerrainId>(['city', 'base', 'airport', 'port', 'hq', 'lab', 'silo', 'siloUsed', 'comTower']);

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

/** One scratch canvas per drawing size, for `put`. */
const scratch = new Map<string, [HTMLCanvasElement, CanvasRenderingContext2D]>();

/**
 * Draws w x h RGBA pixels at (x, y), transparent pixels letting what is
 * below show; `size` scales them to a square (Dual Strike's 32-pixel units
 * on 16-pixel tiles, as the board draws them), `mirrored` turns them round.
 */
const put = (ctx: CanvasRenderingContext2D, px: Uint8ClampedArray, x: number, y: number, w = 16, h = 16, size?: number, mirrored = false) => {
  const key = `${w}x${h}`;
  let s = scratch.get(key);
  if (!s) scratch.set(key, (s = canvasOf(w, h)));
  // putImageData replaces every pixel of the scratch canvas, so nothing of the last drawing remains.
  s[1].putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  const [dw, dh] = size ? [size, size] : [w, h];
  if (!mirrored) return ctx.drawImage(s[0], x, y, dw, dh);
  ctx.setTransform(-1, 0, 0, 1, x + dw, y);
  ctx.drawImage(s[0], 0, 0, dw, dh);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
};

/** Pixels above the map where its first row's tall drawings (mountains, buildings) reach. */
const OVERHANG = 16;

/**
 * A map of the game drawn with its own graphics at one pixel per pixel, as
 * one piece of a mosaic: its terrain blocks are the ones the game would pick
 * if copies of the map surrounded it, so copies laid side by side join
 * without a seam. Buildings in their armies' colours and the units placed on
 * it (three frames each, for their idle animation; turned as on the board).
 * The canvases start `OVERHANG` pixels above the map.
 */
function drawMap(art: ArtKit, map: FieldMap): { ground: HTMLCanvasElement; units: HTMLCanvasElement[] } {
  const { width: w, height: h } = map;
  const W = w * 16;
  const H = h * 16 + OVERHANG;
  const [ground, g] = canvasOf(W, H);
  const tileOf = (i: number) => map.tiles[i];
  // The middle copy of a 3 x 3 mosaic: each edge sees the opposite edge as its neighbour.
  const mosaic = terrainBlocks(art, w * 3, h * 3, (i) => tileOf((Math.floor(i / (w * 3)) % h) * w + ((i % (w * 3)) % w))?.terrain ?? 'plain');
  const ids = Array.from({ length: w * h }, (_, i) => mosaic[(Math.floor(i / w) + h) * w * 3 + (i % w) + w]!);
  const blocks = new Map<number, Uint8ClampedArray>();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    if (!blocks.has(id)) blocks.set(id, blockPixels(art, id));
    put(g, blocks.get(id)!, (i % w) * 16, Math.floor(i / w) * 16 + OVERHANG);
  }
  const armyOf = (owner: number | null | undefined) => (owner === null || owner === undefined ? -1 : ARMY_ORDER.indexOf(map.players[owner]?.army ?? ''));
  // Row by row, so tall drawings overlap the row above as in the game.
  for (let i = 0; i < ids.length; i++) {
    const x = (i % w) * 16;
    const y = Math.floor(i / w) * 16 + OVERHANG;
    const tall = art.tall?.[ids[i]!];
    if (tall) put(g, tallPixels(art, tall[0], tall[1]), x, y - 16, 16, 32);
    const tile = tileOf(i);
    if (!tile || !PROPERTIES.has(tile.terrain)) continue;
    const a = armyOf(tile.owner);
    const terrain = tile.terrain;
    if (art.tallBuildings) {
      const all = art.tallBuildings;
      const b = terrain === 'hq' ? all[`hq:${map.players[tile.owner ?? 0]?.army ?? 'orangeStar'}`] : ((a < 0 ? all[`${terrain}:neutral`] : undefined) ?? all[terrain]);
      if (b) put(g, tallPixels(art, b[0], b[1] + (terrain === 'silo' || terrain === 'siloUsed' ? 0 : a + 1)), x, y - 16, 16, 32);
      continue;
    }
    const first = terrain === 'hq' ? (art.buildings[`hq:${map.players[tile.owner ?? 0]?.army}`] ?? art.buildings['hq:orangeStar']) : art.buildings[terrain === 'comTower' ? 'city' : terrain];
    if (first !== undefined) put(g, buildingPixels(art, first, armyPalette(art, terrain === 'silo' || terrain === 'siloUsed' ? -1 : a)), x, y);
  }
  const size = art.unitSize ?? 16;
  const units: HTMLCanvasElement[] = [];
  for (let f = 0; f < 3; f++) {
    const [c, u] = canvasOf(W, H);
    for (const p of map.units) {
      const a = armyOf(p.owner);
      const n = art.units[p.type]?.[a];
      if (n === undefined || a < 0) continue;
      // The games turn the sheets of the first and third players round (Map3d_DrawUnit, sub_0802B91C).
      put(u, spritePixels(art, n + (art.frames[f] ?? 0), armyPalette(art, a)), p.x * 16, p.y * 16 + OVERHANG, size, size, 16, p.owner % 2 === 0);
    }
    units.push(c);
  }
  return { ground, units };
}

/**
 * Our own clouds (original drawings, light from the top left): a lit top, a
 * base and a shaded bottom in 15-bit colours, built from overlapping discs.
 */
function cloud(w: number, h: number, seed: number): HTMLCanvasElement {
  const [c, ctx] = canvasOf(w, h);
  const img = ctx.createImageData(w, h);
  let r = seed;
  const rand = () => ((r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const discs: [number, number, number][] = [];
  const n = 3 + Math.floor(rand() * 3);
  for (let k = 0; k < n; k++) {
    const rad = Math.round(h * (0.28 + rand() * 0.18));
    discs.push([Math.round(rad + rand() * (w - 2 * rad)), h - rad - 1 - Math.round(rand() * (h - 2 * rad - 2) * 0.6), rad]);
  }
  const inside = (x: number, y: number) => discs.some(([cx, cy, rad]) => (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad);
  const [hi, base, lo] = [[248, 248, 240], [216, 224, 240], [168, 184, 216]];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      // Lit where the pixel up-left is open; shaded where the pixel down-right is, or near the flat bottom.
      const col = !inside(x - 1, y - 2) ? hi : !inside(x + 2, y + 2) || y >= h - 3 ? lo : base;
      const i = (y * w + x) * 4;
      img.data.set([...col!, 255], i);
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** The cloud's shadow on the ground: the same outline, in a translucent night blue. */
function shadowOf(cl: HTMLCanvasElement): HTMLCanvasElement {
  const [c, ctx] = canvasOf(cl.width, cl.height);
  ctx.drawImage(cl, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = 'rgba(24, 24, 72, 0.28)';
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

/** Back and forth between 0 and `span` at `speed` pixels a second, in whole pixels. */
function pingPong(t: number, span: number, speed: number): number {
  if (span <= 0) return 0;
  const p = Math.floor((t / 1000) * speed) % (2 * span);
  return p <= span ? p : 2 * span - p;
}

/** Where a `view`-pixel window starts on a `size`-pixel picture at `t` ms: back and forth over it. */
function pan(t: number, size: number, view: number, speed: number): number {
  return pingPong(t, size - view, speed);
}

/** Offsets of the copies of a `size`-pixel picture covering `span` pixels, scrolled at `speed` pixels a second. */
function tiles(t: number, size: number, span: number, speed: number): number[] {
  const first = -(Math.floor((t / 1000) * speed) % size);
  const out: number[] = [];
  for (let o = first; o < span; o += size) out.push(o);
  return out;
}

/**
 * The title screen's moving picture at its logical size: the source panned
 * slowly (a few pixels a second, whole pixels), clouds and their shadows
 * drifting over a map, the units' idle animation, then the plate at the
 * bottom. `still` (reduced motion): the same picture without movement.
 */
export class TitleScene {
  private ground: HTMLCanvasElement | null = null;
  private units: HTMLCanvasElement[] = [];
  /** Clouds drifting right; `y` is a fraction of the picture's height, so they spread over any screen. */
  private clouds: { c: HTMLCanvasElement; s: HTMLCanvasElement; x: number; y: number; speed: number }[] = [];
  private grid: CanvasPattern | null = null;
  /** Pixels at the top of `ground` (and `units`) above the picture itself. */
  private top = 0;

  /** Logical size of the screen and height of the plate at its bottom, set by `resize`. */
  private w = 1;
  private h = 1;
  private band = 0;

  constructor(
    private ctx: CanvasRenderingContext2D,
    source: SceneSource,
  ) {
    if (source.kind === 'backdrop') {
      const b = source.backdrop;
      const [c, g] = canvasOf(b.width, b.height);
      g.putImageData(new ImageData(backdropRgba(b), b.width, b.height), 0, 0);
      // Four copies, mirrored across their shared edges: repeated, the picture has no seam on any screen.
      const tw = b.width;
      const th = Math.min(b.height, CAPTION);
      const [four, f] = canvasOf(tw * 2, th * 2);
      for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
        f.setTransform(sx, 0, 0, sy, sx < 0 ? tw * 2 : 0, sy < 0 ? th * 2 : 0);
        f.drawImage(c, 0, 0, tw, th, 0, 0, tw, th);
      }
      this.ground = four;
    } else if (source.kind === 'map') {
      const m = drawMap(source.art, source.map);
      this.ground = m.ground;
      this.units = m.units;
      this.top = OVERHANG;
      this.clouds = [0, 1, 2].map((k) => {
        const c = cloud(48 + k * 16, 20 + k * 4, 7 + k * 31);
        return { c, s: shadowOf(c), x: k * 110, y: 0.05 + k * 0.27, speed: 5 + k * 2 };
      });
    }
    // Our night grid, every 16 pixels (the import screen's background), where nothing else is drawn.
    const [p, pc] = canvasOf(16, 16);
    pc.fillStyle = UI.night;
    pc.fillRect(0, 0, 16, 16);
    pc.fillStyle = UI.nightLine;
    pc.fillRect(0, 0, 16, 1);
    pc.fillRect(0, 0, 1, 16);
    this.grid = ctx.createPattern(p, 'repeat');
  }

  /** The screen's new logical size (its canvas was resized, which resets the context) and plate height. */
  resize(w: number, h: number, band: number): void {
    this.w = w;
    this.h = h;
    this.band = band;
    this.ctx.imageSmoothingEnabled = false;
  }

  /** Draws the scene at `t` milliseconds. */
  draw(t: number, still = false): void {
    const { ctx, w, h } = this;
    const view = h - this.band;
    ctx.fillStyle = this.grid ?? UI.night;
    ctx.fillRect(0, 0, w, h);
    const time = still ? 0 : Math.max(0, t);
    if (this.ground) {
      const g = this.ground;
      const size = g.height - this.top;
      // Larger than the screen: panned back and forth. Smaller (most maps, Dual Strike's wallpaper on a
      // phone held upright): scrolled endlessly, the picture repeated as a mosaic, so it fills the screen.
      const xs = g.width > w ? [-pan(time, g.width, w, 6)] : tiles(time, g.width, w, 6);
      const ys = size > view ? [-pan(time, size, view, 3)] : tiles(time, size, h, 3);
      // Top to bottom, so the copy below covers the last row of the one above with its tall drawings.
      for (const oy of ys) for (const ox of xs) ctx.drawImage(g, ox, oy - this.top);
      // The units' idle animation, over all the ground: frames 0, 1, 2, 1, 220 ms each.
      const units = this.units[[0, 1, 2, 1][Math.floor(time / 220) % 4]!];
      if (units) for (const oy of ys) for (const ox of xs) ctx.drawImage(units, ox, oy - this.top);
    }
    for (const cl of this.clouds) {
      const span = w + cl.c.width + 40;
      const x = Math.floor((cl.x + (time / 1000) * cl.speed) % span) - cl.c.width;
      ctx.drawImage(cl.s, x + 10, Math.floor(cl.y * view) + 26);
    }
    for (const cl of this.clouds) {
      const span = w + cl.c.width + 40;
      const x = Math.floor((cl.x + (time / 1000) * cl.speed) % span) - cl.c.width;
      ctx.drawImage(cl.c, x, Math.floor(cl.y * view));
    }
    // The plate: ink edge, lit steel rim, groove, plate.
    ctx.fillStyle = UI.ink;
    ctx.fillRect(0, view - 1, w, 1);
    ctx.fillStyle = UI.steelHi;
    ctx.fillRect(0, view, w, 1);
    ctx.fillStyle = UI.steel;
    ctx.fillRect(0, view + 1, w, 1);
    ctx.fillStyle = UI.steelLo;
    ctx.fillRect(0, view + 2, w, 1);
    ctx.fillStyle = UI.plate;
    ctx.fillRect(0, view + 3, w, h - view - 3);
  }
}
