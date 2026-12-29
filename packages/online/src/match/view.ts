import { canSeeUnit, isProperty, playerAt, seedRng, visibleTiles, type GameState, type Ruleset, type TerrainId, type Unit } from '@awm/engine';
import type { MapDef } from '@awm/engine';
import type { MatchCounts, MatchMap, MatchView, Seat } from './types.js';

/**
 * What a seat of an online battle may hold (docs/MATCHES.md § 4.3): the state as its team knows it.
 * Each withheld field follows what the games show of an opponent in fog, read in the ROMs
 * (docs/research/README.md, "Fog: what an opponent's view shows"); the security tests of
 * test/match-view.test.ts prove that what a seat cannot see changes nothing in its view.
 */

/** The random stream a view carries: the client never resolves an action, the server does. */
const NEUTRAL_RNG = seedRng(0);

/**
 * Properties whose owner stays drawn out of sight on AW1 / AW2 rules. HQs keep their army's
 * drawing (0x08022200, `sub_0803F908`); Com Towers do not exist in those games, but the engine
 * counts them in firepower, which the damage forecast shows.
 */
const OWNER_ALWAYS_SHOWN: ReadonlySet<TerrainId> = new Set<TerrainId>(['hq', 'comTower']);

/** The object with its own keys in sorted order, so a view rebuilt from diffs is the same bytes as one made afresh. */
export function sortedKeys<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) as T;
}

/** Takes off what only its own team may know of a unit: its slot in its army's table and what its computer plans for it. */
export function hideFromRivals(u: Unit): Unit {
  delete u.slot;
  delete u.aiRide;
  delete u.aiReserved;
  return u;
}

/**
 * The state a seat may hold. Without fog: the state with a neutral random stream. With fog, for
 * the seat's team (allies share their sight, as the engine's `visibleTiles`):
 * - enemy units it cannot see are removed (with their cargo: carried enemies are never seen);
 *   a seen enemy transport's cargo list is emptied (the games badge every such transport, loaded or not);
 * - other teams' unit slots and computer memory (engine gbaai.ts) are removed;
 * - other teams' funds are 0 (withheld: the client shows "?") and their damage dealt too (hidden fights);
 * - an unseen tile's capture progress reads untouched (the engine keeps it on the tile, which
 *   would show a hidden capturing unit); on AW1 / AW2 rules an unseen property's owner is null
 *   (withheld, drawn in the fog colour), Dual Strike shows it (`Map3d_DrawMapTile`);
 * - `nextUnitId` follows the units the view holds, so hidden builds do not show.
 * Power meters, COs, units built and lost stay public, as in the games.
 */
export function viewFor(s: GameState, rules: Ruleset, seat: Seat): GameState {
  const view = structuredClone(s);
  view.rng = [...NEUTRAL_RNG];
  if (!s.fog) return sortedKeys(view);
  const team = playerAt(s, seat).team;
  const vis = visibleTiles(s, rules, team);
  const ours = (owner: number) => playerAt(s, owner).team === team;
  const seen = new Set(s.units.filter((u) => canSeeUnit(s, vis, team, u)).map((u) => u.id));
  view.units = view.units.filter((u) => seen.has(u.id));
  for (const u of view.units) {
    if (ours(u.owner)) continue;
    u.cargo = [];
    hideFromRivals(u);
  }
  view.nextUnitId = view.units.reduce((next, u) => Math.max(next, u.id + 1), 1);
  const hideOwners = rules.base !== 'awds';
  view.tiles.forEach((t, i) => {
    if (vis[i] === 1) return;
    t.capturePoints = rules.general.capturePoints;
    if (hideOwners && t.owner !== null && !OWNER_ALWAYS_SHOWN.has(t.terrain)) t.owner = null;
  });
  for (const p of view.players) {
    if (ours(p.index)) continue;
    p.funds = 0;
    delete p.gbaAiMemory;
    delete p.gbaDeadRides;
  }
  view.stats.damageDealt = view.stats.damageDealt.map((d, i) => (ours(i) ? d : 0));
  return sortedKeys(view);
}

/** Each army's live units (carried ones too) and, when the games show them, its properties. */
function publicCounts(s: GameState): MatchCounts {
  const units = s.players.map((p) => s.units.filter((u) => u.owner === p.index).length);
  if (s.fog && s.captureLimit === null) return { units, properties: null };
  const properties = s.players.map((p) => s.tiles.filter((t) => t.owner === p.index && isProperty(t.terrain)).length);
  return { units, properties };
}

/** A seat's whole view at `seq`, with the battle's public map when given (the head views the client reads). */
export function matchView(s: GameState, rules: Ruleset, seat: Seat, seq: number, map?: MatchMap): MatchView {
  const ended = s.winnerTeam === null ? null : { winnerTeam: s.winnerTeam };
  return { seq, seat, state: viewFor(s, rules, seat), counts: publicCounts(s), ended, ...(map ? { map } : {}) };
}

/** What every seat may know of a battle's map (`MatchMap`). */
export function publicMap(map: MapDef): MatchMap {
  return { name: map.name, rules: map.rules, ...(map.landscape ? { landscape: map.landscape } : {}) };
}

/**
 * Whether going from `before` to `after` showed the team something it did not know: an enemy unit
 * it did not see, or a tile newly in sight that reads otherwise than in the fog (its owner, its
 * capture progress) though the action did not change it. Such an action cannot be taken back.
 */
export function revealedTo(before: GameState, after: GameState, rules: Ruleset, seat: Seat): boolean {
  const team = playerAt(before, seat).team;
  const visBefore = visibleTiles(before, rules, team);
  const visAfter = visibleTiles(after, rules, team);
  const enemiesBefore = new Set(before.units.filter((u) => playerAt(before, u.owner).team !== team && canSeeUnit(before, visBefore, team, u)).map((u) => u.id));
  if (after.units.some((u) => playerAt(after, u.owner).team !== team && !enemiesBefore.has(u.id) && canSeeUnit(after, visAfter, team, u))) return true;
  const fogged = viewFor(before, rules, seat).tiles;
  return after.tiles.some((t, i) => {
    if (visBefore[i] === 1 || visAfter[i] !== 1) return false;
    const was = before.tiles[i];
    return JSON.stringify(was) === JSON.stringify(t) && JSON.stringify(fogged[i]) !== JSON.stringify(t);
  });
}
