import { unitStats, type GameEvent, type GameState, type Ruleset, type UnitTypeId } from '@awm/engine';

/**
 * The sound effects of a game action's events (`SoundKit.effects` uses: `move:foot`,
 * `explode:vehicle`, `turn`...), each once. `s` is the state after the action, `types` the unit
 * types before it (destroyed units are gone from `s`).
 */
export function effectKinds(events: GameEvent[], s: GameState, rules: Ruleset, types: Map<number, UnitTypeId>): Set<string> {
  const kinds = new Set<string>();
  for (const e of events) {
    if (e.type === 'moved' && e.path.length) {
      const type = types.get(e.unit);
      if (type) kinds.add(`move:${moveSound(rules, type)}`);
    } else if (e.type === 'battle') kinds.add('attack');
    else if (e.type === 'destroyed') {
      const type = types.get(e.unit);
      if (type) kinds.add(`explode:${explodeSound(rules, type)}`);
    } else if (e.type === 'capturing') kinds.add('capturing');
    else if (e.type === 'captured') kinds.add(s.tiles[e.y * s.width + e.x]?.terrain === 'city' && events.some((x) => x.type === 'defeated') ? 'capturedHq' : 'captured');
    else if (e.type === 'turn') kinds.add('turn');
    else if (e.type === 'power') kinds.add('power');
    else if (e.type === 'structureFired') {
      const st = s.structures.find((o) => o.id === e.structure);
      kinds.add(st?.type === 'volcano' ? 'volcano' : st?.type === 'minicannon' ? 'minicannon' : 'cannon');
    } else if (e.type === 'structureDestroyed') kinds.add('structureDestroyed');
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
