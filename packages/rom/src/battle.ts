import type { UnitTypeId } from '@awm/engine';
import { u16s, type GbaRom } from './bytes.js';
import { UNITS } from './gba.js';
import { lz77File, type NdsRom } from './nds.js';
import { readDsCapture, type CaptureKit } from './dscapture.js';
import { readDsExplosions, type ExplosionKit } from './dsexplode.js';
import { readDsDay, type DayKit } from './dsday.js';
import { readDsLabels, type LabelKit } from './dslabels.js';
import { readDsPowers, type PowerKit } from './dspower.js';
import { readDsShots, type ShotKit } from './dsshots.js';
import { readDsWeather, type WeatherKit } from './dsweather.js';
import { arcSeqId } from './sound.js';

/**
 * The battle screen of Dual Strike (overlay with the `/battle` directory; sturmds
 * `battle_load_side_graphics.c`, `battle_draw_sprite_cells.c`, `battle_sprite_task_update.c`).
 * Each unit type has a 0x50-byte record (`BattleSideData`): sprite tables by weapon and army
 * style, palettes by army, where its five figures stand, and its sound effects. Kept on the
 * player's device only, like the other kits.
 */
export interface BattleKit {
  version: number;
  /** 4-bit linear textures (32-byte blocks), one per `/battle` file used. */
  textures: Uint8Array[];
  /** Sprite tables: a texture, cell lists (frames) and animation scripts. */
  sprites: BattleSprite[];
  /** Palette files: 32 BGR555 colours (two palettes) per army, `ARMY_ORDER`. */
  palettes: Uint16Array[];
  units: Partial<Record<UnitTypeId, BattleUnit>>;
  /** Palettes of the effect sprites (`/battle` file loaded at texture palette 8), 16 colours each. */
  fxPalette: Uint16Array;
  /**
   * Backgrounds by terrain (`BATTLE_GROUNDS`, HQs as `hq:army index`), the default tileset's:
   * a 128x64 backdrop (colour 0 lets the sky through) and a 128x128 floor, 4-bit linear, with
   * their 16-colour palettes (`Battle_LoadSideBackgrounds`, `Battle_LoadSideBackgroundPalettes`).
   */
  grounds: Record<string, BattleGround>;
  /** Grounds and skies of the map tilesets 1-3 (snow, desert, wasteland; DS map header +0x1A), by tileset - 1. */
  tilesets?: { grounds: Record<string, BattleGround>; skies: Partial<Record<BattleSky, BattleSkyLayer>> }[];
  /** The 2D layer behind each side (`Battle_LoadSideTerrainLayers`), by `BATTLE_SKIES`; absent from kits read before. */
  skies?: Partial<Record<BattleSky, BattleSkyLayer>>;
  /** CO faces by Dual Strike CO id (`DS_COS`, 1-27); absent from kits read before. */
  faces?: (BattleFace | null)[];
  /** Speech bubbles and lines (`Battle_ShowQuote`); absent from kits read before. */
  quotes?: BattleQuotes;
  /** Dialogue pictures (48x48) by event picture number (1-27 COs, 28-32 soldiers); absent from kits read before. */
  portraits?: (BattleFace | null)[];
  /**
   * The Piperunner's rail on the floor (`Battle_DrawSideGround`): a 64x64 4-bit linear texture
   * (colour 0 clear) and its 16 colours, repeated along the depth beside the unit.
   */
  pipe?: { texture: Uint8Array; palette: Uint16Array };
  /** The game's side panels over the fight; absent from kits read before. */
  hud?: BattleHud;
  /** What a CO's power shows (cut-in, letters, map effects); absent from kits read before. */
  powers?: PowerKit;
  /** What a capture shows over the map; absent from kits read before. */
  capture?: CaptureKit;
  /** The effects played on map tiles (explosions); absent from kits read before. */
  explosions?: ExplosionKit;
  /** The silo's missile, the structures' shots, the Black Bomb's blast; absent from kits read before. */
  shots?: ShotKit;
  /** Rain, snow, sand and the clear sky's birds over the map; absent from kits read before. */
  weather?: WeatherKit;
  /** The "DAY N" banner of each turn; absent from kits read before. */
  day?: DayKit;
  /** The labels popped up at a unit (trap, supply, repair); absent from kits read before. */
  labels?: LabelKit;
}

/**
 * The side panels of the fight (`Battle_BuildSideTilemaps`, file `battle/res_battle`): 4-bit
 * 8x8 tiles (the layer's first 304, the CO faces follow), the tile blocks copied from the file
 * at 0x828 (`blocks[0]`: HP globe frame by side, 50 bytes each; 0x64: HP figure 0-10 by 50
 * bytes; 0x32C: place of the face by side, 62 bytes) and the 16 colours of each army
 * (`ARMY_ORDER`, palette 8 for the left side, 9 for the right). A block is two bytes (width - 1,
 * height - 1) then tile map entries from the bottom row up (`Bg_PutTileBlock`).
 */
export interface BattleHud {
  tiles: Uint8Array;
  blocks: Uint8Array;
  palettes: Uint16Array[];
}

/**
 * A CO's battle face (`Co_LoadMoodPicture`, `gCoGraphics` words 10-12): 40x48 pixels, 4-bit
 * 8x8 tiles in rows of 5, by mood (normal, happy, angry), and its first palette (16 colours).
 * Drawn looking right; the right side's is mirrored.
 */
export interface BattleFace {
  moods: Uint8Array[];
  palette: Uint16Array;
}

/**
 * `battle/res_battle_lang_*`: 64x32 pictures (4-bit 8x8 tiles in rows of 8) drawn with the
 * palette at 0xbd0 of `battle/res_battle`. Bubbles: left and right on the ground (tail up,
 * towards the figures), then in the air (tail down). Lines: `BATTLE_HAPPY` and `BATTLE_ANGRY`.
 */
export interface BattleQuotes {
  palette: Uint16Array;
  bubbles: Uint8Array[];
  lines: Uint8Array[];
}

/** The lines' offsets in the language file (`Battle_PickHappyQuote`, `Battle_PickAngryQuote`). */
const QUOTE_LINES = [0xe28, 0xef4, 0xfd8, 0x10ac, 0x1168, 0x1228, 0x12ec, 0x13b8];
const QUOTE_BUBBLES = [0xa80, 0xb6c, 0xc58, 0xd40];
/** Indices in `BattleQuotes.lines` of the five happy lines and the four angry ones (the last is shared). */
export const BATTLE_HAPPY = [0, 1, 2, 3, 7];
export const BATTLE_ANGRY = [4, 5, 6, 7];

/** Skies behind the 3D scene: flying units (`air`), woods, mountains, buildings, everything else. */
export const BATTLE_SKIES = ['air', 'wood', 'mountain', 'city', 'plain'] as const;
export type BattleSky = (typeof BATTLE_SKIES)[number];

/** A sky as the screen shows it (256x192, no vertical scroll): colour indexes into 4 palettes of 16. */
export interface BattleSkyLayer {
  pixels: Uint8Array;
  palette: Uint16Array;
}

export interface BattleGround {
  back: Uint8Array;
  floor: Uint8Array;
  backPalette: Uint16Array;
  floorPalette: Uint16Array;
}

/** Terrains with a background of their own, in the order of the game's name tables; others get the plain. */
export const BATTLE_GROUNDS = ['sea', 'river', 'mountain', 'wood', 'road', 'bridge', 'shoal', 'airport', 'port', 'base', 'city'] as const;

/** One quad of a frame: position from the figure's foot point, size, texture block, palette 0/1. */
export interface BattleCell {
  x: number;
  y: number;
  w: number;
  h: number;
  flipX: boolean;
  flipY: boolean;
  z: number;
  tex: number;
  pal: number;
}

export interface BattleSprite {
  texture: number;
  frames: BattleCell[][];
  /**
   * Scripts: u16 entries, frame in the high byte and frames to show it in the low byte;
   * 0xFF00 ends, 0xFE00 holds the last frame, 0xFD00 loops, 0xFCxx is a cue (sounds, shake).
   */
  scripts: number[][];
}

/** One layer of a unit (body, turret...): a sprite per army style (null: none) and its script numbers. */
export interface BattleLayer {
  sprites: (number | null)[];
  idle: number;
  move: number;
  stop: number;
  /** Firing, by matchup: same altitude, ground at air, air at ground. */
  fire: [number, number, number];
  destroyed: number;
}

export interface BattleUnit {
  /** True: one large figure (APC, ships, bombers); false: up to five figures, one per 2 HP. */
  single: boolean;
  /** Palette file per army (`ARMY_ORDER`). */
  palettes: number[];
  /** Figure positions (x away from the middle, y up, z towards the viewer). */
  cells: [number, number, number][];
  /** Single figure: scale (1 = drawn at texture size). */
  scale: number;
  /** Layers by weapon (primary, secondary); a weapon the unit lacks repeats the primary. */
  weapons: BattleLayer[][];
  /** By weapon: 2 for rapid fire (the target flashes 12 times and makes its light hit sound). */
  gun: number[];
  /**
   * Sound effects (sequence ids, `arcSeqId`): move, fire by weapon, hit (`hitLight` when the
   * attacker's gun is 2), destroyed (the game's default by air, sea or ground when it has none).
   */
  sounds: { move?: number; fire: (number | undefined)[]; hit?: number; hitLight?: number; destroyed?: number };
  /**
   * Effect sprites (`BattleSideData.effects`, script 0 unless said): by weapon, the sparks on
   * the target (`hit`) and the shell burst (`shell`); its own explosion when destroyed (`blast`,
   * script 1 plays its sound), the dust it raises when it advances (`dust`).
   */
  fx: { hit: (number | null)[]; shell: (number | null)[]; blast: number | null; dust: number | null };
  /** Projectiles by weapon (rockets, missiles, bombs, torpedoes), null for none. */
  shots: (BattleShot | null)[];
  /** Muzzle flash of each figure as it fires, by weapon (`BattleSideData.unk_1c`), null for none; absent from kits read before (load the ROM again). */
  flashes?: (BattleFlash | null)[];
}

/**
 * A figure's muzzle flash (sturmds `battle_cell_task_make_matchup_sprites.c`, the hit list's step 3,
 * which starts the fire scripts): a sprite in the effects' palette playing once the script picked
 * by the matchup (same altitude, ground at air, air at ground), moved from the figure by the
 * layout's offset for the weapon and army style (`offsets`, by style; sprite pixels, scaled with the figure).
 */
export interface BattleFlash {
  sprite: number;
  scripts: [number, number, number];
  offsets: [number, number][];
  /** Large figure: one flash per shot (2 HP each, `BattleFighterTask_SpawnStep`), `offsets` by shot. */
  perShot?: boolean;
}

/**
 * A projectile (`BattleEffectParams`, sturmds `battle_start_cell_effect.c`, `battle_cell_sprites_move.c`):
 * script 0 leaves the firing figure (from `offset`, after `delay` frames, at `velocity` growing by
 * `acceleration` each frame); script 1 comes in on the target from `from` (relative to it) at
 * `direction`, which grows by `turn`, until it reaches the target. Pixels and pixels per frame,
 * x away from the middle of the screen, y down.
 */
export interface BattleShot {
  sprite: number;
  offset: [number, number];
  delay: number;
  velocity: [number, number];
  acceleration: [number, number];
  from: [number, number];
  direction: [number, number];
  turn: [number, number];
}

export const BATTLE_VERSION = 11;

const AIR: UnitTypeId[] = ['fighter', 'bomber', 'bCopter', 'tCopter', 'stealth', 'blackBomb'];
const SEA: UnitTypeId[] = ['battleship', 'cruiser', 'lander', 'sub', 'carrier', 'blackBoat'];

/** True for the units the battle screen draws in the air (higher, over a sky). */
export const battleAir = (type: UnitTypeId) => AIR.includes(type);
export const battleSea = (type: UnitTypeId) => SEA.includes(type);

/** `Battle_PlayDefaultFighterSe`: SE_BTL_BULLET_EXPLOSION, _SKY or _SEA of SEQARC_SE_STATIC (archive 2). */
const defaultBlast = (type: UnitTypeId) => arcSeqId(2, battleAir(type) ? 13 : battleSea(type) ? 14 : 12);

const REC = 0x50;
const isName = (s: string) => /^[0-9a-f]{3}$/.test(s);
/** Bits of a cell that a real one never sets: sizes past 64, unused palette rows. */
const w0Bad = (c: BattleCell) => c.w > 64 || c.h > 64;

/** Finds the BattleSideData table: 33 records, record 0 empty, records 1-26 naming five palette files. */
function findTable(ov: GbaRom): number {
  const names = (p: number) => {
    if (!ov.isPtr(p)) return false;
    for (let i = 0; i < 5; i++) {
      const q = ov.u32(ov.off(p) + i * 4);
      if (!ov.isPtr(q) || !isName(ov.cString(ov.off(q), 4))) return false;
    }
    return true;
  };
  for (let at = 0; at + REC * 27 <= ov.size; at += 4) {
    if (ov.u32(at + 0x14) !== 0 || ov.u32(at) !== 0) continue;
    let ok = true;
    for (let t = 1; t <= 26 && ok; t++) ok = names(ov.u32(at + t * REC + 0x14));
    if (ok) return at;
  }
  return -1;
}

/** `lane`: the language's index in the game's texts (0 = English). */
export function readDsBattle(nds: NdsRom, lane = 0): BattleKit | null {
  let ov: GbaRom | null = null;
  let table = -1;
  for (let id = 0; id < 32 && table < 0; id++) {
    const o = nds.overlay(id);
    if (!o || o.find([0x2f, 0x62, 0x61, 0x74, 0x74, 0x6c, 0x65, 0]) < 0) continue;
    table = findTable(o);
    if (table >= 0) ov = o;
  }
  if (!ov) return null;
  const rom = ov;
  const ptr = (off: number) => rom.ptrAt(off);
  const textures: Uint8Array[] = [];
  const textureIds = new Map<string, number>();
  const texture = (name: string): number | null => {
    if (!isName(name)) return null;
    let id = textureIds.get(name);
    if (id === undefined) {
      const raw = nds.file(`battle/${name}`);
      const data = raw && lz77File(raw);
      if (!data) return null;
      id = textures.push(data) - 1;
      textureIds.set(name, id);
    }
    return id;
  };
  const palettes: Uint16Array[] = [];
  const paletteIds = new Map<string, number>();
  const palette = (name: string): number => {
    let id = paletteIds.get(name);
    if (id === undefined) {
      const raw = nds.file(`battle/${name}`);
      id = palettes.push(raw ? u16s(raw, 0, 32) : new Uint16Array(32)) - 1;
      paletteIds.set(name, id);
    }
    return id;
  };
  const sprites: BattleSprite[] = [];
  const spriteIds = new Map<string, number>();
  const readScript = (off: number): number[] | null => {
    const out: number[] = [];
    for (let i = 0; i < 256; i++) {
      const e = rom.u16(off + i * 2);
      out.push(e);
      const op = e & 0xff00;
      if (op === 0xff00 || op === 0xfe00 || op === 0xfd00) return out;
    }
    return null;
  };
  const sprite = (name: string, tableOff: number, ramBlank = false): number | null => {
    const key = `${name}:${tableOff}`;
    const known = spriteIds.get(key);
    if (known !== undefined) return known;
    const tex = texture(name);
    const framesAt = ptr(tableOff);
    if (tex === null || framesAt === null) return null;
    // Frames: cell lists while they read as such (their textures inside the file).
    const blocks = textures[tex]!.length >> 5;
    const frames: BattleCell[][] = [];
    for (let f = 0; f < 256; f++) {
      // A null entry is a blank frame, the first one too (the Carrier's missile waits on two).
      if (rom.u32(framesAt + f * 4) === 0) {
        frames.push([]);
        continue;
      }
      const at = ptr(framesAt + f * 4);
      // Frames in the overlay's .bss are empty cell lists (ov002_empty_cell_lists.h): pauses.
      // Muzzle flashes start with a frame in main RAM (blank: a pause before the flash).
      const ram = rom.u32(framesAt + f * 4);
      const bss = ram >= rom.base + rom.bytes.length && ram < rom.base + rom.bytes.length + 0x100;
      if (at === null && (bss || (ramBlank && f && ram >= 0x02000000 && ram < 0x02400000))) {
        frames.push([]);
        continue;
      }
      const n = at === null ? -1 : rom.u16(at);
      if (at === null || n > 128) break;
      const cells: BattleCell[] = [];
      for (let c = 0; c < n; c++) {
        const o = at + 2 + c * 6;
        const w0 = rom.u16(o);
        const w1 = rom.u16(o + 2);
        const w2 = rom.u16(o + 4);
        cells.push({
          x: w0 & 0x100 ? (w0 & 0xff) - 0x100 : w0 & 0xff,
          y: w1 & 0x80 ? (w1 & 0x7f) - 0x80 : w1 & 0x7f,
          w: 8 << ((w0 >> 12) & 3),
          h: 8 << ((w1 >> 12) & 3),
          flipX: !!(w0 & 0x400),
          flipY: !!(w0 & 0x800),
          z: (w2 >> 10) & 3,
          tex: w2 & 0x3ff,
          pal: w2 >> 12,
        });
      }
      if (cells.some((c) => w0Bad(c) || c.tex + ((c.w * c.h) >> 6) > blocks)) break;
      frames.push(cells);
    }
    // Scripts: while they end and only show frames of the table.
    const scripts: number[][] = [];
    for (let i = 1; i < 32; i++) {
      const at = ptr(tableOff + i * 4);
      const sc = at === null ? null : readScript(at);
      if (!sc || sc.some((e) => e < 0xfc00 && e >> 8 >= frames.length)) break;
      scripts.push(sc);
    }
    const id = sprites.push({ texture: tex, frames, scripts }) - 1;
    spriteIds.set(key, id);
    return id;
  };
  /** BattleSideWeapon: file names and tables by army style, then the script numbers. */
  const layer = (off: number | null): BattleLayer | null => {
    if (off === null) return null;
    const list = [0, 1, 2, 3, 4].map((st) => {
      const t = ptr(off + 20 + st * 4);
      return t === null ? null : sprite(rom.cString(off + st * 4, 4), t);
    });
    if (list.every((s) => s === null)) return null;
    const b = (i: number) => rom.u8(off + 0x28 + i);
    return {
      sprites: list,
      idle: b(0) & 15,
      move: b(0) >> 4,
      stop: b(1) & 15,
      fire: [b(1) >> 4, b(2) & 15, b(2) >> 4],
      destroyed: b(3),
    };
  };
  /** A BattleGfxFile: file name and sprite table. */
  const gfx = (off: number | null): number | null => {
    if (off === null) return null;
    const t = ptr(off + 4);
    return t === null ? null : sprite(rom.cString(off, 4), t);
  };
  const s16 = (o: number) => (rom.u16(o) << 16) >> 16;
  const pair = (o: number, k = 1): [number, number] => [s16(o) / k, s16(o + 2) / k];
  const shot = (off: number | null): BattleShot | null => {
    const t = off === null ? null : ptr(off + 20);
    const id = t === null ? null : sprite(rom.cString(off!, 4), t);
    if (id === null) return null;
    const o = off!;
    return {
      sprite: id,
      offset: pair(o + 0x18),
      delay: rom.u16(o + 0x1c),
      velocity: pair(o + 0x1e, 256),
      acceleration: pair(o + 0x22, 256),
      from: pair(o + 0x26),
      direction: pair(o + 0x2a, 256),
      turn: pair(o + 0x2e, 256),
    };
  };
  /**
   * A muzzle flash (BattleGfxFile with its script by matchup); a cell layout gives its offsets
   * (BattleCellLayout +0x1e, +0x3e), a large figure's layout one per shot (BattleFighterLayout
   * +0x0e). Some (infantry) have frames made at run time: none then.
   */
  const flash = (off: number | null, lay: number, w: number, single: boolean): BattleFlash | null => {
    const t = off === null ? null : ptr(off + 4);
    const id = t === null ? null : sprite(rom.cString(off!, 4), t, true);
    if (id === null || !sprites[id]!.frames.some((f) => f.length)) return null;
    const m = rom.u8(off! + 8);
    const scripts: [number, number, number] = [m & 15, m >> 4, rom.u8(off! + 9)];
    if (single) return { sprite: id, scripts, offsets: [0, 1, 2, 3, 4].map((k) => pair(lay + 0x0e + k * 4)), perShot: true };
    const base = pair(lay + 0x1e + w * 4);
    const offsets = [0, 1, 2, 3, 4].map((st): [number, number] => {
      const o = pair(lay + 0x3e + (w * 5 + st) * 4);
      return [base[0] + o[0], base[1] + o[1]];
    });
    return { sprite: id, scripts, offsets };
  };
  const sound = (v: number) => (v === 0xffff || v === 0 ? undefined : arcSeqId(v >>> 16, v & 0xffff));
  const units: Partial<Record<UnitTypeId, BattleUnit>> = {};
  for (let t = 1; t < UNITS.length; t++) {
    const type = UNITS[t];
    const rec = table + t * REC;
    if (!type) continue;
    const single = rom.u8(rec + 0x48) !== 0;
    const pals = ptr(rec + 0x14);
    const lay = ptr(rec + 0x18);
    if (pals === null || lay === null) continue;
    const weapons: BattleLayer[][] = [];
    for (let w = 0; w < 2; w++) {
      const layers = [layer(ptr(rec + w * 4)), layer(ptr(rec + 8 + w * 4)), w === 0 ? layer(ptr(rec + 0x10)) : null];
      if (w === 1 && !layers[0]) {
        weapons.push(weapons[0]!);
        continue;
      }
      // The third layer (unk_10) has no weapon of its own.
      if (w === 1) layers[2] = weapons[0]![2] ?? null;
      weapons.push(layers.filter((l): l is BattleLayer => !!l));
    }
    if (!weapons[0]!.length) continue;
    const cells: [number, number, number][] = single
      ? [[s16(lay), s16(lay + 2), s16(lay + 4)]]
      : [0, 1, 2, 3, 4].map((i) => [s16(lay + i * 6), s16(lay + i * 6 + 2), s16(lay + i * 6 + 4)]);
    const snd = ptr(rec + 0x4c);
    const sw = (i: number) => (snd === null ? undefined : sound(rom.u32(snd + i * 4)));
    units[type] = {
      single,
      palettes: [0, 1, 2, 3, 4].map((a) => palette(rom.cString(ptr(pals + a * 4) ?? 0, 4))),
      cells,
      scale: single ? rom.u16(lay + 12) / 256 : 1,
      weapons,
      gun: [rom.u8(rec + 0x49), rom.u8(rec + 0x4a)],
      sounds: { move: sw(0), fire: [sw(1), sw(2)], hit: sw(3), hitLight: sw(4), destroyed: sw(5) ?? defaultBlast(type) },
      fx: {
        hit: [gfx(ptr(rec + 0x2c)), gfx(ptr(rec + 0x30))],
        shell: [gfx(ptr(rec + 0x34)), gfx(ptr(rec + 0x38))],
        blast: gfx(ptr(rec + 0x3c)),
        dust: gfx(ptr(rec + 0x40)),
      },
      shots: [shot(ptr(rec + 0x24)), shot(ptr(rec + 0x28))],
      flashes: [0, 1].map((w) => flash(ptr(rec + 0x1c + w * 4), lay, w, single)),
    };
  }
  // The effects' palettes: the file Battle_LoadSideGraphics reads to 0x06890100 (texture palette 8),
  // named in the overlay after the common texture "0c8" and the Piperunner's "1e6".
  const names = rom.find([0x30, 0x63, 0x38, 0, 0x31, 0x65, 0x36, 0]);
  const fxRaw = nds.file(`battle/${names >= 0 ? rom.cString(names + 8, 4) : '119'}`);
  const fxPalette = fxRaw ? u16s(fxRaw, 0, fxRaw.length >> 1) : new Uint16Array(0);
  // The rail: texture "1e6" and the palette named after the effects' one (Battle_LoadSideGraphics).
  const pipeRaw = names >= 0 ? nds.file(`battle/${rom.cString(names + 4, 4)}`) : null;
  const pipeTex = pipeRaw && lz77File(pipeRaw);
  const pipePal = names >= 0 ? nds.file(`battle/${rom.cString(names + 12, 4)}`) : null;
  const pipe =
    pipeTex && pipeTex.length >= 0x800 && pipePal && pipePal.length >= 32
      ? { texture: pipeTex.slice(0, 0x800), palette: u16s(pipePal, 0, 16) }
      : undefined;
  const coRow = coGraphicsRow(nds);
  return {
    version: BATTLE_VERSION,
    pipe,
    textures,
    sprites,
    palettes,
    units,
    fxPalette,
    grounds: names >= 0 ? readGrounds(nds, rom, names) : {},
    tilesets: names >= 0 ? [1, 2, 3].map((t) => ({ grounds: readGrounds(nds, rom, names, t), skies: readSkies(nds, rom, t) })) : undefined,
    skies: readSkies(nds, rom),
    // Battle faces: `gCoGraphics` words 10-12, 40x48 pixels.
    faces: coPictures(nds, coRow, 27, 10, 0x3c0),
    quotes: readQuotes(nds),
    portraits: readPortraits(nds, coRow),
    hud: readHud(nds),
    powers: readDsPowers(nds, coRow, lane),
    capture: readDsCapture(nds),
    explosions: readDsExplosions(nds),
    shots: readDsShots(nds),
    weather: readDsWeather(nds),
    day: readDsDay(nds),
    labels: readDsLabels(nds),
  };
}

/**
 * `gCoGraphics` (main module, 33 rows of 21 words by CO id): words 10-12 name the battle faces
 * (`/syogun` files) of picture variant 0, word 20 points at the CO's 8 palettes. Found by
 * Nell's row: word 10 names "149", word 0 "000".
 */
export function coGraphicsRow(nds: NdsRom): number {
  const a = nds.arm9();
  const name = (p: number) => (a.isPtr(p) ? a.cString(a.off(p), 4) : '');
  let row = -1;
  for (let s = a.find([0x31, 0x34, 0x39, 0]); s >= 0 && row < 0; s = a.find([0x31, 0x34, 0x39, 0], s + 1)) {
    const addr = a.base + s;
    for (let at = a.find([addr & 255, (addr >> 8) & 255, (addr >> 16) & 255, addr >>> 24]); at >= 0; at = a.find([addr & 255, (addr >> 8) & 255, (addr >> 16) & 255, addr >>> 24], at + 1)) {
      if (at % 4 === 0 && at >= 40 && name(a.u32(at - 40)) === '000') {
        row = at - 40;
        break;
      }
    }
  }
  return row;
}

/** Pictures by `gCoGraphics` row (`row`: Nell's) from Nell's (id 1) to `last`: `word` is the first mood's file. */
function coPictures(nds: NdsRom, row: number, last: number, word: number, size: number): (BattleFace | null)[] | undefined {
  if (row < 0) return undefined;
  const a = nds.arm9();
  const name = (p: number) => (a.isPtr(p) ? a.cString(a.off(p), 4) : '');
  const faces: (BattleFace | null)[] = [null];
  for (let co = 1; co <= last; co++) {
    const r = row + (co - 1) * 84;
    const moods: Uint8Array[] = [];
    for (let m = 0; m < 3; m++) {
      const raw = nds.file(`syogun/${name(a.u32(r + (word + m) * 4))}`);
      const t = raw && lz77File(raw);
      if (t && t.length >= size) moods.push(t.slice(0, size));
    }
    const pp = a.u32(r + 80);
    const palette = a.isPtr(pp) ? u16s(a.bytes, a.off(pp), 16) : new Uint16Array(16);
    faces.push(moods.length === 3 ? { moods, palette } : null);
  }
  return faces;
}

/**
 * Dialogue pictures (`EventScript_LoadCoPicture`, `Co_LoadLargePicture`: `gCoGraphics` words
 * 4-6 by mood): 48x48 pixels, 4-bit 8x8 tiles in rows of 6, by event picture number: COs 1-27,
 * then the soldiers of Orange Star, Blue Moon, Green Earth, Yellow Comet and Black Hole (28-32).
 */
function readPortraits(nds: NdsRom, coRow: number): (BattleFace | null)[] | undefined {
  return coPictures(nds, coRow, 32, 4, 0x480);
}

function readHud(nds: NdsRom): BattleHud | undefined {
  const res = nds.file('battle/res_battle');
  const tiles = res && res.length >= 0xbd0 ? lz77File(res) : null;
  if (!res || !tiles || tiles.length < 304 * 32) return undefined;
  const palettes = [0, 1, 2, 3, 4].map((a) => u16s(res, 0xab4 + a * 32, 16));
  return { tiles: tiles.slice(0, 304 * 32), blocks: res.slice(0x828, 0xbd0), palettes };
}

function readQuotes(nds: NdsRom): BattleQuotes | undefined {
  const res = nds.file('battle/res_battle');
  const lang = ['E', 'F', 'G', 'I', 'S', 'J'].map((l) => nds.file(`battle/res_battle_lang_${l}`)).find((f) => f);
  if (!res || !lang || res.length < 0xbf0) return undefined;
  const pic = (o: number) => {
    const d = o < lang.length ? lz77File(lang.subarray(o)) : null;
    return d && d.length >= 0x400 ? d.slice(0, 0x400) : new Uint8Array(0x400);
  };
  return { palette: u16s(res, 0xbd0, 16), bubbles: QUOTE_BUBBLES.map(pic), lines: QUOTE_LINES.map(pic) };
}

/**
 * The skies' file names follow each other in the overlay, from the air's ("1ec", "1ed"): by
 * kind, tiles and map, then palettes; woods, mountains and buildings have two tile and map
 * pairs and four palettes (by tileset), the plain and the air one pair and two. The default
 * tileset's (the last palette, the second pair) is kept.
 */
function readSkies(nds: NdsRom, rom: GbaRom, tileset = 0): Partial<Record<BattleSky, BattleSkyLayer>> {
  const at = rom.find([0x31, 0x65, 0x63, 0, 0x31, 0x65, 0x64, 0]);
  if (at < 0) return {};
  const name = (k: number) => rom.cString(at + k * 4, 4);
  // Sky and plain: tiles, map, palettes of tileset 1 and the others. Woods, mountains and buildings:
  // tiles and map of tilesets 2 and 3, their palettes, then tiles, map, palettes of tileset 1 and the others.
  const one = tileset === 1 ? 0 : 1;
  const files: Record<BattleSky, [number, number, number]> = { air: [0, 1, 2 + one], plain: [28, 29, 30 + one] } as Record<BattleSky, [number, number, number]>;
  (['wood', 'mountain', 'city'] as const).forEach((k, i) => {
    const b = 4 + i * 8;
    files[k] = tileset === 2 || tileset === 3 ? [b, b + 1, b + tileset] : [b + 4, b + 5, b + 6 + one];
  });
  const out: Partial<Record<BattleSky, BattleSkyLayer>> = {};
  for (const k of BATTLE_SKIES) {
    const [t, m, p] = files[k].map(name) as [string, string, string];
    const tr = nds.file(`battle/${t}`);
    const mr = nds.file(`battle/${m}`);
    const pr = nds.file(`battle/${p}`);
    const tiles = tr && lz77File(tr);
    const map = mr && lz77File(mr);
    if (!tiles || !map || !pr || map.length < 0x800) continue;
    const palette = u16s(pr, 0, 64);
    const pixels = new Uint8Array(256 * 192);
    for (let e = 0; e < 32 * 24; e++) {
      const v = map[e * 2]! | (map[e * 2 + 1]! << 8);
      const tile = v & 0x3ff;
      const pal = (v >> 12) & 3;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          const sx = v & 0x400 ? 7 - x : x;
          const sy = v & 0x800 ? 7 - y : y;
          const b = tiles[tile * 32 + sy * 4 + (sx >> 1)] ?? 0;
          const c = sx & 1 ? b >> 4 : b & 15;
          pixels[(Math.floor(e / 32) * 8 + y) * 256 + (e % 32) * 8 + x] = c ? (pal << 4) | c : 0;
        }
      }
    }
    out[k] = { pixels, palette };
  }
  return out;
}

/**
 * The background name tables sit before the common texture names: per terrain 4 texture names
 * (two tilesets: backdrop, floor), then the HQ's by tileset and army, then the plain's; before
 * them the palette names, 8 per terrain (four tilesets), the HQ's (4 tilesets x 5 armies x 2),
 * the plain's. The last pair of each group is the default tileset.
 */
function readGrounds(nds: NdsRom, rom: GbaRom, common: number, tileset = 0): Record<string, BattleGround> {
  const tex = common - 0x110;
  const pal = tex - 0x220;
  // Textures: one pair for tilesets 2 and 3, then the default pair; palettes: tilesets 2, 3, 1, then the default.
  const t = tileset === 2 || tileset === 3 ? 0 : 1;
  const p = [3, 2, 0, 1][tileset] ?? 3;
  const name = (o: number) => rom.cString(o, 4);
  const file = (n: string) => nds.file(`battle/${n}`);
  const palette = (n: string) => {
    const raw = file(n);
    return raw ? u16s(raw, 0, 16) : new Uint16Array(16);
  };
  const out: Record<string, BattleGround> = {};
  const add = (key: string, t: number, p: number) => {
    const back = file(name(t));
    const floor = file(name(t + 4));
    const b = back && lz77File(back);
    const f = floor && lz77File(floor);
    if (!b || !f || b.length < 0x1000 || f.length < 0x2000) return;
    out[key] = { back: b, floor: f, backPalette: palette(name(p)), floorPalette: palette(name(p + 4)) };
  };
  BATTLE_GROUNDS.forEach((k, i) => add(k, tex + i * 16 + t * 8, pal + i * 32 + p * 8));
  for (let a = 0; a < 5; a++) add(`hq:${a}`, tex + 0xb0 + t * 0x28 + a * 8, pal + 0x160 + p * 0x28 + a * 8);
  add('plain', tex + 0x100 + t * 8, pal + 0x200 + p * 8);
  return out;
}

/** Bounds of a frame from its foot point: [left, top, right, bottom]. */
export function battleFrameBounds(cells: BattleCell[]): [number, number, number, number] {
  if (!cells.length) return [0, 0, 0, 0];
  return [
    Math.min(...cells.map((c) => c.x)),
    Math.min(...cells.map((c) => c.y)),
    Math.max(...cells.map((c) => c.x + c.w)),
    Math.max(...cells.map((c) => c.y + c.h)),
  ];
}

/**
 * Paints a frame into RGBA pixels (`out`, `width` wide) with its foot point at (ox, oy).
 * `palette` holds the side's two palettes (32 colours); colour 0 is transparent. The
 * first cell is drawn on top, as the hardware draws earlier polygons over later ones.
 */
export function paintBattleFrame(
  kit: BattleKit,
  spriteId: number,
  frame: number,
  palette: Uint16Array,
  out: Uint8ClampedArray | Uint8Array,
  width: number,
  ox: number,
  oy: number,
): void {
  const sprite = kit.sprites[spriteId];
  const cells = sprite?.frames[frame];
  const tex = sprite && kit.textures[sprite.texture];
  if (!cells || !tex) return;
  const height = out.length / 4 / width;
  for (let i = cells.length - 1; i >= 0; i--) {
    const c = cells[i]!;
    for (let yy = 0; yy < c.h; yy++) {
      const Y = oy + c.y + yy;
      if (Y < 0 || Y >= height) continue;
      const sy = c.flipY ? c.h - 1 - yy : yy;
      for (let xx = 0; xx < c.w; xx++) {
        const X = ox + c.x + xx;
        if (X < 0 || X >= width) continue;
        const sx = c.flipX ? c.w - 1 - xx : xx;
        const b = tex[c.tex * 32 + ((sy * c.w + sx) >> 1)] ?? 0;
        const v = sx & 1 ? b >> 4 : b & 15;
        if (!v) continue;
        const col = palette[(c.pal << 4) | v] ?? 0;
        const k = (Y * width + X) * 4;
        out[k] = (col & 31) * 8.226;
        out[k + 1] = ((col >> 5) & 31) * 8.226;
        out[k + 2] = ((col >> 10) & 31) * 8.226;
        out[k + 3] = 255;
      }
    }
  }
}
