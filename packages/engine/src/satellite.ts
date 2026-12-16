import { fail } from './errors.js';
import type { GameEvent } from './game.js';
import type { PlayerIndex } from './ids.js';
import { finish } from './outcome.js';
import { bestStrikeSite } from './powers.js';
import { sameTeam } from './query.js';
import { rollMod } from './rng.js';
import type { Ruleset } from './rules.js';
import { playerAt, type GameState, type MapDef } from './state.js';
import { damageArea, MISSILE_RADIUS } from './units.js';

/**
 * Dual Strike's battle satellite, the Black Onyx of Crystal Calamity (docs/research/scripts-audit.md
 * § 5.3): it stands out of reach above the map; the other teams' silo missiles fly up to it, one HP
 * each; its laser charges with the play time and strikes the map. The engine has no clock: the client
 * counts the charge and plays `laser` once it is full, as it plays `timeUp`.
 */

/** The map's satellite (`MapDef.satellite`), as `func_020f3604(9, 0x8CA0)` sets it up. */
export interface SatelliteDef {
  /** The army it fights for: its own team's silo launches give that team the game (event 50). */
  owner: PlayerIndex;
  /** Its HP: one per missile (`func_020f20ec`: `func_020f2224(1)`). */
  hp: number;
  /** Seconds of play the laser takes to charge (36,000 frames: ten minutes). */
  charge: number;
}

export interface SatelliteState extends SatelliteDef {
  maxHp: number;
  /** Laser shots fired so far (the first one brings Hawke's explanation). */
  shots: number;
}

/** The laser's blast: `MissileStrike_Start(x, y, 2, 80)`, 8 HP within two tiles, never below 1. */
const LASER_DAMAGE = 80;
/** `StrikeSiteScore_OwnTimes2`: the laser's aim counts its own team's units twice. */
const LASER_OWN_WEIGHT = 2;
/** The longest charge a map may set, in seconds (the editor's bound, as the time limit's). */
export const SATELLITE_MAX_CHARGE = 999 * 60;
export const SATELLITE_MAX_HP = 99;

export function createSatellite(def: MapDef['satellite']): SatelliteState | undefined {
  return def ? { ...def, maxHp: def.hp, shots: 0 } : undefined;
}

/** True while the satellite stands: it has HP and the game goes on. */
export function satelliteStands(s: GameState): boolean {
  return !!s.satellite && s.satellite.hp > 0 && s.winnerTeam === null;
}

/**
 * A silo launched on a satellite's map (`func_020bd358`, campaign map 0xF2): the missile flies to the
 * satellite rather than to a tile. Launched by the satellite's own team (the computer's action 22,
 * `AiShowAction`), it raises event 50 instead: the base is "captured" and that team wins. A missile
 * of another team takes one HP and disperses the laser's charge (`func_020f20fc`); its fall clears
 * the real-time limit (the scripts' op 91). Once fallen, a missile is spent for nothing.
 */
export function launchAtSatellite(s: GameState, by: PlayerIndex, events: GameEvent[]): void {
  const sat = s.satellite;
  if (!sat) fail('no satellite');
  if (sameTeam(s, by, sat.owner)) {
    events.push({ type: 'satellite', what: 'seized', player: by });
    finish(s, playerAt(s, sat.owner).team, events);
    return;
  }
  if (sat.hp === 0) return;
  sat.hp--;
  events.push({ type: 'satellite', what: sat.hp ? 'hit' : 'down', player: by });
  if (!sat.hp) s.timeLimitCleared = true;
}

/**
 * The laser fired (action `laser`, played by the client once the charge is full): `func_020f1f38` aims
 * with `Strike_FindBestSite(STRIKE_MODE_RANDOM_8HP)` for the satellite's owner (a coin picks the funds or
 * the HP score) and every unit within two tiles of the site loses 8 HP, its own included. Refused on the
 * satellite's own team's turns: list 6 runs from the player's free cursor, so a charge filled on the
 * computer's turn fires on the player's next one.
 */
export function fireLaser(s: GameState, rules: Ruleset, events: GameEvent[]): void {
  const sat = s.satellite;
  if (!sat || !satelliteStands(s)) fail('no satellite to fire');
  if (sameTeam(s, s.current, sat.owner)) fail('the laser fires on the other teams\' turns');
  const mode = rollMod(s.rng, 2) === 0 ? 'funds' : 'hp';
  const site = bestStrikeSite(s, rules, sat.owner, LASER_DAMAGE, mode, LASER_OWN_WEIGHT);
  sat.shots++;
  const hits = site ? damageArea(s, site[0], site[1], MISSILE_RADIUS, LASER_DAMAGE) : [];
  events.push({ type: 'laser', at: site ? { x: site[0], y: site[1] } : null, hits: hits.map((u) => ({ unit: u.id, hp: u.hp })) });
}
