import type { MapDef } from '@awm/engine';
import type { GameSetup } from '../../game.js';
import { matchSetup } from '../setup.js';
import type { MatchSeat } from '../types.js';
import { DEVICE_AI_LEVEL } from './turns.js';
import type { DeviceSetup } from './types.js';

/** The game every device of a battle between devices starts from (docs/MATCHES.md § 13.4). */

/** The id a battle's map goes by in its game: the shared map's (empty for the creator's own), or the ROM mission's. */
const mapIdOf = (source: DeviceSetup['source']): string => ('rom' in source ? source.rom.mission : source.mapId ?? '');

/**
 * The one `GameSetup` of a battle: `map` is the map the device rebuilt from its ROM, or the shared
 * map; the battle's settings apply to it as `matchSetup` does (fog, starting funds, the map's
 * per-army funds dropped); each army takes the plan's team; a human seat takes its person's CO and
 * tag partner (`seats`, null while nobody has it), a computer seat the plan's, and plays at Normal
 * with the `AI_REVISION` recorded when the battle was made.
 */
export function deviceGameSetup(setup: DeviceSetup, map: MapDef, seats: readonly (MatchSeat | null)[]): GameSetup {
  const { plan } = setup;
  const teamed: MapDef = { ...map, players: map.players.map((p, i) => ({ ...p, team: plan[i]?.team ?? p.team })) };
  const cos = plan.map((s, i) => (s.by === 'computer' ? { co: s.co ?? null, tagCo: s.tagCo ?? null } : { co: seats[i]?.co ?? null, tagCo: seats[i]?.tagCo ?? null }));
  const { settings: _settings, ...game } = matchSetup(mapIdOf(setup.source), teamed, setup.settings, cos, setup.seed);
  return {
    ...game,
    base: setup.base,
    ai: plan.map((s) => s.by === 'computer'),
    aiLevel: plan.map(() => DEVICE_AI_LEVEL),
    aiRevision: setup.aiRevision,
  };
}
