import { ARMY_ORDER, armyPalette, backdropRgba, blockPixels, buildingPixels, spritePixels, tallPixels, terrainBlocks, type ArtKit, type Backdrop } from '@awm/rom';
import type { MapDef, TerrainId } from '@awm/engine';
import { UI } from './pixels.js';

/**
 * Logical screen of the title: a GBA screen, or one Dual Strike screen, and
 * the height of the plate at its bottom (prompt, version). Dual Strike's is
 * taller: its wallpaper has a caption there, under the plate.
 */
export const SCREEN = { gba: { w: 240, h: 160, band: 48 }, nds: { w: 256, h: 192, band: 64 } } as const;

/** What the scene is drawn from: the main ROM's menu wallpaper, else one of its maps with its graphics, else our night grid. */
export type SceneSource = { kind: 'backdrop'; backdrop: Backdrop } | { kind: 'map'; art: ArtKit; map: MapDef } | { kind: 'none' };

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

/**
 * A map of the game drawn with its own graphics at one pixel per pixel: the
 * terrain blocks the game would pick, buildings in their armies' colours, and
 * the units placed on it (three frames each, for their idle animation).
 */
function drawMap(art: ArtKit, map: MapDef): { ground: HTMLCanvasElement; units: HTMLCanvasElement[] } {
  const W = map.width * 16;
  const H = map.height * 16;
  const [ground, g] = canvasOf(W, H);
  const ids = terrainBlocks(art, map.width, map.height, (i) => map.tiles[i]!.terrain);
  const blocks = new Map<number, Uint8ClampedArray>();
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!;
    if (!blocks.has(id)) blocks.set(id, blockPixels(art, id));
    put(g, blocks.get(id)!, (i % map.width) * 16, Math.floor(i / map.width) * 16);
  }
  const armyOf = (owner: number | null | undefined) => (owner === null || owner === undefined ? -1 : ARMY_ORDER.indexOf(map.players[owner]?.army ?? ''));
  // Row by row, so tall drawings overlap the row above as in the game.
  for (let i = 0; i < ids.length; i++) {
    const x = (i % map.width) * 16;
    const y = Math.floor(i / map.width) * 16;
    const tall = art.tall?.[ids[i]!];
    if (tall) put(g, tallPixels(art, tall[0], tall[1]), x, y - 16, 16, 32);
    const tile = map.tiles[i]!;
    if (!PROPERTIES.has(tile.terrain)) continue;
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
        put(u, spritePixels(art, n + (art.frames[f] ?? 0), armyPalette(art, a)), p.x * 16, p.y * 16);
      }
      units.push(c);
    }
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

/**
 * The title screen's moving picture at its logical size: the source panned
 * slowly (a few pixels a second, whole pixels), clouds and their shadows
 * drifting over a map, the units' idle animation, then the plate at the
 * bottom. `still` (reduced motion): the same picture without movement.
 */
export class TitleScene {
  private ground: HTMLCanvasElement | null = null;
  private units: HTMLCanvasElement[] = [];
  private clouds: { c: HTMLCanvasElement; s: HTMLCanvasElement; x: number; y: number; speed: number }[] = [];
  private grid: CanvasPattern | null = null;

  constructor(
    private ctx: CanvasRenderingContext2D,
    readonly w: number,
    readonly h: number,
    readonly band: number,
    source: SceneSource,
  ) {
    ctx.imageSmoothingEnabled = false;
    if (source.kind === 'backdrop') {
      const b = source.backdrop;
      const [c, g] = canvasOf(b.width, b.height);
      g.putImageData(new ImageData(backdropRgba(b), b.width, b.height), 0, 0);
      this.ground = c;
    } else if (source.kind === 'map') {
      const m = drawMap(source.art, source.map);
      this.ground = m.ground;
      this.units = m.units;
      this.clouds = [0, 1, 2].map((k) => {
        const c = cloud(48 + k * 16, 20 + k * 4, 7 + k * 31);
        return { c, s: shadowOf(c), x: k * 110, y: 6 + k * 30, speed: 5 + k * 2 };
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

  /** Draws the scene at `t` milliseconds. */
  draw(t: number, still = false): void {
    const { ctx, w, h } = this;
    const view = h - this.band;
    ctx.fillStyle = this.grid ?? UI.night;
    ctx.fillRect(0, 0, w, h);
    const time = still ? 0 : Math.max(0, t);
    let ox = 0;
    let oy = 0;
    if (this.ground) {
      const g = this.ground;
      // The wallpaper fills the whole screen behind the plate; a map shows above it.
      const spanX = g.width - w;
      const spanY = (this.units.length || this.clouds.length ? g.height - view : g.height - h);
      ox = spanX > 0 ? -pingPong(time, spanX, 6) : Math.floor((w - g.width) / 2);
      oy = spanY > 0 ? -pingPong(time, spanY, 3) : Math.max(0, Math.floor((view - g.height) / 2));
      ctx.drawImage(g, ox, oy);
      // The units' idle animation: frames 0, 1, 2, 1, 220 ms each.
      const units = this.units[[0, 1, 2, 1][Math.floor(time / 220) % 4]!];
      if (units) ctx.drawImage(units, ox, oy);
    }
    for (const cl of this.clouds) {
      const span = w + cl.c.width + 40;
      const x = Math.floor((cl.x + (time / 1000) * cl.speed) % span) - cl.c.width;
      ctx.drawImage(cl.s, x + 10, cl.y + 26);
    }
    for (const cl of this.clouds) {
      const span = w + cl.c.width + 40;
      const x = Math.floor((cl.x + (time / 1000) * cl.speed) % span) - cl.c.width;
      ctx.drawImage(cl.c, x, cl.y);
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
