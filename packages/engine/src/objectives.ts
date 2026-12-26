import { fixesBug } from './bug-fixes.js';
import { fail } from './errors.js';
import type { Army, PlayerIndex, UnitTypeId, Weather } from './ids.js';
import { sameTeam } from './query.js';
import type { Ruleset } from './rules.js';
import { tileIndex, unitById, type GameState, type MapUnitPlacement } from './state.js';
import type { StructureState, StructureType } from './structures.js';

/**
 * Mission objectives on top of the usual rout and HQ capture (which always
 * count). Each one names the player it is for: when it is met, that player's
 * team wins (`protectUnit` and `protectGroup`: when they fail, that player is
 * defeated). The same goal read from the other side gives the opponent's view: an enemy's
 * `capture` of a city is "protect the city", an enemy's `day` is "win before
 * day N".
 */
export type Objective =
  /** Destroy `count` (default: every one) enemy structures, of one type or of any. */
  | { type: 'destroyStructures'; player: PlayerIndex; kind?: StructureType; count?: number }
  /** Break every pipe seam of the map. */
  | { type: 'destroySeams'; player: PlayerIndex }
  /** Own all these tiles (a lab, a city, the properties around a weapon...). */
  | { type: 'capture'; player: PlayerIndex; tiles: { x: number; y: number }[] }
  /** Have a unit on this tile. */
  | { type: 'reach'; player: PlayerIndex; x: number; y: number }
  /** Hold out: met when the turn of `turn` (default: `player`) starts on day `day`. */
  | { type: 'day'; player: PlayerIndex; day: number; turn?: PlayerIndex }
  /** Keep this unit (index in `MapDef.units`) alive, or lose. */
  | { type: 'protectUnit'; player: PlayerIndex; unit: number }
  /**
   * Keep one of these units (indexes in `MapDef.units`) alive: lost when the last one is destroyed
   * (AW1 unit flag 0x80, 0x0802AB00). Units built later never count.
   */
  | { type: 'protectGroup'; player: PlayerIndex; units: number[] }
  /** Met when `target` has no unit of this type left (DS The New Black: no Infantry, Black Boats Ahoy!: no Lander). */
  | { type: 'eliminateType'; player: PlayerIndex; target: PlayerIndex; unit: UnitTypeId }
  /**
   * Real-time limit (Dual Strike's op 90 and its trigger list 6's `TimeLimit_GetRemaining` test): met
   * when the turns of `timed`'s team have used `seconds` of play (`Team_GetSecondsUsed` counts the
   * player's team only). The engine has no clock: the client counts and plays `timeUp`.
   */
  | { type: 'timeLimit'; player: PlayerIndex; timed: PlayerIndex; seconds: number };

/**
 * Scripted event: at the start of `player`'s turn on day `day` (and every
 * `every` days after, for a factory), units appear and funds are given. A unit
 * whose tile is taken is not deployed, as in the games. With `held`, it runs
 * once instead, after the action that leaves a team holding some tiles.
 */
export interface MapEvent {
  day: number;
  /** Turn it happens at (default: player 0). */
  player?: PlayerIndex;
  every?: number;
  units?: MapUnitPlacement[];
  funds?: { player: PlayerIndex; amount: number }[];
  /** For the client: reinforcements, or a factory's daily production. */
  kind?: 'reinforcements' | 'factory';
  /** New weather from this turn on (DS Frozen Fortress: snow on day 3). */
  weather?: Weather;
  /**
   * Instead of a turn: runs once, after the action that leaves `player`'s team
   * owning all these tiles (DS map scripts, trigger list 0c "after an action":
   * Dark Ambition's snow stops, Ring of Fire's volcano goes quiet).
   */
  held?: { player: PlayerIndex; tiles: { x: number; y: number }[] };
  /** The volcanoes hit no tile any more (DS MapObject_ClearVariant: variant 0 has no tile list). */
  stopVolcanoes?: boolean;
  /**
   * A missile falls on (x, y) (DS `SiloMissile_Explode`, started through `func_020eee1c` by Victory
   * or Death!'s Black Arc): every unit within 2 tiles loses `damage` internal HP, never below 1,
   * except those of the `spares` army (the blast task's effect bit 0: Black Hole's units).
   */
  strike?: { x: number; y: number; damage: number; spares?: Army };
  /** Runs only while a structure still standing covers this tile (DS `Map_FindObjectOfKindCovering`: Means to an End's Oozium needs its Grand Bolt weak point). */
  whileStructure?: { x: number; y: number };
  /**
   * Its units first destroy a unit of another army on their tile (DS `Ov001_StartUnitTaskAt…`, then
   * `Unit_Spawn`); a unit of their own army there still keeps them out (`Ov001_CanSpawnOozium…`).
   */
  crush?: boolean;
}

export function eventDue(e: MapEvent, day: number, player: PlayerIndex): boolean {
  if (e.held || (e.player ?? 0) !== player || day < e.day) return false;
  return e.every ? (day - e.day) % e.every === 0 : day === e.day;
}

/** False when the event needs a structure on a tile and none still standing covers it. */
export function eventStructureStands(s: GameState, e: MapEvent): boolean {
  const at = e.whileStructure;
  return !at || s.structures.some((st) => !st.destroyed && at.x >= st.x && at.x < st.x + st.width && at.y >= st.y && at.y < st.y + st.height);
}

/** True when a `held` event's tiles are all owned by its player's team. */
export function eventHeld(s: GameState, e: MapEvent): boolean {
  return e.held !== undefined && objectiveMet(s, { type: 'capture', ...e.held });
}

/** The structures a `destroyStructures` objective counts: the other teams' that can be attacked, of its kind if it names one. */
export function objectiveStructures(s: GameState, o: Extract<Objective, { type: 'destroyStructures' }>): StructureState[] {
  return s.structures.filter((st) => st.owner !== null && !sameTeam(s, st.owner, o.player) && (!o.kind || st.type === o.kind) && st.maxHp > 0);
}

/** Turns the map's unit indexes of the guarding objectives into unit ids; `placed`: the ids of `MapDef.units`, in order. */
export function placeGuards(s: GameState, placed: number[]): void {
  const idOf = (unit: number) => placed[unit] ?? fail('protected unit is not on the map');
  s.objectiveUnits = s.objectives.map((o) => (o.type === 'protectUnit' ? idOf(o.unit) : null));
  if (s.objectives.some((o) => o.type === 'protectGroup')) s.objectiveGroups = s.objectives.map((o) => (o.type === 'protectGroup' ? o.units.map(idOf) : null));
}

/** Ids of the units objective `i` guards (`protectUnit`, `protectGroup`); none for the others. */
export function guardedIds(s: GameState, i: number): number[] {
  const one = s.objectiveUnits[i];
  return s.objectiveGroups?.[i] ?? (one === null || one === undefined ? [] : [one]);
}

/** True when objective `i` guards units and none of them is left (sunk cargo is gone with its transport). */
export function guardsFallen(s: GameState, i: number): boolean {
  const ids = guardedIds(s, i);
  return ids.length > 0 && !ids.some((id) => unitById(s, id));
}

/**
 * The guards after `mover` joined `standing`, which stays in our state. AW1 erases the standing unit
 * without any test and keeps the moving one with its own flags (0x08026470): the mover's guard passes
 * to the unit that stays, and a guard only the standing unit had is silently gone, unless the bugs are
 * fixed. The other rules are left as they were: a guarded mover counts as lost.
 */
export function joinGuards(s: GameState, rules: Ruleset, mover: number, standing: number): void {
  if (rules.base !== 'aw1') return;
  s.objectives.forEach((_, i) => {
    const ids = guardedIds(s, i);
    const moving = ids.includes(mover);
    const held = ids.includes(standing);
    if (!moving && !held) return;
    // The units destroyed before must go too: a guard emptied by a join is no defeat.
    const left = ids.filter((id) => id !== mover && id !== standing && unitById(s, id));
    if (moving || fixesBug(s, 'joinGuard')) left.push(standing);
    if (s.objectiveGroups?.[i]) s.objectiveGroups[i] = left.length ? left : null;
    else s.objectiveUnits[i] = left[0] ?? null;
  });
}

/** True when an objective other than `day`, `protectUnit`, `protectGroup` and `timeLimit` is met now. */
export function objectiveMet(s: GameState, o: Objective): boolean {
  switch (o.type) {
    case 'destroyStructures': {
      const enemy = objectiveStructures(s, o);
      if (!enemy.length) return false;
      const destroyed = enemy.filter((st) => st.destroyed).length;
      return o.count ? destroyed >= o.count : destroyed === enemy.length;
    }
    case 'destroySeams':
      return s.tiles.some((t) => t.terrain === 'brokenSeam') && !s.tiles.some((t) => t.terrain === 'pipeSeam');
    case 'capture':
      return o.tiles.every(({ x, y }) => {
        const owner = s.tiles[tileIndex(s, x, y)]?.owner;
        return owner !== null && owner !== undefined && sameTeam(s, owner, o.player);
      });
    case 'reach':
      return s.units.some((u) => u.x === o.x && u.y === o.y && u.carriedBy === null && sameTeam(s, u.owner, o.player));
    case 'eliminateType':
      return !s.units.some((u) => u.owner === o.target && u.type === o.unit);
    case 'day':
    case 'protectUnit':
    case 'protectGroup':
    case 'timeLimit':
      return false;
  }
}
