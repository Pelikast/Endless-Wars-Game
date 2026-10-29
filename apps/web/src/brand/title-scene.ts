import { ARMY_ORDER, armyPalette, backdropRgba, blockPixels, buildingPixels, spritePixels, tallPixels, terrainBlocks, type ArtKit, type Backdrop } from '@awm/rom';
import type { TerrainId } from '@awm/engine';
import { UI } from './pixels.js';
import type { FieldMap } from './title-field.js';

/** Dual Strike's menu wallpaper has the game's caption from this line down: only the picture above is shown. */
const CAPTION = 128;

/** What the scene is drawn from: the main ROM's menu wallpaper, else our countryside in its graphics, else our night grid. */
export type SceneSource = { kind: 'backdrop'; backdrop: Backdrop } | { kind: 'map'; art: ArtKit; map: FieldMap } | { kind: 'none' };

/** Where the interesting part of a picture is, in its pixels: [start, end) on each axis. */
type Span2 = { x: [number, number]; y: [number, number] };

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

/** Draws w x h RGBA pixels at (x, y), transparent pixels letting what is below show. */
const put = (ctx: CanvasRenderingContext2D, px: Uint8ClampedArray, x: number, y: number, w = 16, h = 16) => {
  const key = `${w}x${h}`;
  let s = scratch.get(key);
  if (!s) scratch.set(key, (s = canvasOf(w, h)));
  // putImageData replaces every pixel of the scratch canvas, so nothing of the last drawing remains.
  s[1].putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
  ctx.drawImage(s[0], x, y);
};

/** The map is set in open sea at least this many tiles each way: enough to fill any screen, upright or wide. */
const MIN_TILES = 32;

/**
 * A map of the game drawn with its own graphics at one pixel per pixel, set
 * in open sea (so its coasts get their beaches and the picture is larger than
 * any screen): the terrain blocks the game would pick, buildings in their
 * armies' colours, and the units placed on it (three frames each, for their
 * idle animation).
 */
function drawMap(art: ArtKit, map: FieldMap): { ground: HTMLCanvasElement; units: HTMLCanvasElement[]; focus: Span2 } {
  const cols = Math.max(map.width, MIN_TILES);
  const rows = Math.max(map.height, MIN_TILES);
  const dx = Math.floor((cols - map.width) / 2);
  const dy = Math.floor((rows - map.height) / 2);
  const W = cols * 16;
  const H = rows * 16;
  const [ground, g] = canvasOf(W, H);
  const tileOf = (i: number) => {
    const x = (i % cols) - dx;
    const y = Math.floor(i / cols) - dy;
    return x < 0 || y < 0 || x >= map.width || y >= map.height ? undefined : map.tiles[y * map.width + x];
  };
  const ids = terrainBlocks(art, cols, rows, (i) => tileOf(i)?.terrain ?? 'sea');
  const blocks = new Map<number, Uint8ClampedArray>();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    if (!blocks.has(id)) blocks.set(id, blockPixels(art, id));
    put(g, blocks.get(id)!, (i % cols) * 16, Math.floor(i / cols) * 16);
  }
  const armyOf = (owner: number | null | undefined) => (owner === null || owner === undefined ? -1 : ARMY_ORDER.indexOf(map.players[owner]?.army ?? ''));
  // Row by row, so tall drawings overlap the row above as in the game.
  for (let i = 0; i < ids.length; i++) {
    const x = (i % cols) * 16;
    const y = Math.floor(i / cols) * 16;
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
  // Units only at the game's own size (Dual Strike's 32-pixel sprites would need scaling).
  const units: HTMLCanvasElement[] = [];
  if ((art.unitSize ?? 16) === 16) {
    for (let f = 0; f < 3; f++) {
      const [c, u] = canvasOf(W, H);
      for (const p of map.units) {
        const a = armyOf(p.owner);
        const n = art.units[p.type]?.[a];
        if (n === undefined || a < 0) continue;
        put(u, spritePixels(art, n + (art.frames[f] ?? 0), armyPalette(art, a)), (p.x + dx) * 16, (p.y + dy) * 16);
      }
      units.push(c);
    }
  }
  return { ground, units, focus: { x: [dx * 16, (dx + map.width) * 16], y: [dy * 16, (dy + map.height) * 16] } };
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

/**
 * Where a `view`-pixel window starts on a `size`-pixel picture at `t` ms:
 * back and forth over the `focus` span (centred on it when it is smaller
 * than the window), never past the picture's edges.
 */
function pan(t: number, focus: [number, number], size: number, view: number, speed: number): number {
  const clamp = (v: number) => Math.min(size - view, Math.max(0, v));
  const lo = clamp(focus[0]);
  const hi = clamp(focus[1] - view);
  return hi > lo ? lo + pingPong(t, hi - lo, speed) : clamp(Math.floor((focus[0] + focus[1] - view) / 2));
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
  /** The map within its sea: panning stays over it. */
  private focus: Span2 | null = null;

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
      this.focus = m.focus;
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
      // Larger than the screen: panned back and forth over the map. Smaller (Dual Strike's wallpaper on a
      // phone held upright): scrolled endlessly, the picture repeated, so it always fills the screen.
      const xs = g.width > w ? [-pan(time, this.focus?.x ?? [0, g.width], g.width, w, 6)] : tiles(time, g.width, w, 6);
      const ys = g.height > view ? [-pan(time, this.focus?.y ?? [0, g.height], g.height, view, 3)] : tiles(time, g.height, h, 3);
      // The units' idle animation: frames 0, 1, 2, 1, 220 ms each.
      const units = this.units[[0, 1, 2, 1][Math.floor(time / 220) % 4]!];
      for (const oy of ys)
        for (const ox of xs) {
          ctx.drawImage(g, ox, oy);
          if (units) ctx.drawImage(units, ox, oy);
        }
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
