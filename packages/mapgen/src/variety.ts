/** How unlike two challenges are, and an order of the stock in which each day differs from the last ones. */
import type { Features } from './types.js';

/** A family does not come back within this many days, a pair of COs within the second. */
const FAMILY_GAP = 3;
const PAIR_GAP = 14;
/** The days a new challenge is compared with, the nearest ones weighing most. */
const MEMORY = 5;

/** A CO as the player knows them, whatever the game. */
const who = (key: string): string => key.split(':')[1] ?? key;
const pairOf = (f: Features): string => f.cos.map(who).sort().join('+');

const OPTIONS = ['economy', 'fog', 'weather', 'silos', 'comTowers', 'airports', 'ports', 'predeployed'] as const;

export function distance(a: Features, b: Features): number {
  let total = (a.family === b.family ? 0 : 4) + (a.base === b.base ? 0 : 2);
  total += Math.abs(a.width * a.height - b.width * b.height) / 60;
  const others = b.cos.map(who);
  total += 1.5 * a.cos.map(who).filter((co) => !others.includes(co)).length;
  for (const option of OPTIONS) if (a[option] !== b[option]) total += 0.5;
  return total;
}

/** Whether `next` may follow the days `before` (latest last), with the gaps cut by `slack`. */
function fitsAfter(next: Features, before: readonly Features[], slack: number): boolean {
  const recent = (days: number) => (days > 0 ? before.slice(-days) : []);
  return recent(FAMILY_GAP - slack).every((f) => f.family !== next.family) && recent(PAIR_GAP - 5 * slack).every((f) => pairOf(f) !== pairOf(next));
}

/** The nearest of the last days, a day further back counting as further apart. */
function freshness(next: Features, before: readonly Features[]): number {
  const days = before.slice(-MEMORY).reverse();
  return Math.min(20, ...days.map((f, age) => distance(next, f) * (1 + age / 2)));
}

/**
 * The stock in the order it should be played, after the days already published (`history`, latest
 * last). Each day takes the freshest challenge allowed, leaning to the families still plentiful so
 * that the last days are not all alike; the gaps only shrink when nothing left respects them.
 */
export function orderByVariety<T extends { features: Features }>(stock: readonly T[], history: readonly Features[] = []): T[] {
  const left = [...stock];
  const days = [...history];
  const out: T[] = [];
  const remaining = new Map<string, number>();
  for (const { features } of left) remaining.set(features.family, (remaining.get(features.family) ?? 0) + 1);
  while (left.length) {
    let allowed: number[] = [];
    for (let slack = 0; !allowed.length; slack++) allowed = left.flatMap((c, i) => (slack > FAMILY_GAP || fitsAfter(c.features, days, slack) ? [i] : []));
    const score = (i: number) => freshness(left[i]!.features, days) + (40 * remaining.get(left[i]!.features.family)!) / left.length;
    const best = allowed.reduce((a, b) => (score(b) > score(a) ? b : a));
    const [chosen] = left.splice(best, 1) as [T];
    remaining.set(chosen.features.family, remaining.get(chosen.features.family)! - 1);
    days.push(chosen.features);
    out.push(chosen);
  }
  return out;
}
