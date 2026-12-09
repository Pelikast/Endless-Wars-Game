import type { UnitTypeId } from '@awm/engine';
import type { BattleCell, BattleFlash, BattleKit, BattleLayer, BattleShot, BattleSprite, BattleUnit } from './battle.js';
import { u16s, type GbaRom } from './bytes.js';
import { UNITS } from './gba.js';
import { lz77File, type NdsRom } from './nds.js';
import { arcSeqId } from './sound.js';

/**
 * The units of Dual Strike's battle screen: each unit type's 0x50-byte `BattleSideData` record
 * in the battle overlay (sprite tables by weapon and army style, palettes by army, where its
 * five figures stand, its effects and sound effects), and the `/battle` sprite files they name
 * (sturmds `battle_load_side_graphics.c`, `battle_draw_sprite_cells.c`, `battle_sprite_task_update.c`).
 */

/** Bytes of a `BattleSideData` record. */
export const RECORD_SIZE = 0x50;
/** Frames and scripts a sprite table holds at most. */
const MAX_FRAMES = 256;
const MAX_SCRIPTS = 32;
const MAX_SCRIPT_LENGTH = 256;
/** A frame of more cells than this is not a cell list. */
const MAX_CELLS = 128;
/** Army styles (`ARMY_ORDER`): a sprite and a palette file each. */
const STYLES = [0, 1, 2, 3, 4];

const AIR: UnitTypeId[] = ['fighter', 'bomber', 'bCopter', 'tCopter', 'stealth', 'blackBomb'];
const SEA: UnitTypeId[] = ['battleship', 'cruiser', 'lander', 'sub', 'carrier', 'blackBoat'];

/** True for the units the battle screen draws in the air (higher, over a sky). */
export const battleAir = (type: UnitTypeId) => AIR.includes(type);
export const battleSea = (type: UnitTypeId) => SEA.includes(type);

/** `Battle_PlayDefaultFighterSe`: SE_BTL_BULLET_EXPLOSION, _SKY or _SEA of SEQARC_SE_STATIC (archive 2). */
const defaultBlast = (type: UnitTypeId) => arcSeqId(2, battleAir(type) ? 13 : battleSea(type) ? 14 : 12);

/** `/battle` files are named by three hexadecimal digits. */
export const isBattleFileName = (s: string) => /^[0-9a-f]{3}$/.test(s);

/** A sound effect word (archive in the high half, sequence in the low), or none (0, 0xFFFF). */
const soundOf = (v: number) => (v === 0xffff || v === 0 ? undefined : arcSeqId(v >>> 16, v & 0xffff));

/** One cell of a frame: three halfwords laid out like an OAM entry's attributes. */
function readCell(rom: GbaRom, o: number): BattleCell {
  const w0 = rom.u16(o);
  const w1 = rom.u16(o + 2);
  const w2 = rom.u16(o + 4);
  return {
    x: w0 & 0x100 ? (w0 & 0xff) - 0x100 : w0 & 0xff,
    y: w1 & 0x80 ? (w1 & 0x7f) - 0x80 : w1 & 0x7f,
    w: 8 << ((w0 >> 12) & 3),
    h: 8 << ((w1 >> 12) & 3),
    flipX: !!(w0 & 0x400),
    flipY: !!(w0 & 0x800),
    z: (w2 >> 10) & 3,
    tex: w2 & 0x3ff,
    pal: w2 >> 12,
  };
}

/** The `/battle` files the units use, each read once and numbered in the order the kit stores them. */
class BattleFiles {
  readonly textures: Uint8Array[] = [];
  readonly palettes: Uint16Array[] = [];
  readonly sprites: BattleSprite[] = [];
  private readonly textureIds = new Map<string, number>();
  private readonly paletteIds = new Map<string, number>();
  private readonly spriteIds = new Map<string, number>();

  constructor(
    private readonly nds: NdsRom,
    readonly rom: GbaRom,
  ) {}

  /** A texture file (LZ77), or null when the name is not a file's. */
  texture(name: string): number | null {
    if (!isBattleFileName(name)) return null;
    let id = this.textureIds.get(name);
    if (id === undefined) {
      const raw = this.nds.file(`battle/${name}`);
      const data = raw && lz77File(raw);
      if (!data) return null;
      id = this.textures.push(data) - 1;
      this.textureIds.set(name, id);
    }
    return id;
  }

  /** A palette file: its 32 colours (black when it is missing). */
  palette(name: string): number {
    let id = this.paletteIds.get(name);
    if (id === undefined) {
      const raw = this.nds.file(`battle/${name}`);
      id = this.palettes.push(raw ? u16s(raw, 0, 32) : new Uint16Array(32)) - 1;
      this.paletteIds.set(name, id);
    }
    return id;
  }

  /**
   * The sprite of texture file `name` whose table is at `tableOff`: word 0 points at the frames,
   * the next ones at the animation scripts. `ramBlank`: frames in main RAM are blank (muzzle flashes).
   */
  sprite(name: string, tableOff: number, ramBlank = false): number | null {
    const key = `${name}:${tableOff}`;
    const known = this.spriteIds.get(key);
    if (known !== undefined) return known;
    const tex = this.texture(name);
    const framesAt = this.rom.ptrAt(tableOff);
    if (tex === null || framesAt === null) return null;
    const blocks = (this.textures[tex]?.length ?? 0) >> 5;
    const frames = this.readFrames(framesAt, blocks, ramBlank);
    const scripts = this.readScripts(tableOff, frames.length);
    const id = this.sprites.push({ texture: tex, frames, scripts }) - 1;
    this.spriteIds.set(key, id);
    return id;
  }

  /** Frames: cell lists while they read as such (their textures inside the file's `blocks`). */
  private readFrames(framesAt: number, blocks: number, ramBlank: boolean): BattleCell[][] {
    const rom = this.rom;
    const frames: BattleCell[][] = [];
    for (let f = 0; f < MAX_FRAMES; f++) {
      const ram = rom.u32(framesAt + f * 4);
      // A null entry is a blank frame, the first one too (the Carrier's missile waits on two).
      if (ram === 0) {
        frames.push([]);
        continue;
      }
      const at = rom.ptrAt(framesAt + f * 4);
      // Frames in the overlay's .bss are empty cell lists (ov002_empty_cell_lists.h): pauses.
      // Muzzle flashes start with a frame in main RAM (blank: a pause before the flash).
      const bss = ram >= rom.base + rom.bytes.length && ram < rom.base + rom.bytes.length + 0x100;
      if (at === null && (bss || (ramBlank && f && ram >= 0x02000000 && ram < 0x02400000))) {
        frames.push([]);
        continue;
      }
      const n = at === null ? -1 : rom.u16(at);
      if (at === null || n > MAX_CELLS) break;
      const cells: BattleCell[] = [];
      for (let c = 0; c < n; c++) cells.push(readCell(rom, at + 2 + c * 6));
      if (cells.some((c) => c.tex + ((c.w * c.h) >> 6) > blocks)) break;
      frames.push(cells);
    }
    return frames;
  }

  /** Scripts: while they end and only show frames of the table. */
  private readScripts(tableOff: number, frameCount: number): number[][] {
    const scripts: number[][] = [];
    for (let i = 1; i < MAX_SCRIPTS; i++) {
      const at = this.rom.ptrAt(tableOff + i * 4);
      const sc = at === null ? null : this.readScript(at);
      if (!sc || sc.some((e) => e < 0xfc00 && e >> 8 >= frameCount)) break;
      scripts.push(sc);
    }
    return scripts;
  }

  /** A script's entries up to its end (0xFF00), hold (0xFE00) or loop (0xFD00); null when none comes. */
  private readScript(off: number): number[] | null {
    const out: number[] = [];
    for (let i = 0; i < MAX_SCRIPT_LENGTH; i++) {
      const e = this.rom.u16(off + i * 2);
      out.push(e);
      const op = e & 0xff00;
      if (op === 0xff00 || op === 0xfe00 || op === 0xfd00) return out;
    }
    return null;
  }
}

/** A `[x, y]` pair of s16, divided by `k` (fixed point). */
const pair = (rom: GbaRom, o: number, k = 1): [number, number] => [rom.s16(o) / k, rom.s16(o + 2) / k];

/** `BattleSideWeapon`: file names and tables by army style, then the script numbers. */
function readLayer(files: BattleFiles, off: number | null): BattleLayer | null {
  if (off === null) return null;
  const rom = files.rom;
  const list = STYLES.map((st) => {
    const t = rom.ptrAt(off + 20 + st * 4);
    return t === null ? null : files.sprite(rom.cString(off + st * 4, 4), t);
  });
  if (list.every((s) => s === null)) return null;
  const b = (i: number) => rom.u8(off + 0x28 + i);
  return { sprites: list, idle: b(0) & 15, move: b(0) >> 4, stop: b(1) & 15, fire: [b(1) >> 4, b(2) & 15, b(2) >> 4], destroyed: b(3) };
}

/** A `BattleGfxFile`: file name and sprite table. */
function readGfx(files: BattleFiles, off: number | null): number | null {
  const t = off === null ? null : files.rom.ptrAt(off + 4);
  return off === null || t === null ? null : files.sprite(files.rom.cString(off, 4), t);
}

/** A projectile's `BattleEffectParams`: file name, sprite table at +20, then its motion. */
function readShot(files: BattleFiles, off: number | null): BattleShot | null {
  const rom = files.rom;
  const t = off === null ? null : rom.ptrAt(off + 20);
  const id = off === null || t === null ? null : files.sprite(rom.cString(off, 4), t);
  if (off === null || id === null) return null;
  return {
    sprite: id,
    offset: pair(rom, off + 0x18),
    delay: rom.u16(off + 0x1c),
    velocity: pair(rom, off + 0x1e, 256),
    acceleration: pair(rom, off + 0x22, 256),
    from: pair(rom, off + 0x26),
    direction: pair(rom, off + 0x2a, 256),
    turn: pair(rom, off + 0x2e, 256),
  };
}

/**
 * A muzzle flash (`BattleGfxFile` with its script by matchup); a cell layout gives its offsets
 * (`BattleCellLayout` +0x1e, +0x3e), a large figure's layout one per shot (`BattleFighterLayout`
 * +0x0e). Some (infantry) have frames made at run time: none then.
 */
function readFlash(files: BattleFiles, off: number | null, lay: number, w: number, single: boolean): BattleFlash | null {
  const rom = files.rom;
  const t = off === null ? null : rom.ptrAt(off + 4);
  const id = off === null || t === null ? null : files.sprite(rom.cString(off, 4), t, true);
  if (off === null || id === null || !files.sprites[id]?.frames.some((f) => f.length)) return null;
  const m = rom.u8(off + 8);
  const scripts: [number, number, number] = [m & 15, m >> 4, rom.u8(off + 9)];
  if (single) return { sprite: id, scripts, offsets: STYLES.map((k) => pair(rom, lay + 0x0e + k * 4)), perShot: true };
  const base = pair(rom, lay + 0x1e + w * 4);
  const offsets = STYLES.map((st): [number, number] => {
    const o = pair(rom, lay + 0x3e + (w * 5 + st) * 4);
    return [base[0] + o[0], base[1] + o[1]];
  });
  return { sprite: id, scripts, offsets };
}

/** The layers of each weapon (primary, secondary); a weapon the unit lacks repeats the primary. */
function readWeapons(files: BattleFiles, rec: number): BattleLayer[][] {
  const rom = files.rom;
  const weapons: BattleLayer[][] = [];
  for (let w = 0; w < 2; w++) {
    const layers = [readLayer(files, rom.ptrAt(rec + w * 4)), readLayer(files, rom.ptrAt(rec + 8 + w * 4)), w === 0 ? readLayer(files, rom.ptrAt(rec + 0x10)) : null];
    const primary = weapons[0] ?? [];
    if (w === 1 && !layers[0]) {
      weapons.push(primary);
      continue;
    }
    // The third layer (unk_10) has no weapon of its own.
    if (w === 1) layers[2] = primary[2] ?? null;
    weapons.push(layers.filter((l): l is BattleLayer => !!l));
  }
  return weapons;
}

/** Unit `type`'s record at `rec`, or null when it has no layout, palettes or primary layers. */
function readUnit(files: BattleFiles, rec: number, type: UnitTypeId): BattleUnit | null {
  const rom = files.rom;
  const single = rom.u8(rec + 0x48) !== 0;
  const pals = rom.ptrAt(rec + 0x14);
  const lay = rom.ptrAt(rec + 0x18);
  if (pals === null || lay === null) return null;
  const weapons = readWeapons(files, rec);
  if (!weapons[0]?.length) return null;
  const cells: [number, number, number][] = (single ? [0] : STYLES).map((i) => [rom.s16(lay + i * 6), rom.s16(lay + i * 6 + 2), rom.s16(lay + i * 6 + 4)]);
  const snd = rom.ptrAt(rec + 0x4c);
  const sw = (i: number) => (snd === null ? undefined : soundOf(rom.u32(snd + i * 4)));
  const gfx = (o: number) => readGfx(files, rom.ptrAt(rec + o));
  return {
    single,
    palettes: STYLES.map((a) => files.palette(rom.cString(rom.ptrAt(pals + a * 4) ?? 0, 4))),
    cells,
    scale: single ? rom.u16(lay + 12) / 256 : 1,
    weapons,
    gun: [rom.u8(rec + 0x49), rom.u8(rec + 0x4a)],
    sounds: { move: sw(0), fire: [sw(1), sw(2)], hit: sw(3), hitLight: sw(4), destroyed: sw(5) ?? defaultBlast(type) },
    fx: { hit: [gfx(0x2c), gfx(0x30)], shell: [gfx(0x34), gfx(0x38)], blast: gfx(0x3c), dust: gfx(0x40) },
    shots: [readShot(files, rom.ptrAt(rec + 0x24)), readShot(files, rom.ptrAt(rec + 0x28))],
    flashes: [0, 1].map((w) => readFlash(files, rom.ptrAt(rec + 0x1c + w * 4), lay, w, single)),
  };
}

/** Every unit of the `BattleSideData` table at `table` (record t: `UNITS[t]`), and the files they use. */
export function readBattleUnits(nds: NdsRom, rom: GbaRom, table: number): Pick<BattleKit, 'textures' | 'sprites' | 'palettes' | 'units'> {
  const files = new BattleFiles(nds, rom);
  const units: Partial<Record<UnitTypeId, BattleUnit>> = {};
  for (let t = 1; t < UNITS.length; t++) {
    const type = UNITS[t];
    if (!type) continue;
    const unit = readUnit(files, table + t * RECORD_SIZE, type);
    if (unit) units[type] = unit;
  }
  return { textures: files.textures, sprites: files.sprites, palettes: files.palettes, units };
}
