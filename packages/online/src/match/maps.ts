import type { MapDef, Ruleset } from '@awm/engine';
import { rulesFor } from '../game.js';
import { checkPublish, isKnownCo, type Checked } from '../validate.js';

/**
 * The maps a battle may be played on and the COs a seat may take (docs/MATCHES.md § 4.2, § 13.3).
 * Pure, reasons instead of exceptions, shared by the `match` edge function and `LocalMatches`.
 */

export const MIN_ARMIES = 2;
export const MAX_ARMIES = 4;

/** Whether the map has a real-time limit or a battle satellite: their clock is counted by one device, which the others cannot replay. */
export const needsClock = (m: MapDef): boolean => !!m.satellite || !!m.objectives?.some((o) => o.type === 'timeLimit');

/** A map the server may keep: whatever may be published, with 2 to 4 armies and no objective that needs the device's clock. */
function checkSharedMap(map: unknown): Checked<MapDef> {
  const checked = checkPublish(map);
  if (!checked.ok) return checked;
  const m = checked.value;
  if (m.players.length < MIN_ARMIES || m.players.length > MAX_ARMIES) return { ok: false, reason: 'armies' };
  if (needsClock(m)) return { ok: false, reason: 'clock' };
  return checked;
}

/**
 * A map a server-refereed battle may be played on: `checkSharedMap`, and no army the computer plays
 * (computer armies are postponed there: docs/MATCHES.md § 9, decision 4).
 */
export function checkMatchMap(map: unknown): Checked<MapDef> {
  const checked = checkSharedMap(map);
  if (checked.ok && (checked.value.players.some((p) => p.ai) || checked.value.scriptedTurns?.length)) return { ok: false, reason: 'computer' };
  return checked;
}

/**
 * A map a battle between devices may be played on: as `checkMatchMap` without the computer armies
 * (the seat plan says who the computer plays, whatever the map's `ai` flags). Scripted turns stay
 * refused on a map the server keeps: they script an army the plan may give to a person.
 */
export function checkDevicesMap(map: unknown): Checked<MapDef> {
  const checked = checkSharedMap(map);
  if (checked.ok && checked.value.scriptedTurns?.length) return { ok: false, reason: 'scripted' };
  return checked;
}

/** A seat's CO and tag partner, known to `cos` (a ruleset's, as a ranked game's); null when they are. */
export function checkKnownCos(cos: Ruleset['cos'], co: string | null, tagCo: string | null): string | null {
  return (co !== null && !isKnownCo(cos, co)) || (tagCo !== null && !isKnownCo(cos, tagCo)) ? 'co' : null;
}

/** A seat's CO and tag partner, known to the map's rules; null when they are. */
export function checkSeatCos(map: MapDef, co: string | null, tagCo: string | null): string | null {
  return checkKnownCos(rulesFor(map, map.rules.base).rules.cos, co, tagCo);
}
