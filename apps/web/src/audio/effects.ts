import { unitStats, type GameEvent, type Ruleset, type UnitTypeId } from '@awm/engine';

/**
 * The sound effects of a game action's events (`SoundKit.effects` uses: `move:foot`,
 * `explode:vehicle`, `turn`...), each once; `types` holds the unit types before the action
 * (destroyed units are gone from the state).
 */
export function effectKinds(events: GameEvent[], rules: Ruleset, types: Map<number, UnitTypeId>): Set<string> {
  const kinds = new Set<string>();
  for (const e of events) {
    if (e.type === 'moved' && e.path.length) {
      const type = types.get(e.unit);
      if (type) kinds.add(`move:${moveSound(rules, type)}`);
    } else if (e.type === 'battle') kinds.add('attack');
    else if (e.type === 'destroyed') {
      const type = types.get(e.unit);
      if (type) kinds.add(`explode:${explodeSound(rules, type)}`);
    } else if (e.type === 'turn') kinds.add('turn');
    else if (e.type === 'power') kinds.add('power');
    // A structure's shots make their sounds as they show (`playShots`).
    else if (e.type === 'structureDestroyed') kinds.add('structureDestroyed');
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
