import { Container, Rectangle, type Renderer } from 'pixi.js';
import { isProperty, STRUCTURE_SIZE, type MapDef, type Ruleset, type StructureType, type TerrainId, type UnitTypeId } from '@awm/engine';
import { placeStructure, previewState } from '../editor/doc.js';
import { armySides, looksRight } from './army-sides.js';
import { restingUnits } from './resting-units.js';
import type { BoardTheme } from './theme.js';

/** Source pixels per tile the pictures are drawn at: one logical pixel each on the console screens. */
const TILE = 16;

/** Pictures of one palette side by side in one image: cell `i` starts at `i * w`. */
export interface PictureStrip {
  url: string;
  /** Size of one cell in pixels. */
  w: number;
  h: number;
}

/** What the pictures are drawn from: the edited map's armies, ground and rules. */
export interface PaletteMap {
  map: MapDef;
  rules: Ruleset;
}

/**
 * Terrain cells are the tile and the 8 pixels above it: the standing drawings (buildings,
 * mountains) rise over the tile above on the board.
 */
const TERRAIN_CELL = { w: TILE, h: TILE + 8 };
/** Structures (up to 4×4 tiles) are fitted into one cell; one-tile ones keep their own pixels. */
const STRUCTURE_CELL = 24;

/**
 * The 3×3 tiles a terrain is drawn among, so the board's joins (shores, rivers, roads,
 * pipes) look as they do on a map: the middle tile is the picture.
 */
function terrainScene(terrain: TerrainId): TerrainId[] {
  const row = (a: TerrainId, b: TerrainId, c: TerrainId) => [a, b, c];
  const around = (t: TerrainId, mid: TerrainId) => [...row(t, t, t), ...row(t, mid, t), ...row(t, t, t)];
  switch (terrain) {
    case 'sea':
    case 'reef':
      return around('sea', terrain);
    case 'shoal':
      return [...row('plain', 'plain', 'plain'), ...row('shoal', 'shoal', 'shoal'), ...row('sea', 'sea', 'sea')];
    case 'river':
    case 'road':
    case 'pipe':
      return [...row('plain', 'plain', 'plain'), ...row(terrain, terrain, terrain), ...row('plain', 'plain', 'plain')];
    case 'bridge':
      return [...row('plain', 'plain', 'plain'), ...row('river', 'bridge', 'river'), ...row('plain', 'plain', 'plain')];
    case 'pipeSeam':
      return [...row('plain', 'plain', 'plain'), ...row('pipe', 'pipeSeam', 'pipe'), ...row('plain', 'plain', 'plain')];
    default:
      return around('plain', terrain);
  }
}

/** An empty map of plains with the edited map's armies, ground and weather. */
function sceneMap(from: MapDef, width: number, height: number): MapDef {
  return {
    formatVersion: 1,
    name: '',
    width,
    height,
    tiles: Array.from({ length: width * height }, () => ({ terrain: 'plain' as TerrainId })),
    units: [],
    players: from.players.map((p) => ({ ...p })),
    rules: from.rules,
    landscape: from.landscape,
    weather: from.weather,
  };
}

/**
 * Pictures of the editor's palettes drawn by the board's theme (the ROM's graphics when they
 * are there): each terrain, building, unit and structure in the chosen army's colour. Drawn
 * once per palette, army and ground into one image read back from the renderer.
 */
export class PaletteArt {
  private cache = new Map<string, PictureStrip>();

  constructor(
    private renderer: Renderer,
    private theme: BoardTheme,
  ) {}

  /** The terrains, properties owned by `owner` (neutral when null). */
  terrains(list: readonly TerrainId[], owner: number | null, ctx: PaletteMap): PictureStrip {
    const m = ctx.map;
    const key = `t|${list.join()}|${owner === null ? '' : m.players[owner]?.army}|${m.landscape ?? ''}|${m.weather ?? ''}|${m.players.map((p) => p.army).join()}`;
    return this.cached(key, () => {
      const scene = sceneMap(m, list.length * 3, 3);
      list.forEach((terrain, i) =>
        terrainScene(terrain).forEach((tr, k) => {
          scene.tiles[(k % 3) + i * 3 + Math.floor(k / 3) * scene.width] = isProperty(tr) ? { terrain: tr, owner } : { terrain: tr };
        }),
      );
      const s = previewState(scene, ctx.rules);
      const layer = this.theme.terrain(s, s.players.map((p) => p.army), TILE, scene.landscape);
      const src = this.read(layer, scene.width, scene.height);
      return this.strip(list.length, TERRAIN_CELL.w, TERRAIN_CELL.h, (g, i) =>
        g.drawImage(src, (i * 3 + 1) * TILE, TILE - 8, TERRAIN_CELL.w, TERRAIN_CELL.h, i * TERRAIN_CELL.w, 0, TERRAIN_CELL.w, TERRAIN_CELL.h),
      );
    });
  }

  /** The units of `owner`'s army, full health, looking as on the edited map. */
  units(list: readonly UnitTypeId[], owner: number, ctx: PaletteMap): PictureStrip {
    const m = ctx.map;
    const sides = armySides(m);
    const key = `u|${list.join()}|${m.players[owner]?.army}|${looksRight(sides, owner)}`;
    return this.cached(key, () => {
      const scene = sceneMap(m, list.length, 1);
      scene.units = list.map((type, i) => ({ type, owner, x: i, y: 0 }));
      const s = previewState(scene, ctx.rules);
      const layer = new Container();
      for (const c of restingUnits(this.theme, s.units, s.players.map((p) => p.army), sides, TILE)) layer.addChild(c);
      const src = this.read(layer, scene.width, 1);
      return this.strip(list.length, TILE, TILE, (g, i) => g.drawImage(src, i * TILE, 0, TILE, TILE, i * TILE, 0, TILE, TILE));
    });
  }

  /** The structures of `owner` (neutral when null), each fitted into its cell. */
  structures(list: readonly StructureType[], owner: number | null, ctx: PaletteMap): PictureStrip {
    const m = ctx.map;
    const key = `s|${list.join()}|${owner === null ? '' : m.players[owner]?.army}|${m.landscape ?? ''}`;
    return this.cached(key, () => {
      const scene = sceneMap(m, list.length * 4, 4);
      list.forEach((type, i) => placeStructure(scene, type, i * 4, 0, owner));
      const s = previewState(scene, ctx.rules);
      // A palette shows what is placed, not its hit points (drawn only for structures with some).
      for (const st of s.structures) st.maxHp = 0;
      const layer = this.theme.terrain(s, s.players.map((p) => p.army), TILE, scene.landscape);
      const src = this.read(layer, scene.width, scene.height);
      return this.strip(list.length, STRUCTURE_CELL, STRUCTURE_CELL, (g, i) => {
        const [w, h] = STRUCTURE_SIZE[list[i] ?? 'minicannon'];
        const sw = w * TILE;
        const sh = h * TILE;
        // Bigger ones shrink smoothly (a thumbnail); a one-tile structure keeps its pixels, centred.
        const k = Math.min(1, STRUCTURE_CELL / Math.max(sw, sh));
        const dw = Math.round(sw * k);
        const dh = Math.round(sh * k);
        g.imageSmoothingEnabled = k < 1;
        g.drawImage(src, i * 4 * TILE, 0, sw, sh, i * STRUCTURE_CELL + Math.floor((STRUCTURE_CELL - dw) / 2), Math.floor((STRUCTURE_CELL - dh) / 2), dw, dh);
      });
    });
  }

  private cached(key: string, draw: () => PictureStrip): PictureStrip {
    let hit = this.cache.get(key);
    if (!hit) {
      hit = draw();
      this.cache.set(key, hit);
    }
    return hit;
  }

  /** Reads a drawn layer back as a canvas of `w` × `h` tiles, then frees it. */
  private read(layer: Container, w: number, h: number): CanvasImageSource {
    const canvas = this.renderer.extract.canvas({ target: layer, frame: new Rectangle(0, 0, w * TILE, h * TILE), resolution: 1, antialias: false });
    layer.destroy({ children: true });
    return canvas as CanvasImageSource;
  }

  private strip(n: number, w: number, h: number, draw: (g: CanvasRenderingContext2D, i: number) => void): PictureStrip {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, n * w);
    canvas.height = h;
    const g = canvas.getContext('2d');
    if (!g) return { url: '', w, h };
    g.imageSmoothingEnabled = false;
    for (let i = 0; i < n; i++) draw(g, i);
    return { url: canvas.toDataURL(), w, h };
  }
}
