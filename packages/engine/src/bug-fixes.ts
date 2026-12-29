/**
 * The bugs of the original games that a game may have fixed, each on its own (`GameState.fixBugs`).
 * The ids are kept for ever, in saved games and on the server (`known_bug_fixes`, migration
 * 20261228120000, lists them in this order): never renamed nor reused, a new one added at the end.
 */
import type { GameId } from './ids.js';

/** The groups the bugs are switched by on screen, in the screen's order. */
const GROUPS = ['attacks', 'ghosts', 'landings', 'moves', 'army'] as const;

export type BugFixGroup = (typeof GROUPS)[number];

/** Each fix, the games whose rules have its bug, and the group it is switched with. */
const BUG_FIXES = [
  // AW1's soldiers test their fire risk the wrong way round (0x08064C66 `blo`, AW2 `bhi`).
  { id: 'soldierFire', games: ['aw1'], group: 'attacks' },
  // The computer stores an attack's score on 16 bits, where it wraps.
  { id: 'scoreWrap', games: ['aw1', 'aw2'], group: 'attacks' },
  // A carried unit is still counted where it boarded (the phantom soldier).
  { id: 'phantomCargo', games: ['aw1', 'aw2'], group: 'ghosts' },
  // AW1 counts the armed enemies for its Landers with its twin's test inverted (0x0805F278).
  { id: 'landerCount', games: ['aw1'], group: 'landings' },
  // AW1's join silently drops the guard of a protected unit.
  { id: 'joinGuard', games: ['aw1'], group: 'army' },
  // The soldier cap reads the neutral army's property counters, which are never filled.
  { id: 'neutralCap', games: ['aw1', 'aw2'], group: 'army' },
  // AW1 never fills the computer's sector grid (BuildSectorInfluenceMap 0x080696C4 has no caller): its mode 6 always falls back.
  { id: 'sectorGrid', games: ['aw1'], group: 'moves' },
  // AW1 looks for the enemy HQ in the first 32 entries of a property set only (FindEnemyHqInPropertySet 0x080625AC).
  { id: 'hqLimit', games: ['aw1'], group: 'landings' },
  // AW1's map lists load no place for the computer (aiReservedPlaces 0): it takes a pre-loaded transport for an empty one.
  { id: 'loadedByMap', games: ['aw1'], group: 'landings' },
  // AW1 tests a transport's second cargo slot the wrong way round (ScoreAttackForecast 0x0805F914): an empty one is worth double.
  { id: 'transportTarget', games: ['aw1'], group: 'attacks' },
  // With caution 100, a tile the goal's flood never reached passes the bound (MoveUnitTowardCell 0x08060044).
  { id: 'threatEdge', games: ['aw1'], group: 'attacks' },
  // A dead unit's slot keeps its request and still draws transports (FindFootSoldierPickupCell 0x08061A60).
  { id: 'deadRiders', games: ['aw1'], group: 'ghosts' },
  // The soldier a transport is sent to is not marked, unit 0 is (FindFootSoldierPickupCell 0x08061A60): others go too.
  { id: 'servedRider', games: ['aw1'], group: 'ghosts' },
  // A drop claims the property the transport stops on, not the one dropped onto (TryUnloadTransport 0x08064960).
  { id: 'dropClaim', games: ['aw1'], group: 'landings' },
  // The units a port's Lander is for are read one row off their table (RateAiProductionSites 0x08067D18).
  { id: 'ferriedTypes', games: ['aw1'], group: 'landings' },
  // A drop whose stop is in the leftmost column is refused, `stopX > 0` (TryUnloadTransport 0x08064960).
  { id: 'dropColumn', games: ['aw1'], group: 'landings' },
  // A resupply ends on fuel alone (CheckUnitSupplyDone 0x0806886C): a unit out of ammo goes back every other turn.
  { id: 'supplyAmmo', games: ['aw1'], group: 'moves' },
  // The travel limit of the profile tests a domain no unit has (GetAiTravelCostLimit 0x0805FDA8), so it never applies.
  { id: 'travelLimit', games: ['aw1'], group: 'moves' },
  // A healthy ship may not stop on its own port: the table's value is a class no unit has (CanAiUnitStopAtCell 0x0806049C).
  { id: 'ownPort', games: ['aw1'], group: 'moves' },
] as const satisfies readonly { id: string; games: readonly GameId[]; group: BugFixGroup }[];

export type BugFixId = (typeof BUG_FIXES)[number]['id'];

/**
 * The fixes a game has on: their list, or `true` as versions before 0.4.2 wrote it, which stands for the
 * fixes they had (saved games, tickets and stored runs keep it). Absent or empty: the original.
 */
export type BugFixes = true | readonly BugFixId[];

const ALL: readonly BugFixId[] = BUG_FIXES.map((f) => f.id);
/** What `true` switches on: the five fixes of the versions that wrote it, never a later one. */
const BEFORE_THE_LIST: readonly BugFixId[] = ALL.slice(0, 5);

/** Whether a game has one bug fixed. Every place that reproduces a bug asks for its own id. */
export const fixesBug = ({ fixBugs }: { fixBugs?: BugFixes }, id: BugFixId): boolean => (fixBugs === true ? BEFORE_THE_LIST.includes(id) : !!fixBugs && fixBugs.includes(id));

const fixesUnder = (base: GameId) => BUG_FIXES.filter((f) => (f.games as readonly GameId[]).includes(base));

/** The fixes a game's rules have, in the table's order; none for Dual Strike. */
export const bugFixesOf = (base: GameId): BugFixId[] => fixesUnder(base).map((f) => f.id);

/** The fixes that are on among those of `base`'s rules, as a list (`true` spelled out). */
export const enabledBugFixes = (fixBugs: BugFixes | undefined, base: GameId): BugFixId[] => bugFixesOf(base).filter((id) => fixesBug({ fixBugs }, id));

/** The groups that have a bug under a game's rules, in the screen's order; none for Dual Strike. */
export const bugFixGroupsOf = (base: GameId): BugFixGroup[] => GROUPS.filter((group) => fixesUnder(base).some((f) => f.group === group));

/** The fixes of a group that a game's rules have, in the table's order. */
export const bugFixesOfGroup = (group: BugFixGroup, base: GameId): BugFixId[] => fixesUnder(base).filter((f) => f.group === group).map((f) => f.id);

/** How many of a group's fixes are on. 'partial' only comes from choices saved before the groups, `true` included. */
export function bugFixGroupState(fixBugs: BugFixes | undefined, group: BugFixGroup, base: GameId): 'off' | 'on' | 'partial' {
  const ids = bugFixesOfGroup(group, base);
  const on = ids.filter((id) => fixesBug({ fixBugs }, id)).length;
  if (!on) return 'off';
  return on === ids.length ? 'on' : 'partial';
}

/** The list with a group switched over: off or partial, all of its fixes under `base`'s rules on; on, all off. */
export function toggleBugFixGroup(chosen: readonly BugFixId[], group: BugFixGroup, base: GameId): BugFixId[] {
  const own = bugFixesOfGroup(group, base);
  const on = bugFixGroupState(chosen, group, base) === 'on';
  return ALL.filter((id) => (own.includes(id) ? !on : chosen.includes(id)));
}

/**
 * The value as a game keeps it: a list in the table's order, each id once, only those of `base`'s rules
 * (when given); no fix: absent. `true` is kept as written, so that an older game stays what it was.
 */
export function normaliseBugFixes(fixBugs: BugFixes | undefined, base?: GameId): BugFixes | undefined {
  if (!fixBugs) return undefined;
  if (fixBugs === true) return true;
  const kept = (base ? bugFixesOf(base) : ALL).filter((id) => fixBugs.includes(id));
  return kept.length ? kept : undefined;
}

/** False when a list names a fix that does not exist, or (with `base`) that its rules do not have. */
export function bugFixesFit(fixBugs: BugFixes | undefined, base?: GameId): boolean {
  if (!fixBugs || fixBugs === true) return true;
  const known = base ? bugFixesOf(base) : ALL;
  return fixBugs.every((id) => known.includes(id));
}

/** Whether a value read from storage or a server is a `BugFixes` this version knows. */
export const isBugFixes = (v: unknown): v is BugFixes => v === true || (Array.isArray(v) && v.length <= ALL.length && v.every((id) => ALL.some((known) => known === id)));

/** A stored value as a game keeps it; anything else, and no fix: absent. */
export const readBugFixes = (v: unknown): BugFixes | undefined => (isBugFixes(v) ? normaliseBugFixes(v) : undefined);

/** Puts a game's fixes on its state; a game without any has no field at all, as before the option. */
export function setBugFixes(state: { fixBugs?: BugFixes }, fixBugs: BugFixes | undefined, base: GameId): void {
  const kept = normaliseBugFixes(fixBugs, base);
  if (kept) state.fixBugs = kept;
  else delete state.fixBugs;
}
