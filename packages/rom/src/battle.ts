import type { UnitTypeId } from '@awm/engine';
import { u16s, type GbaRom } from './bytes.js';
import type { NdsRom } from './nds.js';
import { findCommonNames, readBattleBackgrounds, type BattleGround, type BattleSky, type BattleSkyLayer } from './battlebackgrounds.js';
import { isBattleFileName, readBattleUnits, RECORD_SIZE } from './battleunits.js';
import { readDsCapture, type CaptureKit } from './dscapture.js';
import { coGraphicsRow, readBattleFaces, readDialoguePortraits } from './dscographics.js';
import { readDsExplosions, type ExplosionKit } from './dsexplode.js';
import { readDsDay, type DayKit } from './dsday.js';
import { readDsLabels, type LabelKit } from './dslabels.js';
import { readDsPowers, type PowerKit } from './dspower.js';
import { readHud, readQuotes } from './dshud.js';
import { dsSuffix } from './dsmodules.js';
import { readDsShots, type ShotKit } from './dsshots.js';
import { readDsWeather, type WeatherKit } from './dsweather.js';

export { BATTLE_GROUNDS, BATTLE_SKIES, type BattleGround, type BattleSky, type BattleSkyLayer } from './battlebackgrounds.js';
export { battleAir, battleSea } from './battleunits.js';

/**
 * The battle screen of Dual Strike (overlay with the `/battle` directory; sturmds
 * `battle_load_side_graphics.c`, `battle_draw_sprite_cells.c`, `battle_sprite_task_update.c`)
 * and the map effects shown around it: the units (`battleunits.ts`), the backgrounds
 * (`battlebackgrounds.ts`), the CO pictures (`dscographics.ts`), the panels and quotes
 * (`dshud.ts`) and the `ds*.ts` effect readers. Kept on the player's device only, like the other kits.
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
 * palette of `battle/res_battle` (`dshud.ts`). Bubbles: left and right on the ground (tail up,
 * towards the figures), then in the air (tail down). Lines: `BATTLE_HAPPY` and `BATTLE_ANGRY`.
 */
export interface BattleQuotes {
  palette: Uint16Array;
  bubbles: Uint8Array[];
  lines: Uint8Array[];
}

/** Indices in `BattleQuotes.lines` of the five happy lines and the four angry ones (the last is shared). */
export const BATTLE_HAPPY = [0, 1, 2, 3, 7];
export const BATTLE_ANGRY = [4, 5, 6, 7];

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

/** Finds the BattleSideData table: 33 records, record 0 empty, records 1-26 naming five palette files. */
function findTable(ov: GbaRom): number {
  const names = (p: number) => {
    if (!ov.isPtr(p)) return false;
    for (let i = 0; i < 5; i++) {
      const q = ov.u32(ov.off(p) + i * 4);
      if (!ov.isPtr(q) || !isBattleFileName(ov.cString(ov.off(q), 4))) return false;
    }
    return true;
  };
  for (let at = 0; at + RECORD_SIZE * 27 <= ov.size; at += 4) {
    if (ov.u32(at + 0x14) !== 0 || ov.u32(at) !== 0) continue;
    let ok = true;
    for (let t = 1; t <= 26 && ok; t++) ok = names(ov.u32(at + t * RECORD_SIZE + 0x14));
    if (ok) return at;
  }
  return -1;
}

/** "/battle\0": the battle overlay names its directory. */
const BATTLE_DIRECTORY = [0x2f, 0x62, 0x61, 0x74, 0x74, 0x6c, 0x65, 0];

/** The battle overlay and its BattleSideData table, or null. */
function findBattleOverlay(nds: NdsRom): { rom: GbaRom; table: number } | null {
  for (let id = 0; id < 32; id++) {
    const rom = nds.overlay(id);
    if (!rom || rom.find(BATTLE_DIRECTORY) < 0) continue;
    const table = findTable(rom);
    if (table >= 0) return { rom, table };
  }
  return null;
}

/**
 * The effects' palettes: the file Battle_LoadSideGraphics reads to 0x06890100 (texture palette 8),
 * named in the overlay after the common texture "0c8" and the Piperunner's "1e6".
 */
function readFxPalette(nds: NdsRom, rom: GbaRom): Uint16Array {
  const names = findCommonNames(rom);
  const raw = nds.file(`battle/${names >= 0 ? rom.cString(names + 8, 4) : '119'}`);
  return raw ? u16s(raw, 0, raw.length >> 1) : new Uint16Array(0);
}

/** `lane`: the language's index in the game's texts (0 = English). */
export function readDsBattle(nds: NdsRom, lane = 0): BattleKit | null {
  const overlay = findBattleOverlay(nds);
  if (!overlay) return null;
  const { rom, table } = overlay;
  const coRow = coGraphicsRow(nds);
  const suffix = dsSuffix(nds, lane);
  return {
    version: BATTLE_VERSION,
    ...readBattleUnits(nds, rom, table),
    fxPalette: readFxPalette(nds, rom),
    ...readBattleBackgrounds(nds, rom),
    faces: readBattleFaces(nds, coRow),
    quotes: readQuotes(nds, suffix),
    portraits: readDialoguePortraits(nds, coRow),
    hud: readHud(nds, suffix),
    powers: readDsPowers(nds, coRow, lane),
    capture: readDsCapture(nds, lane),
    explosions: readDsExplosions(nds),
    shots: readDsShots(nds),
    weather: readDsWeather(nds),
    day: readDsDay(nds, lane),
    labels: readDsLabels(nds, lane),
  };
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
