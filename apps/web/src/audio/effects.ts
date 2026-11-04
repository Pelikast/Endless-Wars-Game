import { unitStats, type GameEvent, type Ruleset, type UnitTypeId } from '@awm/engine';
import { walkMs } from '../render/unit-walks.js';

/**
 * The sound effects of a game action's events (`SoundKit.effects` uses: `move:foot`,
 * `explode:vehicle`, `turn`...), each once, with how long each may sound in ms (Infinity: to
 * its end); `types` holds the unit types before the action (destroyed units are gone from the
 * state). Dual Strike's engine, tread, rotor and wake sounds (`SE_TANK_MOVE01_1`...) never end
 * by themselves: the game stops them when the unit stops, so they last as long as the walk.
 */
export function effectKinds(events: GameEvent[], rules: Ruleset, types: Map<number, UnitTypeId>): Map<string, number> {
  const kinds = new Map<string, number>();
  const add = (use: string, ms = Infinity) => kinds.set(use, Math.max(ms, kinds.get(use) ?? 0));
  for (const e of events) {
    if (e.type === 'moved' && e.path.length) {
      const type = types.get(e.unit);
      if (type) add(`move:${moveSound(rules, type)}`, walkMs(e.path.length));
    } else if (e.type === 'battle') add('attack');
    else if (e.type === 'destroyed') {
      const type = types.get(e.unit);
      if (type) add(`explode:${explodeSound(rules, type)}`);
    } else if (e.type === 'turn') add('turn');
    else if (e.type === 'power') add('power');
    // A structure's shots make their sounds as they show (`playShots`).
    else if (e.type === 'structureDestroyed') add('structureDestroyed');
  }
  return kinds;
}

/** Which move effect a unit type makes. */
function moveSound(rules: Ruleset, type: UnitTypeId): string {
  const st = unitStats(rules, type);
  if (type === 'sub') return 'sub';
  if (st.moveType === 'air') return st.unitClass === 'copter' ? 'copter' : 'plane';
  if (st.moveType === 'sea' || st.moveType === 'lander') return 'ship';
  if (st.moveType === 'foot' || st.moveType === 'boots') return 'foot';
  return st.moveType === 'tires' || st.moveType === 'treads' || st.moveType === 'oozium' || st.moveType === 'pipe' ? st.moveType : 'treads';
}

/** Which explosion a destroyed unit type makes. */
function explodeSound(rules: Ruleset, type: UnitTypeId): string {
  const c = unitStats(rules, type).unitClass;
  return type === 'oozium' ? 'oozium' : c === 'foot' || c === 'plane' || c === 'copter' ? c : c === 'navy' ? 'ship' : 'vehicle';
}
