import { isInt } from './check.js';
import type { GameId } from './ids.js';
import type { Ruleset } from './rules.js';
import type { GameState, MapDef } from './state.js';

/**
 * The luck lock of the original campaigns, a rule of the mission's script rather than of the game
 * (docs/research/scripts-audit.md § 2). AW1 (flag 0x03004316, set by script call 0x08018C41) lets a
 * mission script switch luck off for the rest of the battle; once set it is never cleared during the
 * mission. The effect belongs to the game's rules (combat.ts): AW1's attacker deals its base damage + 5
 * with no draw (0x0802329C).
 *
 * AW2's scripts set a flag too (0x03003FC6, by 0x0801987C), but it changes no battle between units
 * (emulator, 22/12/2026), so the ROM reader gives AW2 missions no lock any more. The AW2 branch (the bare
 * base damage) stays only so that games and map files from before 0.3.6, which carry the mission's
 * `luckLock`, replay as they were played.
 *
 * - `day` / `player` (0-based): from the start of that player's turn on that day, the moment the
 *   script's wait (op 0x35, or the next turn banner, op 0x32) lets it through;
 * - `capture`: from the moment a unit starts capturing the property on that tile (AW1 Field Training's
 *   Tank Ops waits for the Capture command there).
 * Read from the player's ROM with the mission and, unlike its dialogue, part of its rules: a ranked
 * game replayed on the server has it too. It is an intended rule and not one of the original's bugs
 * (owner, 22/12/2026): `GameState.fixBugs` leaves it alone. A free game may switch it off
 * (`GameState.luckLockOff`).
 */
export type LuckLock = { day: number; player: number } | { capture: [number, number] };

/** A map file's luck lock, every field checked; undefined when absent or not valid. */
export function readLuckLock(v: unknown, nPlayers: number, w: number, h: number): LuckLock | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const { day, player, capture } = v as { day?: unknown; player?: unknown; capture?: unknown };
  if (isInt(day, 1, 999) && isInt(player, 0, nPlayers - 1)) return { day, player };
  if (Array.isArray(capture) && isInt(capture[0], 0, w - 1) && isInt(capture[1], 0, h - 1)) return { capture: [capture[0], capture[1]] };
  return undefined;
}

/** Whether a game's combats have a luck lock to obey: the two GBA games' (AW2's only for old games and maps, see above). */
const lockable = (base: GameId) => base === 'aw1' || base === 'aw2';

/** Whether a map played with `base`'s rules has a lock, so that switching it off (`luckLockOff`) means something. */
export const hasLuckLock = (map: Pick<MapDef, 'luckLock'>, base: GameId) => map.luckLock !== undefined && lockable(base);

/**
 * Whether battles are fought without luck now. `luckLockOff` is read here, at use, and not when the lock
 * engages: a game created with the option gets the flag after `createGame` has run its first turn start.
 */
export const luckIsLocked = (s: GameState, rules: Ruleset) => s.luckLocked === true && !s.luckLockOff && lockable(rules.base);

/**
 * At the start of the current player's turn: the lock of a `day` / `player` rule engages once that turn is
 * reached (a later one counts too: the seat may have been defeated). Called with the turn's other starting
 * steps, before any action of the turn.
 */
export function engageTurnLuckLock(s: GameState, rules: Ruleset): void {
  const rule = s.luckLock;
  if (!rule || s.luckLocked || !lockable(rules.base) || !('day' in rule)) return;
  if (s.day > rule.day || (s.day === rule.day && s.current >= rule.player)) s.luckLocked = true;
}

/** A unit starts capturing the property on (x, y): the lock of a `capture` rule engages. */
export function engageCaptureLuckLock(s: GameState, rules: Ruleset, x: number, y: number): void {
  const rule = s.luckLock;
  if (!rule || s.luckLocked || !lockable(rules.base) || !('capture' in rule)) return;
  if (rule.capture[0] === x && rule.capture[1] === y) s.luckLocked = true;
}
