import type { BattleFace, PowerCo, PowerKit } from '@awm/rom';
import { ARMY_COLOURS, putRgb, tilePicture } from '../battle/pictures.js';

/** Width and height of the cut-in screen: Dual Strike's. */
export const W = 256;
export const H = 192;

/** The pictures of one cut-in, made once when it starts. */
export interface CutinPictures {
  backdrop: HTMLCanvasElement;
  bubbles: HTMLCanvasElement | null;
  burst: HTMLCanvasElement | null;
  /** The CO, drawn with its bottom on the screen's and its centre at x = 184 (`Sprite_QueueCoPortrait`). */
  co: HTMLCanvasElement | null;
  /** The name's letters (16x32 cells; null: a letter the font lacks) at their x in the line. */
  letters: { glyph: HTMLCanvasElement | null; x: number }[];
  /** The whole line's width. */
  width: number;
}

/** Pixels holding palette indices as a canvas; index 0 is clear when `clearZero` (else it is the screen's colour). */
export function indexedPicture(pixels: Uint8Array, w: number, h: number, palette: Uint16Array, clearZero: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const v = pixels[i] ?? 0;
    if (clearZero && !(v & 15)) continue;
    putRgb(img.data, i * 4, palette[v] ?? 0);
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}

/** `BreakText_Load`'s advance after a letter. */
function advance(ch: string): number {
  if (ch === ' ') return 4;
  if (ch === '-') return 10;
  if ("'il".includes(ch)) return 8;
  if ('Ij'.includes(ch)) return 12;
  return 15;
}

/**
 * `BreakText_Load`: each letter's glyph (-1 when the font lacks it: not drawn, no width) and x,
 * centred in its 16-pixel cell, and the line's width.
 */
export function letterLayout(name: string, letters: string): { cells: { glyph: number; x: number }[]; width: number } {
  const cells: { glyph: number; x: number }[] = [];
  let x = 0;
  for (const ch of name) {
    const glyph = letters.indexOf(ch);
    if (glyph < 0) {
      cells.push({ glyph, x });
      continue;
    }
    const a = advance(ch);
    cells.push({ glyph, x: x - ((16 - a) >> 1) });
    x += a;
  }
  return { cells, width: x };
}

/** Pictures from Dual Strike: the backdrop in the army's colours (`army`: `ARMY_ORDER` index), the CO, the name. */
export function romPictures(kit: PowerKit, co: PowerCo, name: string, army: number): CutinPictures {
  const palette = kit.backdrop.palettes[army] ?? kit.backdrop.palettes[0] ?? new Uint16Array(16);
  const layers = kit.superLayers;
  const { cells, width } = letterLayout(name, kit.font.letters);
  const glyphs = new Map<number, HTMLCanvasElement | null>();
  const glyph = (g: number) => {
    if (!glyphs.has(g)) {
      const tiles = kit.font.glyphs[g];
      glyphs.set(g, tiles ? tilePicture(tiles, 2, 4, kit.font.palette) : null);
    }
    return glyphs.get(g) ?? null;
  };
  return {
    backdrop: indexedPicture(co.blackHole || army === 4 ? kit.backdrop.blackHole : kit.backdrop.allied, W, H, palette, false),
    bubbles: layers ? indexedPicture(layers.bubbles, W, H, palette, true) : null,
    burst: layers ? indexedPicture(layers.burst, W, H, layers.burstPalette, true) : null,
    co: tilePicture(co.picture, 18, 24, co.palette),
    letters: cells.map((l) => ({ glyph: l.glyph < 0 ? null : glyph(l.glyph), x: l.x })),
    width,
  };
}

/**
 * Our own cut-in when Dual Strike's is not on the device (or lacks this CO): speed lines in the
 * army's colour, the CO's dialogue portrait doubled, and the power's name in the interface font
 * as a single "letter".
 */
export function drawnPictures(face: BattleFace | null, name: string, army: number): CutinPictures {
  const backdrop = document.createElement('canvas');
  backdrop.width = W;
  backdrop.height = H;
  const g = backdrop.getContext('2d')!;
  g.fillStyle = ARMY_COLOURS[army] ?? ARMY_COLOURS[0]!;
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(248, 248, 248, 0.5)';
  // Speed lines, 8-pixel aligned, lit from the top left like the rest of the art.
  for (let i = 0; i < 12; i++) g.fillRect((i * 72) % W, 8 + i * 16, 48 + ((i * 40) % 96), 4);
  let co: HTMLCanvasElement | null = null;
  const tiles = face?.moods[0];
  if (face && tiles) {
    const small = tilePicture(tiles, 6, 6, face.palette);
    co = document.createElement('canvas');
    co.width = 144;
    co.height = 96;
    const c = co.getContext('2d')!;
    c.imageSmoothingEnabled = false;
    c.drawImage(small, 24, 0, 96, 96);
  }
  const text = document.createElement('canvas');
  text.width = W;
  text.height = 32;
  const t = text.getContext('2d')!;
  t.font = "16px 'Tiny5', monospace";
  t.textBaseline = 'middle';
  t.fillStyle = '#181830';
  t.fillText(name, 9, 17, W - 16);
  t.fillStyle = '#f8f8f8';
  t.fillText(name, 8, 16, W - 16);
  return { backdrop, bubbles: null, burst: null, co, letters: [{ glyph: text, x: 0 }], width: W };
}
