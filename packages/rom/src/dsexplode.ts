import type { UnitTypeId } from '@awm/engine';
import { u16s, type GbaRom } from './bytes.js';
import { animationFrames, readSpriteFile, type SpriteObject } from './dsanim.js';
import { UNITS } from './gba.js';
import { lz77File, type NdsRom } from './nds.js';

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

/** `Ov000_gUnitStats` (US ROM): 108 bytes per unit type, the destroy effect at 0x1d. */
const UNIT_STATS = 0x022f4fb8;
const UNIT_STATS_SIZE = 108;
const DESTROY_EFFECT = 0x1d;
/** The Oozium's effect 24 is played by army colour, 1-5 (`ARMY_ORDER` + 1) giving 31-35 (`UnitDestroyTask_PlayEffectAndRemove`). */
const BY_ARMY_EFFECT = 24;
const FIRST_ARMY_EFFECT = 31;
const EFFECTS = 36;

/**
 * `MapSpriteTask_LoadKindGraphics`, the second screen's 2D path: the tile file and animation of
 * each set, and its colours by effect. Effects 25 and 26 play at speed 0x7800 / 100.
 */
const SETS: { tiles: string; anim: number; speed?: number; effects: [number[], string][] }[] = [
  { tiles: '04e', anim: 0x0213d81c, effects: [[[0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 27], '04f']] },
  { tiles: '051', anim: 0x0213c220, effects: [[[8, 11, 28], '04f']] },
  { tiles: '053', anim: 0x0213d8b8, effects: [[[12, 13, 14, 15, 16, 17], '054']] },
  { tiles: '056', anim: 0x0213d948, effects: [[[18, 19, 20, 21, 22, 23], '057']] },
  { tiles: '062', anim: 0x0213d9c0, speed: Math.trunc(0x7800 / 100), effects: [[[25, 26], '063']] },
  { tiles: '05c', anim: 0x0213c42c, effects: [[[29], '05d']] },
  { tiles: '059', anim: 0x0213c734, effects: [[[30], '05a']] },
  { tiles: '045', anim: 0x0213d6ac, effects: [[[24, 31], '046'], [[32], '047'], [[33], '048'], [[34], '049'], [[35], '04a']] },
];

export function readDsExplosions(nds: NdsRom): ExplosionKit | undefined {
  const a = nds.arm9();
  const ov = nds.overlay(0);
  if (!ov) return undefined;
  const sets: ExplosionSet[] = [];
  const effects: ExplosionKit['effects'] = [];
  for (const def of SETS) {
    const set = readSet(nds, a, def.tiles, def.anim, def.speed);
    if (!set) return undefined;
    for (const [ids, colours] of def.effects) {
      const raw = nds.file(`bmap/${colours}`);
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
    const at = UNIT_STATS - ov.base + i * UNIT_STATS_SIZE + DESTROY_EFFECT;
    if (type && at < ov.size) units[type] = Math.min(ov.u8(at), EFFECTS - 1);
  });
  return { units, effects, sets };
}

function readSet(nds: NdsRom, a: GbaRom, name: string, anim: number, speed?: number): ExplosionSet | null {
  const raw = nds.file(`bmap/${name}`);
  const tiles = raw && lz77File(raw);
  const file = readSpriteFile(a, anim);
  if (!tiles || !file) return null;
  const frames = animationFrames(file, 0, speed);
  const used = Math.max(...file.sets.flat().map((o) => (o.tile * 32 + (o.w * o.h) / 2)));
  if (!frames.length || used > tiles.length) return null;
  return { tiles, cells: file.sets, frames };
}

/** The effect a unit plays when destroyed: its type's, or the army's for the Oozium's (`army`: `ARMY_ORDER` index). */
export function destroyEffect(kit: ExplosionKit, type: UnitTypeId, army: number): number {
  const id = kit.units[type] ?? 0;
  return id === BY_ARMY_EFFECT ? FIRST_ARMY_EFFECT + Math.min(4, Math.max(0, army)) : id;
}
