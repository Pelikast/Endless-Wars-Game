import type { UnitTypeId } from '@awm/engine';
import { codePath, followCode, literalLoads } from './armsig.js';
import { u16s } from './bytes.js';
import { readSpriteSheet, type SpriteObject } from './dsanim.js';
import { UNITS } from './gba.js';
import { dsModules } from './dsmodules.js';
import { bmapFile, bmapName } from './dsnames.js';
import type { NdsRom } from './nds.js';

/**
 * The effects Dual Strike plays on a map tile (sturmds `TileEffectTask_Create`): a unit's
 * explosion when it is destroyed (`UnitDestroyTask_PlayEffectAndRemove`), a structure's when it
 * is hit or destroyed (`MapHitTask_ShowResult`). Each effect id picks graphics, colours and an
 * animation (`MapSpriteTask_LoadKindGraphics`); kept on the device with the battle kit.
 */
export interface ExplosionKit {
  /** The effect each unit type plays when destroyed (`UnitStats` byte 0x1d); 24 is played by army (31-35). */
  units: Partial<Record<UnitTypeId, number>>;
  /** The graphics of each effect id (index into `sets`), and its 16 colours. */
  effects: { set: number; palette: Uint16Array }[];
  sets: ExplosionSet[];
}

/** One effect's graphics: 4-bit OBJ tiles (1D) and the animation's frames. */
export interface ExplosionSet {
  tiles: Uint8Array;
  /** Cell sets: objects drawn from the bottom centre of the tile. */
  cells: SpriteObject[][];
  /** (frames, cell set) until the animation stops. */
  frames: [number, number][];
}

/**
 * `Ov000_gUnitStats` (US overlay 0 0x022F4FB8, EU data overlay 0x02377218), from a function both
 * builds share: 108 bytes per unit type, the destroy effect at 0x1d.
 */
const UNIT_STATS = codePath(0x9acd2886, { literal: 10 });
const UNIT_STATS_SIZE = 108;
const DESTROY_EFFECT = 0x1d;
/** The Oozium's effect 24 is played by army colour, 1-5 (`ARMY_ORDER` + 1) giving 31-35 (`UnitDestroyTask_PlayEffectAndRemove`). */
const BY_ARMY_EFFECT = 24;
const FIRST_ARMY_EFFECT = 31;
const EFFECTS = 36;

/**
 * `MapSpriteTask_LoadKindGraphics` (US 0x020EE86C, EU 0x020F1908: the European build compiled it
 * anew), reached through the task script that runs it (entry 0x24 of the script its caller
 * loads). Each case of its switch loads four words: the 3D graphics' name, then the second
 * screen's 2D tiles, colours and animation file.
 */
const LOADER = codePath(0xd3164805, { literal: 1 }, { word: 0x24 });
const CASE_WORDS = 4;
const [TILES, COLOURS, ANIMATION] = [1, 2, 3];

/**
 * The effect ids of each case of the loader's switch, by set of graphics: a set's tiles and
 * animation are its first case's (the later ones only change the colours). Effects 25 and 26
 * play at speed 0x7800 / 100.
 */
const SETS: { speed?: number; cases: [number[], number][] }[] = [
  { cases: [[[0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 27], 0]] },
  { cases: [[[8, 11, 28], 1]] },
  { cases: [[[12, 13, 14, 15, 16, 17], 2]] },
  { cases: [[[18, 19, 20, 21, 22, 23], 3]] },
  { speed: Math.trunc(0x7800 / 100), cases: [[[25, 26], 4]] },
  { cases: [[[29], 6]] },
  { cases: [[[30], 5]] },
  { cases: [[[24, 31], 7], [[32], 8], [[33], 9], [[34], 10], [[35], 11]] },
];

export function readDsExplosions(nds: NdsRom): ExplosionKit | undefined {
  const a = nds.arm9();
  const ov = dsModules(nds)?.data ?? null;
  const loader = followCode(a, LOADER);
  const stats = followCode(a, UNIT_STATS);
  if (!ov || loader === null || stats === null || !ov.isPtr(stats)) return undefined;
  const words = literalLoads(a, loader);
  const word = (c: number, w: number) => words[c * CASE_WORDS + w] ?? 0;
  const sets: ExplosionSet[] = [];
  const effects: ExplosionKit['effects'] = [];
  for (const { speed, cases } of SETS) {
    const first = cases[0]?.[1] ?? 0;
    const tiles = bmapName(a, word(first, TILES));
    const sheet = tiles === null ? null : readSpriteSheet(nds, word(first, ANIMATION), tiles, [], speed);
    const frames = sheet?.animations[0];
    if (!sheet || !frames) return undefined;
    const set: ExplosionSet = { tiles: sheet.tiles, cells: sheet.cells, frames };
    for (const [ids, c] of cases) {
      const colours = bmapName(a, word(c, COLOURS));
      const raw = colours === null ? null : bmapFile(nds, colours);
      if (!raw || raw.length < 32) return undefined;
      for (const id of ids) effects[id] = { set: sets.length, palette: u16s(raw, 0, 16) };
    }
    sets.push(set);
  }
  // Unlisted effect ids take the default set (the switch's default case).
  const first = effects[0];
  if (!first) return undefined;
  for (let id = 0; id < EFFECTS; id++) effects[id] ??= first;
  const units: ExplosionKit['units'] = {};
  UNITS.forEach((type, i) => {
    const at = ov.off(stats) + i * UNIT_STATS_SIZE + DESTROY_EFFECT;
    if (type && at < ov.size) units[type] = Math.min(ov.u8(at), EFFECTS - 1);
  });
  return { units, effects, sets };
}


/** The effect a unit plays when destroyed: its type's, or the army's for the Oozium's (`army`: `ARMY_ORDER` index). */
export function destroyEffect(kit: ExplosionKit, type: UnitTypeId, army: number): number {
  const id = kit.units[type] ?? 0;
  return id === BY_ARMY_EFFECT ? FIRST_ARMY_EFFECT + Math.min(4, Math.max(0, army)) : id;
}
