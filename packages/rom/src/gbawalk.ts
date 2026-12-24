import type { UnitTypeId } from '@awm/engine';
import { ARMY_ORDER, WALK_HEADINGS, type ArtKit, type UnitWalk, type WalkStep } from './art.js';
import { lz77, lz77Size, u16s, type GbaRom } from './bytes.js';
import { animationFrames, objectFromOam, readSpriteFile, tileBytesUsed, type SpriteObject } from './dsanim.js';
import { UNITS } from './gba.js';

/**
 * AW1's and AW2's drawings of the units on the move (docs/research/README.md, "Units on the move"):
 * one record per unit type (`UNITS` numbering, 0 unused), the same layout in both games:
 * - five LZ77 sheets of 4bpp tiles, one per army colour (`ARMY_ORDER`; AW1 0x0801BCD8 maps the
 *   owner to it), 9 or 6 drawings of 3x3 tiles each;
 * - an animation with one looping script per heading (left, right, down, up) over its cell sets
 *   (OAM entries placed from the middle of the unit's resting drawing). AW1 holds pointers: the
 *   cell table, then the four scripts of (0x1000 | cell, frames) pairs closed by 0x2000, and the
 *   OAM tiles count in the sheet. AW2 holds the halfword file Dual Strike uses too
 *   (`readSpriteFile`), whose cell sets end with one more halfword per entry: the sheet tile copied
 *   to the entry's OAM tile, as in Dual Strike's walking files;
 * - 12 more bytes (the game's own state, not read).
 */

const RECORD = 36;
const ANIMATION = 20;
/** Bytes of one 3x3 drawing: the sheets hold a whole number of them. */
const DRAWING = 9 * 32;
const MAX_SHEET = 0x4000;

/** Side of the kit's walking frames. */
const SIZE = 32;
/**
 * How far below its tile a kit frame of these games reaches (map pixels): the planes' shadows hang
 * that low, where Dual Strike's frames stand on the tile's bottom.
 */
export const GBA_WALK_DROP = 4;
/** The games' origin in a frame: the middle of a resting drawing that fills its tile. */
const ORIGIN_X = SIZE / 2;
const ORIGIN_Y = SIZE - GBA_WALK_DROP - 8;

interface Animation {
  cells: SpriteObject[][];
  /** (cell, frames) steps of each heading. */
  scripts: [cell: number, ticks: number][][];
}

/** AW1's cell: a count, then that many OAM entries. */
function readCell(rom: GbaRom, at: number): SpriteObject[] | null {
  const count = rom.u16(at);
  if (count < 1 || count > 64) return null;
  const cell: SpriteObject[] = [];
  for (let i = 0; i < count; i++) {
    const o = objectFromOam(rom.u16(at + 2 + i * 6), rom.u16(at + 4 + i * 6), rom.u16(at + 6 + i * 6));
    if (!o) return null;
    cell.push(o);
  }
  return cell;
}

/** AW1's animation: five pointers, to the cell table and to the script of each heading. */
function readPointedAnimation(rom: GbaRom, at: number): Animation | null {
  const table = rom.ptrAt(at);
  const first = rom.ptrAt(at + 4);
  if (table === null || first === null) return null;
  // The first script follows the cell table: its place gives the number of cells.
  const count = (first - table) / 4;
  if (!Number.isInteger(count) || count < 1 || count > 64) return null;
  const cells: SpriteObject[][] = [];
  for (let c = 0; c < count; c++) {
    const p = rom.ptrAt(table + c * 4);
    const cell = p === null ? null : readCell(rom, p);
    if (!cell) return null;
    cells.push(cell);
  }
  const scripts: Animation['scripts'] = [];
  for (let h = 0; h < WALK_HEADINGS.length; h++) {
    let p = rom.ptrAt(at + 4 + h * 4);
    if (p === null) return null;
    const steps: [number, number][] = [];
    for (; rom.u16(p) !== 0x2000; p += 4) {
      const cell = rom.u16(p) & 0xfff;
      const ticks = rom.u16(p + 2);
      if (rom.u16(p) >> 12 !== 1 || cell >= count || !ticks || steps.length >= 16) return null;
      steps.push([cell, ticks]);
    }
    scripts.push(steps);
  }
  return { cells, scripts };
}

/**
 * AW2's animation file, its cells drawing from the sheet: each set is a count, the OAM entries,
 * then the sheet tile of each entry (the OAM's own tile number is where it lands in VRAM).
 */
function readUploadedAnimation(rom: GbaRom, at: number): Animation | null {
  const file = readSpriteFile(rom, at + rom.base);
  if (!file) return null;
  const table = at + rom.u16(at);
  const cells = file.sets.map((set, c) => {
    const sources = table + rom.u16(table + c * 2) + 2 + set.length * 6;
    return set.map((o, i) => ({ ...o, tile: rom.u16(sources + i * 2) & 0x3ff }));
  });
  const scripts = WALK_HEADINGS.map((_, h) => animationFrames(file, h).map(([ticks, cell]): [number, number] => [cell, ticks]));
  return { cells, scripts };
}

/** The animation at file offset `at`, in either game's format: AW1's starts with a pointer. */
const readAnimation = (rom: GbaRom, at: number): Animation | null => (rom.ptrAt(at) !== null ? readPointedAnimation(rom, at) : readUploadedAnimation(rom, at));

/** The sheets (file offsets, one per army) and the animation of the record at `at`, or null when it is not one. */
function readRecord(rom: GbaRom, at: number): { sheets: number[]; animation: Animation } | null {
  const sheets: number[] = [];
  for (let a = 0; a < ARMY_ORDER.length; a++) {
    const p = rom.ptrAt(at + a * 4);
    const size = p === null ? 0 : lz77Size(rom, p);
    if (p === null || !size || size % DRAWING || size > MAX_SHEET) return null;
    sheets.push(p);
  }
  const p = rom.ptrAt(at + ANIMATION);
  const animation = p === null ? null : readAnimation(rom, p);
  if (!animation || animation.scripts.some((steps) => !steps.length)) return null;
  // Every tile a cell draws must be in every army's sheet.
  const used = tileBytesUsed(animation.cells);
  return sheets.every((sheet) => used <= lz77Size(rom, sheet)) ? { sheets, animation } : null;
}

/** Offset of the record table: records 0 and 1 share a sheet and an animation, and every type of `types` has one. */
function findRecords(rom: GbaRom, types: readonly number[]): number {
  const end = (Math.max(...types) + 1) * RECORD;
  for (let at = 0; at + end <= rom.size; at += 4) {
    if (rom.u32(at) !== rom.u32(at + RECORD) || rom.u32(at + ANIMATION) !== rom.u32(at + RECORD + ANIMATION)) continue;
    if (rom.ptrAt(at) === null || rom.ptrAt(at + ANIMATION) === null) continue;
    if (types.every((type) => readRecord(rom, at + type * RECORD))) return at;
  }
  return -1;
}

/**
 * A cell's mirror image about the origin shows the same tiles flipped: the two share one frame,
 * the flat drawing of the cell (`plain`) or of its mirror image (`mirrored`).
 */
function cellKey(cell: readonly SpriteObject[], mirrored: boolean): string {
  return cell
    .map((s) => [mirrored ? -s.x - s.w : s.x, s.y, s.w, s.h, s.tile, s.hflip !== mirrored, s.vflip].join())
    .sort()
    .join(';');
}

/** Draws `cell` with `sheet`'s tiles into a `SIZE` square frame of 4bpp tiles in rows. */
function drawCell(cell: readonly SpriteObject[], sheet: Uint8Array): Uint8Array {
  const frame = new Uint8Array((SIZE * SIZE) / 2);
  // The first OAM entry shows in front.
  for (let i = cell.length - 1; i >= 0; i--) {
    const s = cell[i]!;
    for (let y = 0; y < s.h; y++) {
      for (let x = 0; x < s.w; x++) {
        const X = ORIGIN_X + s.x + x;
        const Y = ORIGIN_Y + s.y + y;
        if (X < 0 || Y < 0 || X >= SIZE || Y >= SIZE) continue;
        const sx = s.hflip ? s.w - 1 - x : x;
        const sy = s.vflip ? s.h - 1 - y : y;
        // One-dimensional OBJ mapping: the tiles of a sprite follow each other, row by row.
        const tile = s.tile + (sy >> 3) * (s.w >> 3) + (sx >> 3);
        const byte = sheet[tile * 32 + (sy & 7) * 4 + ((sx & 7) >> 1)] ?? 0;
        const value = sx & 1 ? byte >> 4 : byte & 15;
        if (!value) continue;
        const o = (Math.floor(Y / 8) * (SIZE / 8) + Math.floor(X / 8)) * 32 + (Y & 7) * 4 + ((X & 7) >> 1);
        frame[o] = X & 1 ? (frame[o]! & 0x0f) | (value << 4) : (frame[o]! & 0xf0) | value;
      }
    }
  }
  return frame;
}

/** The cells to draw (one per distinct picture, mirror images apart) and the cycles that show them. */
function layOut({ cells, scripts }: Animation): { drawn: SpriteObject[][]; cycles: WalkStep[][] } {
  const drawn: SpriteObject[][] = [];
  const frames = new Map<string, number>();
  const cycles = scripts.map((script) =>
    script.map(([c, ticks]): WalkStep => {
      const cell = cells[c]!;
      const mirror = frames.get(cellKey(cell, true));
      if (mirror !== undefined) return [mirror, true, ticks];
      const key = cellKey(cell, false);
      let frame = frames.get(key);
      if (frame === undefined) {
        frame = drawn.push(cell) - 1;
        frames.set(key, frame);
      }
      return [frame, false, ticks];
    }),
  );
  return { drawn, cycles };
}

/** The record table's drawings of the unit types `ids` (those the game has), or undefined when the table or a sheet cannot be read. */
function readWalk(rom: GbaRom, ids: readonly UnitTypeId[]): UnitWalk | undefined {
  const types = ids.map((id) => UNITS.indexOf(id)).filter((type) => type > 0);
  const table = types.length ? findRecords(rom, types) : -1;
  if (table < 0) return undefined;
  const frames: Uint8Array[] = [];
  /** First frame of each (sheet, animation) pair already drawn: armies and types share them. */
  const done = new Map<string, number>();
  const units: Partial<Record<UnitTypeId, number[]>> = {};
  const cycles: Partial<Record<UnitTypeId, WalkStep[][]>> = {};
  for (const type of types) {
    const record = readRecord(rom, table + type * RECORD);
    const id = UNITS[type];
    if (!record || !id) return undefined;
    const layout = layOut(record.animation);
    const firsts: number[] = [];
    for (const sheet of record.sheets) {
      const key = `${sheet}:${rom.u32(table + type * RECORD + ANIMATION)}`;
      let first = done.get(key);
      if (first === undefined) {
        const tiles = lz77(rom, sheet, MAX_SHEET);
        if (!tiles) return undefined;
        first = frames.length;
        for (const cell of layout.drawn) frames.push(drawCell(cell, tiles));
        done.set(key, first);
      }
      firsts.push(first);
    }
    units[id] = firsts;
    cycles[id] = layout.cycles;
  }
  const tiles = new Uint8Array(frames.length * ((SIZE * SIZE) / 2));
  frames.forEach((frame, i) => tiles.set(frame, i * frame.length));
  return { size: SIZE, tiles, units, cycles };
}

/**
 * AW2's moving units' own palettes (0x0810EA60 in the US ROM, loaded from 0x08035738): five rows,
 * one per army, each starting with the map palettes' two colours and sharing colour 3.
 */
function findWalkPalettes(rom: GbaRom): Uint16Array | null {
  for (const at of rom.findAll([0x39, 0x67, 0xff, 0x7f])) {
    if (at % 2) continue;
    const rows = ARMY_ORDER.map((_, a) => at + a * 32);
    if (rows.every((row) => rom.u16(row) === 0x6739 && rom.u16(row + 2) === 0x7fff && rom.u16(row + 6) === 0x437f)) return u16s(rom.bytes, at, ARMY_ORDER.length * 16);
  }
  return null;
}

/** AW2's moving units (table at 0x0849CD88 in the US ROM) in their own palettes. */
function readAw2Walk(rom: GbaRom, ids: readonly UnitTypeId[]): UnitWalk | undefined {
  const palettes = findWalkPalettes(rom);
  const walk = palettes && readWalk(rom, ids);
  return walk ? { ...walk, palettes } : undefined;
}

/**
 * AW1's or AW2's `kit` with the drawings of its units on the move (those `kit.units` has), as it is
 * when the ROM's cannot be read. AW1's (table at 0x08081AFC in the US ROM) are in the army
 * palettes of the map.
 */
export function withWalk(rom: GbaRom, kit: ArtKit): ArtKit {
  const ids = Object.keys(kit.units) as UnitTypeId[];
  const walk = kit.game === 'aw2' ? readAw2Walk(rom, ids) : readWalk(rom, ids);
  return walk ? { ...kit, walk } : kit;
}
