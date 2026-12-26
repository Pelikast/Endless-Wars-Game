/**
 * The stock of challenges of the day: what a list of maps becomes before it is sent to the server
 * (`scripts/daily-stock.ts`), one map a day in the order given.
 */
import type { MapDef } from '@awm/engine';
import { addDays, checkChallenge } from './daily.js';

export interface StockEntry {
  day: string;
  map: MapDef;
}

/** `refused`: every map that cannot be a challenge, by its index in the list; nothing may be sent then. */
export interface StockPlan {
  add: StockEntry[];
  /** Days of the list the server already holds: theirs are never replaced. */
  kept: string[];
  refused: { index: number; reason: string }[];
}

/**
 * Map `i` of the list is the challenge of `first` + `i` days. A day already stocked keeps its map and the
 * list's one for it is left out, so that sending the same list again after a failure adds only what is missing.
 */
export function planStock(maps: readonly unknown[], first: string, taken: ReadonlySet<string> = new Set()): StockPlan {
  const plan: StockPlan = { add: [], kept: [], refused: [] };
  maps.forEach((raw, index) => {
    const checked = checkChallenge(raw);
    if (!checked.ok) {
      plan.refused.push({ index, reason: checked.detail ? `${checked.reason} (${checked.detail})` : checked.reason });
      return;
    }
    const day = addDays(first, index);
    if (taken.has(day)) plan.kept.push(day);
    else plan.add.push({ day, map: checked.value });
  });
  return plan;
}

/** What is left of the stock on `today`: days after it that have a challenge, the last day, and the first day missing from `today` on. */
export function stockStatus(days: readonly string[], today: string): { left: number; last: string | null; missing: string } {
  const stocked = new Set(days);
  const ahead = [...stocked].filter((d) => d > today).sort();
  let missing = today;
  while (stocked.has(missing)) missing = addDays(missing, 1);
  return { left: ahead.length, last: ahead.at(-1) ?? (stocked.has(today) ? today : null), missing };
}
