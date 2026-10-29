import type { CaptureKit, SpriteAnimation, SpriteCell } from '@awm/rom';
import { pixelCanvas, UI } from '../../brand/pixels.js';
import { ARMY_COLOURS, tilePicture } from '../battle/pictures.js';

/** A picture and where its top left sits from the sprite's position, in Dual Strike pixels. */
export interface Placed {
  image: HTMLCanvasElement;
  x: number;
  y: number;
}

/** The pictures of one capture, made when it starts. */
export interface CapturePictures {
  card: Placed;
  /** The property before and after it changes hands (the same when it does not). */
  before: Placed;
  after: Placed;
  /** The soldier's frames by cell set, and its animations (`[frames, cell set]` steps). */
  soldier: { frames: Placed[]; animations: readonly (readonly [number, number])[][] };
  /** "CAPT!", or our own line. */
  banner: Placed;
}

/** Who and what: armies are `ARMY_ORDER` indices, -1 for a neutral property. */
export interface CaptureLook {
  terrain: string;
  oldArmy: number;
  army: number;
}

/** `PropertyPicture_Load`: the picture by terrain (HQs by army); any other property takes the city's. */
const PICTURES: Record<string, number> = { city: 5, base: 6, airport: 7, port: 8, lab: 9 };

function propertyPicture(kit: CaptureKit, cell: SpriteCell, terrain: string, army: number): Placed {
  const index = terrain === 'hq' ? Math.max(0, army) : (PICTURES[terrain] ?? 5);
  const tiles = kit.properties[index] ?? new Uint8Array(0);
  // `0b9` holds the neutral colours first, then the armies'.
  const palette = kit.palettes[army + 1] ?? kit.palettes[0] ?? new Uint16Array(16);
  return { image: tilePicture(tiles, cell.w / 8, cell.h / 8, palette), x: cell.x, y: cell.y };
}

function cellPicture(tiles: Uint8Array, cell: SpriteCell, palette: Uint16Array): Placed {
  return { image: tilePicture(tiles.subarray(cell.tile * 32), cell.w / 8, cell.h / 8, palette), x: cell.x, y: cell.y };
}

/** The first cell set an animation shows. */
const firstCell = (a: SpriteAnimation, animation: number): SpriteCell | undefined => a.cells[a.animations[animation]?.[0]?.[1] ?? 0];

/** Dual Strike's pictures, or null when the kit lacks one of the cells the capture draws. */
export function romPictures(kit: CaptureKit, look: CaptureLook): CapturePictures | null {
  const card = firstCell(kit.card, 0);
  const banner = firstCell(kit.card, 1);
  const property = firstCell(kit.property, 0);
  const soldierTiles = kit.soldiers[Math.max(0, look.army)];
  const palette = kit.palettes[look.army + 1];
  if (!card || !banner || !property || !soldierTiles || !palette) return null;
  return {
    card: cellPicture(kit.text, card, kit.textPalette),
    banner: cellPicture(kit.text, banner, kit.textPalette),
    before: propertyPicture(kit, property, look.terrain, look.oldArmy),
    after: propertyPicture(kit, property, look.terrain, look.army),
    soldier: { frames: kit.soldier.cells.map((c) => cellPicture(soldierTiles, c, palette)), animations: kit.soldier.animations },
  };
}

/** A 15-bit colour `k` of the way to white (k > 0) or to the outline ink (k < 0). */
function tone(hex: string, k: number): string {
  const to = k > 0 ? [248, 248, 248] : [0x18, 0x18, 0x30];
  const rgb = [1, 3, 5].map((i, c) => {
    const v = parseInt(hex.slice(i, i + 2), 16);
    return Math.round((v + (to[c]! - v) * Math.abs(k)) / 8) * 8;
  });
  return `#${rgb.map((v) => Math.min(248, v).toString(16).padStart(2, '0')).join('')}`;
}

const NEUTRAL = '#a8a8b0';
const colour = (army: number) => ARMY_COLOURS[army] ?? NEUTRAL;

/** Our soldier, 10 pixels wide, lit from the top left: standing, crouching, in the air, saluting. */
const SOLDIER: string[][] = [
  ['...kkkk...', '..klaaak..', '.klaaaaak.', '.kddddddk.', '..kssssk..', '..kssssk..', '..kkkkkk..', '.kaaaaaak.', 'kaaaaaaaak', 'kskaaaaksk', '.kkaaaakk.', '..kddddk..', '..kdkkdk..', '.kkk..kkk.'],
  ['...kkkk...', '..klaaak..', '.klaaaaak.', '.kddddddk.', '..kssssk..', '..kkkkkk..', '.kaaaaaak.', 'kskaaaaksk', '.kddddddk.', '.kdkkkkdk.', 'kkk....kkk'],
  ['...kkkk...', '..klaaak..', '.klaaaaak.', '.kddddddk.', '..kssssk..', '..kssssk..', 'k.kkkkkk.k', 'skaaaaaaks', '.kaaaaaak.', '..kaaaak..', '..kddddk..', '.kddkkddk.', '.kkk..kkk.'],
  ['...kkkk...', '..klaaakk.', '.klaaaaksk', '.kddddddsk', '..ksssskak', '..ksssskak', '..kkkkkkak', '.kaaaaaaak', 'kaaaaaaak.', 'kskaaaak..', '.kkaaaak..', '..kddddk..', '..kdkkdk..', '.kkk..kkk.'],
];
/** Our cells: the frame and how high it stands (the jump goes up 10 pixels and comes down in 13 frames, like the game's). */
const DRAWN_CELLS: [number, number][] = [[0, -24], [1, -24], [2, -30], [2, -34], [3, -24]];
const DRAWN_ANIMATIONS: [number, number][][] = [[[1, 0]], [[2, 1], [2, 2], [4, 3], [2, 2], [2, 1], [1, 0]], [[1, 0]], [[1, 4]]];

function drawnSoldier(army: number): CapturePictures['soldier'] {
  const a = colour(army);
  const key = { k: UI.ink, a, l: tone(a, 0.5), d: tone(a, -0.35), s: '#f8c8a0' };
  const frames = DRAWN_CELLS.map(([frame, y]) => {
    const rows = SOLDIER[frame] ?? [];
    // In a 16x32 cell, standing on its bottom row like the game's.
    const padded = [...Array<string>(32 - rows.length).fill(''), ...rows].map((r) => `...${r}...`.padEnd(16, '.'));
    return { image: pixelCanvas(padded, key), x: -8, y };
  });
  return { frames, animations: DRAWN_ANIMATIONS };
}

/** Our property: a block of offices in the owner's colours, its ground on row 48 like the game's. */
function drawnProperty(army: number): Placed {
  const a = colour(army);
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 64;
  const g = c.getContext('2d')!;
  const box = (x: number, y: number, w: number, h: number, fill: string) => {
    g.fillStyle = fill;
    g.fillRect(x, y, w, h);
  };
  box(5, 13, 22, 36, UI.ink);
  box(6, 14, 20, 34, a);
  box(6, 14, 20, 3, tone(a, 0.5));
  box(6, 17, 2, 31, tone(a, 0.3));
  box(23, 17, 3, 31, tone(a, -0.3));
  for (let y = 20; y < 40; y += 6) for (let x = 10; x < 22; x += 5) box(x, y, 3, 3, tone(a, -0.5));
  box(13, 41, 6, 7, UI.ink);
  box(14, 42, 4, 6, tone(a, -0.6));
  box(14, 9, 2, 4, UI.ink);
  box(16, 6, 6, 4, UI.brass);
  return { image: c, x: -16, y: -48 };
}

function drawnCard(army: number): Placed {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = UI.ink;
  g.fillRect(1, 0, 62, 64);
  g.fillRect(0, 1, 64, 62);
  g.fillStyle = UI.steelHi;
  g.fillRect(1, 1, 62, 62);
  g.fillStyle = '#f0f0f0';
  g.fillRect(3, 3, 58, 58);
  g.fillStyle = colour(army);
  g.fillRect(3, 3, 58, 4);
  g.fillRect(3, 57, 58, 4);
  return { image: c, x: -32, y: -64 };
}

/** The line in the interface font at its own size, doubled when it fits, outlined in ink. */
function drawnBanner(text: string): Placed {
  const line = document.createElement('canvas');
  const l = line.getContext('2d')!;
  l.font = "8px 'Tiny5', monospace";
  line.width = Math.min(62, Math.ceil(l.measureText(text).width) + 2);
  line.height = 11;
  l.font = "8px 'Tiny5', monospace";
  l.textBaseline = 'top';
  l.fillStyle = UI.ink;
  for (const [dx, dy] of [[0, 1], [2, 1], [1, 0], [1, 2], [2, 2]] as const) l.fillText(text, dx, dy);
  l.fillStyle = UI.brass;
  l.fillText(text, 1, 1);
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = false;
  const k = line.width * 2 <= 64 ? 2 : 1;
  g.drawImage(line, (64 - line.width * k) >> 1, (32 - line.height * k) >> 1, line.width * k, line.height * k);
  return { image: c, x: -32, y: -32 };
}

/** Ours, when Dual Strike's are not on the device: the same layout and timing, our own drawings. */
export function drawnPictures(look: CaptureLook, taken: string): CapturePictures {
  return {
    card: drawnCard(look.army),
    banner: drawnBanner(taken),
    before: drawnProperty(look.oldArmy),
    after: drawnProperty(look.army),
    soldier: drawnSoldier(look.army),
  };
}
