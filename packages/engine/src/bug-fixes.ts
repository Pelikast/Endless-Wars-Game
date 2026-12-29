/**
 * The bugs of the original games that a game may have fixed, each on its own (`GameState.fixBugs`).
 * The ids are kept for ever, in saved games and on the server (`known_bug_fixes`, migration
 * 20261228120000, lists them in this order): never renamed nor reused, a new one added at the end.
 */
import type { GameId } from './ids.js';

/** Each fix and the games whose rules have its bug. */
const BUG_FIXES = [
  // AW1's soldiers test their fire risk the wrong way round (0x08064C66 `blo`, AW2 `bhi`).
  { id: 'soldierFire', games: ['aw1'] },
  // The computer stores an attack's score on 16 bits, where it wraps.
  { id: 'scoreWrap', games: ['aw1', 'aw2'] },
  // A carried unit is still counted where it boarded (the phantom soldier).
  { id: 'phantomCargo', games: ['aw1', 'aw2'] },
  // AW1 counts the armed enemies for its Landers with its twin's test inverted (0x0805F278).
  { id: 'landerCount', games: ['aw1'] },
  // AW1's join silently drops the guard of a protected unit.
  { id: 'joinGuard', games: ['aw1'] },
  // The soldier cap reads the neutral army's property counters, which are never filled.
  { id: 'neutralCap', games: ['aw1', 'aw2'] },
  // AW1 never fills the computer's sector grid (BuildSectorInfluenceMap 0x080696C4 has no caller): its mode 6 always falls back.
  { id: 'sectorGrid', games: ['aw1'] },
  // AW1 looks for the enemy HQ in the first 32 entries of a property set only (FindEnemyHqInPropertySet 0x080625AC).
  { id: 'hqLimit', games: ['aw1'] },
  // AW1's map lists load no place for the computer (aiReservedPlaces 0): it takes a pre-loaded transport for an empty one.
  { id: 'loadedByMap', games: ['aw1'] },
] as const satisfies readonly { id: string; games: readonly GameId[] }[];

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

/** The fixes a game's rules have, in the table's order; none for Dual Strike. */
export const bugFixesOf = (base: GameId): BugFixId[] => BUG_FIXES.filter((f) => (f.games as readonly GameId[]).includes(base)).map((f) => f.id);

/** The fixes that are on among those of `base`'s rules, as a list (`true` spelled out). */
export const enabledBugFixes = (fixBugs: BugFixes | undefined, base: GameId): BugFixId[] => bugFixesOf(base).filter((id) => fixesBug({ fixBugs }, id));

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
