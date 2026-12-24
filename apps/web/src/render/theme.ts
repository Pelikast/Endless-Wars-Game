import { Container, Graphics, Text, type Sprite } from 'pixi.js';
import type { WalkHeading } from '@awm/rom';
import { shownHp, type GameState, type Landscape, type StructureState, type StructureType, type TerrainId, type Unit, type UnitTypeId } from '@awm/engine';
import { blinkMark, type Supply, type SupplyBlink } from '../game/supply-marks.js';
import type { DrawnShadows } from './drawn-shadow.js';
import { drawnWeather, tintColour } from './map-look.js';
import { LABEL_FONT, labelFontSize, labelOutline, markSprite, paintBox, paintLabel, type MarkBox } from './marks.js';
import { SUPPLY_COLOURS, SUPPLY_ROWS, SUPPLY_SIZE, supplyFrame } from './supply-pictures.js';
import { graphicsPen, type TilePen } from './tile-pen.js';

/**
 * Graphic theme: the only code that knows what tiles and units look like.
 * The placeholder theme below draws flat shapes; `romTheme` (rom-theme.ts)
 * implements the same interface with the player's own ROM sprites.
 */
export interface UnitLook {
  army: string;
  shownHp: number;
  /** Its HP are hidden from the viewer (`hpHidden`): a "?" in place of the figure, even at full HP. */
  hpHidden: boolean;
  done: boolean;
  dived: boolean;
  capturing: boolean;
  loaded: boolean;
  /** Mirrored to look right (`facesRight`): the drawings face left. */
  faceRight: boolean;
  /** How the marks of its low supplies blink (`supplyBlink`), null when it is short of nothing or shown out of a game. */
  supply: SupplyBlink | null;
}

export interface BoardTheme {
  /** The whole terrain layer, `size` pixels per tile, in the state's weather on the map's `landscape` (normal when absent). */
  terrain(state: GameState, armies: string[], size: number, landscape?: Landscape): Container;
  /** One unit, drawn in a size x size box at (0, 0). */
  unit(unit: Unit, look: UnitLook, size: number): Container;
  /**
   * A unit walking towards `heading`, drawn in a size x size box at (0, 0) (it may reach
   * outside), or null when the theme has no walking drawings for it: the unit then slides.
   */
  walker?(unit: Unit, look: UnitLook, heading: WalkHeading, size: number): Container | null;
  /** True when `walker` has drawings for the unit (absent: the theme has none for any). */
  walks?(unit: Unit): boolean;
  /** True when the unit, moved and waiting for its order, goes on walking the way of its last step (AW1, AW2). */
  holdsHeading?(unit: Unit): boolean;
  /** Army colour, also used by the interface. */
  armyColor(army: string): number;
  /** Pixel-art theme: tiles are drawn at a whole multiple of this many source pixels (16). */
  pixelSize?: number;
  /** The colours the theme's standing drawings paint their shadow with on the ground beside them. */
  drawnShadows?: DrawnShadows;
  /**
   * The same for every standing drawing the theme shows, those borrowed from another ROM too
   * (`romTheme`): kept apart because a borrowed colour may be one the theme's own ground uses
   * (Dual Strike's shadow is AW2's, whose flat mountains keep theirs).
   */
  standingShadows?: DrawnShadows;
}

/**
 * Fog for a terrain layer with standing drawings (16x32 buildings, mountains):
 * the ROM games darken such a drawing as a whole (AW1: OBJ palette 13), so the
 * board shades the ground under them and tints each one by its own tile.
 */
export interface TerrainFog {
  /** Drawn on by the board, above the ground and below the standing drawings. */
  ground: Graphics;
  /** Each standing drawing (or mark on a tile) with the tile it stands on. */
  parts: [Container, number][];
}
export const terrainFogs = new WeakMap<Container, TerrainFog>();

export const ARMY_COLORS: Record<string, number> = {
  orangeStar: 0xe8513c,
  blueMoon: 0x3c6fe0,
  greenEarth: 0x34a04a,
  yellowComet: 0xe0b424,
  blackHole: 0x7a4fa3,
};

export const TERRAIN_COLORS: Record<TerrainId, number> = {
  plain: 0x9fd46e,
  river: 0x63a9ee,
  mountain: 0xb08d68,
  wood: 0x4f9a43,
  road: 0xd2c8ad,
  bridge: 0xc3a577,
  sea: 0x3a78d0,
  shoal: 0xeadb9c,
  reef: 0x3a78d0,
  pipe: 0x7c7c86,
  pipeSeam: 0x8e8e98,
  brokenSeam: 0x9fd46e,
  silo: 0xb7b7a8,
  siloUsed: 0xb7b7a8,
  city: 0xd8d8d8,
  base: 0xd8d8d8,
  airport: 0xd8d8d8,
  port: 0xd8d8d8,
  hq: 0xd8d8d8,
  lab: 0xd8d8d8,
  comTower: 0xd8d8d8,
  structure: 0x4a3f55,
};

const PROPERTY_LETTERS: Partial<Record<TerrainId, string>> = {
  city: 'C',
  base: 'B',
  airport: 'A',
  port: 'P',
  hq: 'HQ',
  lab: 'L',
  comTower: 'T',
};

/** Short labels; language-neutral like map symbols. */
const STRUCTURE_ABBR: Record<StructureType, string> = {
  minicannon: 'mc',
  blackCannon: 'BC',
  laser: 'Lz',
  volcano: 'Vo',
  deathray: 'DR',
  factory: 'Fa',
  blackCrystal: 'Cr',
  blackObelisk: 'Ob',
  gboltWeakPoint: 'GB',
};
/** Arrow on a cannon, pointing where it fires. */
const FACING_ARROW: Record<string, string> = { down: '▼', up: '▲', left: '◀', right: '▶' };

/** Unit labels of the built-in theme. */
const UNIT_ABBR: Record<UnitTypeId, string> = {
  infantry: 'In',
  mech: 'Me',
  recon: 'Re',
  tank: 'Tk',
  mdTank: 'Md',
  neotank: 'Ne',
  megatank: 'Mg',
  apc: 'AP',
  artillery: 'Ar',
  rockets: 'Rk',
  antiAir: 'AA',
  missiles: 'Mi',
  piperunner: 'Pr',
  fighter: 'Fi',
  bomber: 'Bo',
  stealth: 'St',
  blackBomb: 'BB',
  bCopter: 'BC',
  tCopter: 'TC',
  battleship: 'Bs',
  cruiser: 'Cr',
  lander: 'La',
  sub: 'Su',
  blackBoat: 'Bt',
  carrier: 'Ca',
  oozium: 'Oz',
};

const SHAPES: Partial<Record<UnitTypeId, 'circle' | 'diamond' | 'hull' | 'blob'>> = {
  infantry: 'circle',
  mech: 'circle',
  fighter: 'diamond',
  bomber: 'diamond',
  stealth: 'diamond',
  blackBomb: 'diamond',
  bCopter: 'diamond',
  tCopter: 'diamond',
  battleship: 'hull',
  cruiser: 'hull',
  lander: 'hull',
  sub: 'hull',
  blackBoat: 'hull',
  carrier: 'hull',
  oozium: 'blob',
};

/** `color` with each channel multiplied by `f` (capped at 255). */
function shade(color: number, f: number): number {
  const r = Math.min(255, Math.round(((color >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((color >> 8) & 255) * f));
  const b = Math.min(255, Math.round((color & 255) * f));
  return (r << 16) | (g << 8) | b;
}

function label(text: string, size: number, color: number, stroke?: number): Text {
  return new Text({
    text,
    style: {
      fontFamily: LABEL_FONT,
      fontWeight: '700',
      fontSize: labelFontSize(size),
      fill: color,
      ...(stroke !== undefined ? { stroke: { color: stroke, width: labelOutline(size) } } : {}),
    },
  });
}

/**
 * Built-in badge of a property at (px, py) (a rounded square in the owner's colour, with its
 * letter), or null for other terrains: the built-in theme's buildings, and those a ROM's kit
 * has no drawing of (AW1's labs).
 */
export function propertyBadge(terrain: TerrainId, ownerColor: number | null, px: number, py: number, size: number): Sprite | null {
  const letter = PROPERTY_LETTERS[terrain];
  if (!letter) return null;
  const u = size / 16;
  const fill = ownerColor ?? 0xe6e6e6;
  return markSprite(`badge:${letter}:${fill}:${ownerColor !== null}:${size}`, px, py, tileBox(size), (ctx) => {
    paintBox(ctx, 2 * u, 2 * u, 12 * u, 12 * u, 2 * u, shade(fill, ownerColor !== null ? 1.15 : 1), { width: Math.max(1, u), colour: shade(fill, 0.55) });
    paintLabel(ctx, letter, Math.round(8 * u), Math.round(8 * u), 6.5 * u, shade(fill, 0.45));
  });
}

/** A whole tile of `size` pixels. */
const tileBox = (size: number): MarkBox => ({ left: 0, top: 0, right: size, bottom: size });

/** The label of a structure without a drawing: its short name (and where a cannon fires), a cross once destroyed. */
const structureLabel = (st: StructureState): string =>
  st.destroyed ? '✕' : STRUCTURE_ABBR[st.type] + (st.type === 'minicannon' || st.type === 'blackCannon' ? FACING_ARROW[st.facing] : '');

/** Where a structure's hit points show, on the middle tile of its bottom row: that tile's bottom-right corner. */
export const structureHpBox = (size: number): MarkBox => ({ left: size / 2, top: size / 2, right: size, bottom: size });

/** The tile (its x, y) of a structure that carries its hit points. */
export const structureHpTile = (st: Pick<StructureState, 'x' | 'y' | 'width' | 'height'>): [number, number] => [st.x + Math.floor(st.width / 2), st.y + st.height - 1];

/**
 * Black Hole's structures: the ROM's drawing when given, else one block over their footprint
 * with a short label; HP on the tile units attack.
 */
export function drawStructures(
  s: GameState,
  armies: string[],
  size: number,
  armyColor: (army: string) => number,
  /** A ROM's drawing of a structure, when one of the player's has it. */
  drawing?: (st: StructureState) => Container | null,
): Container {
  const layer = new Container();
  const u = size / 16;
  for (const st of s.structures) {
    // A destroyed 1x1 structure left a plain (the engine's rule, from the games): nothing stands there. The Grand Bolt's weak point becomes its body.
    if (st.destroyed && st.width === 1 && st.height === 1 && st.type !== 'gboltWeakPoint') continue;
    const pic = drawing?.(st);
    // The drawings under every mark (a big one reaches over its neighbours' tiles).
    if (pic) layer.addChildAt(pic, 0);
    else {
      const color = st.owner !== null ? armyColor(armies[st.owner] ?? '') : 0x8a5a3a;
      const [w, h] = [st.width * size, st.height * size];
      const name = structureLabel(st);
      const key = `structure:${name}:${st.destroyed ? 0 : color}:${st.width}x${st.height}:${size}`;
      layer.addChild(
        markSprite(key, st.x * size, st.y * size, { left: 0, top: 0, right: w, bottom: h }, (ctx) => {
          paintBox(ctx, u, u, w - 2 * u, h - 2 * u, 3 * u, st.destroyed ? 0x3a3a3a : shade(color, 0.55), { width: Math.max(1, u), colour: st.destroyed ? 0x222222 : shade(color, 0.3) });
          paintLabel(ctx, name, Math.round(w / 2), Math.round(h / 2), (Math.min(st.width, st.height) > 1 ? 9 : 5.5) * u, 0xffffff, 0x000000);
        }),
      );
    }
    if (st.destroyed || st.maxHp === 0) continue;
    const hp = shownHp(st.hp);
    const [tx, ty] = structureHpTile(st);
    layer.addChild(
      markSprite(`structureHp:${hp}:${size}`, tx * size, ty * size, structureHpBox(size), (ctx) => {
        paintBox(ctx, 8.5 * u, 9.5 * u, 7.5 * u, 6.5 * u, u, 0x111111);
        paintLabel(ctx, String(hp), Math.round(12.25 * u), Math.round(12.9 * u), 5 * u, 0xffd24a);
      }),
    );
  }
  return layer;
}

/** The mark in a unit's bottom-left corner: capturing a property, or carrying units (a transport). */
export type CornerMark = 'capture' | 'cargo';

/** Which corner mark a unit shows, if any (capturing first, as a transport never captures). */
export function cornerMark(look: Pick<UnitLook, 'capturing' | 'loaded'>): CornerMark | null {
  return look.capturing ? 'capture' : look.loaded ? 'cargo' : null;
}

/** The figure of a unit's HP badge: none at full HP, "?" when they are hidden from the viewer. */
export function hpBadge(look: Pick<UnitLook, 'shownHp' | 'hpHidden'>): string | null {
  return look.hpHidden ? '?' : look.shownHp < 10 ? String(look.shownHp) : null;
}

/** HP, capture and cargo marks drawn over a unit, and the blinking marks of its low supplies. */
export function drawBadges(c: Container, look: UnitLook, size: number): void {
  const u = size / 16;
  const figure = hpBadge(look);
  if (figure) {
    c.addChild(new Graphics().roundRect(9.5 * u, 9.5 * u, 6.5 * u, 6.5 * u, u).fill(0x111111));
    const hp = label(figure, 5.5 * u, 0xffffff);
    hp.anchor.set(0.5);
    hp.position.set(Math.round(12.75 * u), Math.round(12.9 * u));
    c.addChild(hp);
  }
  const corner = cornerMark(look);
  const badge = corner ? c.addChild(cornerBadge(corner, u)) : null;
  if (look.supply) c.addChild(supplyMarks(look.supply, badge, u));
}

/** The badge of a unit's bottom-left corner, `u` board pixels per source pixel. */
function cornerBadge(corner: CornerMark, u: number): Container {
  const capture = corner === 'capture';
  const badge = new Container();
  badge.addChild(new Graphics().roundRect(0, 9.5 * u, 6.5 * u, 6.5 * u, u).fill(capture ? 0xffffff : 0x222222));
  const mark = label(capture ? '⚑' : '+', 5 * u, capture ? 0x222222 : 0xffffff);
  mark.anchor.set(0.5);
  mark.position.set(Math.round(3.25 * u), Math.round(12.9 * u));
  badge.addChild(mark);
  return badge;
}

/**
 * The marks of a unit's low supplies, each drawn once and shown in its turn (`blinkMark`) as the
 * board is rendered; in the badge's corner (Dual Strike) they take turns with `badge`.
 */
function supplyMarks(blink: SupplyBlink, badge: Container | null, u: number): Container {
  const marks = new Container();
  const [x, y] = blink.corner === 'topRight' ? [(16 - SUPPLY_SIZE) * u, 0] : [0, (16 - SUPPLY_SIZE) * u];
  const drawn = new Map<Supply, Graphics>();
  for (const { mark } of blink.steps) {
    if (mark === null || mark === 'badge' || drawn.has(mark)) continue;
    const g = marks.addChild(new Graphics());
    SUPPLY_ROWS[mark].forEach((row, py) =>
      [...row].forEach((ch, px) => {
        const colour = SUPPLY_COLOURS[ch];
        if (colour) g.rect(x + px * u, y + py * u, u, u).fill(colour);
      }),
    );
    drawn.set(mark, g);
  }
  const show = () => {
    const now = blinkMark(blink, supplyFrame());
    for (const [mark, g] of drawn) g.visible = mark === now;
    if (badge && blink.corner === 'badge') badge.visible = now === 'badge';
  };
  show();
  marks.onRender = show;
  return marks;
}

/** Terrains a road joins, and those a pipe does. */
const ROAD_LINKS = new Set<TerrainId>(['road', 'bridge', ...(Object.keys(PROPERTY_LETTERS) as TerrainId[])]);
const PIPE_LINKS = new Set<TerrainId>(['pipe', 'pipeSeam', 'brokenSeam']);

/**
 * A band `t` sixteenths wide through the tile's centre towards each neighbour `linked` says it
 * joins (a lone tile gets a dot; a tile joined only up or down, a vertical band).
 */
function drawLinks(pen: TilePen, linked: (dx: number, dy: number) => boolean, px: number, py: number, u: number, t: number, colour: number): { h: boolean; v: boolean } {
  const [left, right, up, down] = [linked(-1, 0), linked(1, 0), linked(0, -1), linked(0, 1)];
  const h = left || right;
  const v = up || down;
  const lo = (8 - t / 2) * u;
  const hi = (8 + t / 2) * u;
  if (h || !v) pen.rect(left ? px : px + lo, py + lo, (right ? 16 * u : hi) - (left ? 0 : lo), t * u, colour);
  if (v) pen.rect(px + lo, up ? py : py + lo, t * u, (down ? 16 * u : hi) - (up ? 0 : lo), colour);
  return { h, v };
}

/** The terrain of the tile (dx, dy) away (one step at most), null past the map's edge. */
export type Neighbour = (dx: number, dy: number) => TerrainId | null;

/** The neighbours of tile (x, y) of a state. */
export const neighbourOf =
  (s: GameState, x: number, y: number): Neighbour =>
  (dx, dy) => {
    const nx = x + dx;
    const ny = y + dy;
    return nx >= 0 && ny >= 0 && nx < s.width && ny < s.height ? s.tiles[ny * s.width + nx]!.terrain : null;
  };

/**
 * The built-in drawing of a tile's ground at (px, py), `size` pixels, its colours through `paint`
 * (the weather's tint): the built-in theme's terrain, and the terrains a ROM's kit has no drawing
 * of (AW1's pipes and silos).
 */
export function drawTerrainTile(pen: TilePen, terrain: TerrainId, neighbour: Neighbour, px: number, py: number, size: number, paint: (colour: number) => number): void {
  const u = size / 16; // drawing unit: 1/16 of a tile
  const near = (links: ReadonlySet<TerrainId>) => (dx: number, dy: number) => {
    const n = neighbour(dx, dy);
    return n !== null && links.has(n);
  };
  pen.rect(px, py, size, size, paint(TERRAIN_COLORS[terrain] ?? 0xff00ff));
  switch (terrain) {
    case 'wood':
      for (const [cx, cy] of [
        [5, 9],
        [11, 7],
        [8, 13],
      ] as const) {
        pen.poly([px + (cx - 3) * u, py + (cy + 2) * u, px + cx * u, py + (cy - 4) * u, px + (cx + 3) * u, py + (cy + 2) * u], paint(0x2f6f2a));
      }
      break;
    case 'mountain':
      pen.poly([px + 2 * u, py + 14 * u, px + 8 * u, py + 3 * u, px + 14 * u, py + 14 * u], paint(0x8a6a4c));
      pen.poly([px + 6 * u, py + 6.6 * u, px + 8 * u, py + 3 * u, px + 10 * u, py + 6.6 * u], paint(0xf2f2f2));
      break;
    case 'road':
      // Centre line towards each neighbouring road, bridge or property.
      drawLinks(pen, near(ROAD_LINKS), px, py, u, 1, paint(0xb3a988));
      break;
    case 'bridge':
      for (let i = 1; i < 16; i += 3) pen.rect(px + i * u, py + 2 * u, u, 12 * u, paint(0x9c7e52));
      break;
    case 'river':
      pen.rect(px, py + 6 * u, size, 4 * u, paint(0x4d93db));
      break;
    case 'reef':
      for (const [cx, cy] of [
        [4, 5],
        [11, 4],
        [7, 11],
        [12, 12],
      ] as const) pen.circle(px + cx * u, py + cy * u, 1.5 * u, paint(0x7a6a52));
      break;
    case 'shoal':
      pen.rect(px, py + 12 * u, size, 4 * u, paint(0x9ec8ef));
      break;
    case 'pipe':
    case 'pipeSeam': {
      // The pipe runs towards its neighbouring pipes; a seam is a light band across it.
      const { h, v } = drawLinks(pen, near(PIPE_LINKS), px, py, u, 6, paint(0x55555e));
      if (terrain === 'pipeSeam') {
        if (v && !h) pen.rect(px + 4 * u, py + 7 * u, 8 * u, 2 * u, paint(0xd0d0d8));
        else pen.rect(px + 7 * u, py + 4 * u, 2 * u, 8 * u, paint(0xd0d0d8));
      }
      break;
    }
    case 'silo':
    case 'siloUsed':
      pen.roundRect(px + 4 * u, py + 3 * u, 8 * u, 11 * u, 2 * u, paint(0x6b6b60));
      if (terrain === 'silo') pen.poly([px + 6 * u, py + 9 * u, px + 8 * u, py + 2 * u, px + 10 * u, py + 9 * u], 0xd04040);
      break;
    default:
      break;
  }
}

export const placeholderTheme: BoardTheme = {
  armyColor: (army) => ARMY_COLORS[army] ?? 0x999999,

  terrain(s, armies, size, landscape) {
    const layer = new Container();
    const g = new Graphics();
    layer.addChild(g);
    const weather = drawnWeather(s.weather, landscape);
    const paint = (c: number) => tintColour(c, weather);
    const pen = graphicsPen(g);
    for (let y = 0; y < s.height; y++) {
      for (let x = 0; x < s.width; x++) {
        const owner = s.tiles[y * s.width + x]!.owner;
        const px = x * size;
        const py = y * size;
        drawTerrainTile(pen, s.tiles[y * s.width + x]!.terrain, neighbourOf(s, x, y), px, py, size, paint);
        const badge = propertyBadge(s.tiles[y * s.width + x]!.terrain, owner !== null ? this.armyColor(armies[owner] ?? '') : null, px, py, size);
        if (badge) layer.addChild(badge);
        // Thin grid line: tiles stay readable at every zoom.
        g.rect(px, py, size, 1).fill({ color: 0x000000, alpha: 0.12 });
        g.rect(px, py, 1, size).fill({ color: 0x000000, alpha: 0.12 });
      }
    }
    layer.addChild(drawStructures(s, armies, size, (a) => this.armyColor(a)));
    return layer;
  },

  unit(unit, look, size) {
    const c = new Container();
    const g = new Graphics();
    c.addChild(g);
    const u = size / 16;
    const base = this.armyColor(look.army);
    const fill = look.done ? shade(base, 0.5) : base;
    const edge = shade(base, 0.4);
    const w = Math.max(1, u);
    switch (SHAPES[unit.type]) {
      case 'circle':
        g.circle(8 * u, 8 * u, 6 * u).fill(fill).stroke({ width: w, color: edge });
        break;
      case 'diamond':
        g.poly([8 * u, 1.5 * u, 14.5 * u, 8 * u, 8 * u, 14.5 * u, 1.5 * u, 8 * u]).fill(fill).stroke({ width: w, color: edge });
        break;
      case 'hull':
        g.poly([1.5 * u, 5 * u, 14.5 * u, 5 * u, 12.5 * u, 13 * u, 3.5 * u, 13 * u]).fill(fill).stroke({ width: w, color: edge });
        break;
      case 'blob':
        // Oozium: a low, wide jelly.
        g.ellipse(8 * u, 10 * u, 6.5 * u, 4.5 * u).fill(fill).stroke({ width: w, color: edge });
        g.circle(8 * u, 6 * u, 3.5 * u).fill(fill).stroke({ width: w, color: edge });
        break;
      default:
        g.roundRect(2 * u, 3 * u, 12 * u, 10 * u, 2 * u).fill(fill).stroke({ width: w, color: edge });
    }
    if (look.dived) c.alpha = 0.55;
    const name = label(UNIT_ABBR[unit.type], 5.5 * u, look.done ? 0xc8c8c8 : 0xffffff, edge);
    name.anchor.set(0.5);
    name.position.set(Math.round(8 * u), Math.round(8.5 * u));
    c.addChild(name);
    drawBadges(c, look, size);
    return c;
  },
};
