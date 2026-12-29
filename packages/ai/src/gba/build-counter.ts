import type { UnitTypeId } from '@awm/engine';
import { phantom } from '../ds/kinds.js';
import { available, classCount, GBA_TYPES, hasFactory, priceOf, shares, type Market } from './build.js';
import { aiClass, div, isEnemy, rowOf, type Turn } from './context.js';
import { factoryKind } from './factory.js';
import { firepowerScale } from './sectors.js';

/**
 * The counter purchase (AW2 sub_08060AB0 with the threat sub_08062C94; AW1
 * 0x08067188 with 0x080696DC), docs/research/gba-ai/build.md § 2: the enemy
 * type the army's units can least hurt, then the type that hurts it most.
 * The two games differ (AW1 read instruction by instruction in session 55):
 * AW1 scores candidates by the primary weapon only and has no share veto.
 */

type Weapon = 'primary' | 'secondary';

/** The army's firepower on a type's chart values (`firepowerScale`), from a unit of it on the map's first tile. */
type Firepower = (type: UnitTypeId) => (chart: number) => number;

/** Chart damage of `type` on `target` with the army's firepower (sub_08043070; AW1 inlined, no floor of 1). */
function chartDamage(t: Turn, fp: Firepower, type: UnitTypeId, target: UnitTypeId, weapon: Weapon): number {
  const chart = t.rules.units[type]?.[weapon]?.[target] ?? 0;
  if (chart <= 0) return 0;
  const d = fp(type)(chart);
  return t.game === 'aw2' ? Math.max(1, d) : d;
}

/** sub_080430B0: the CO's firepower per type and power state, worked out once. */
function firepowerOf(t: Turn): Firepower {
  const cache = new Map<UnitTypeId, (chart: number) => number>();
  return (type) => {
    let scale = cache.get(type);
    if (!scale) cache.set(type, (scale = firepowerScale(t, phantom(t.s.width, type, 0, t.me))));
    return scale;
  };
}

/** A signed 16-bit value (the threat table is s16, its sums wrap). */
const s16 = (v: number) => (v << 16) >> 16;

/**
 * sub_08062C94: per enemy type, the HP of the enemy units of that type minus,
 * for every type, the HP of the team's units of it times its primary damage
 * on the enemy type. Every unit counts, carried or hidden (the original reads
 * the unit slots, not the map).
 */
function threats(t: Turn, fp: Firepower): Map<UnitTypeId, number> {
  const enemy = new Map<UnitTypeId, number>();
  const team = new Map<UnitTypeId, number>();
  for (const u of t.s.units) {
    const sums = isEnemy(t, u.owner) ? enemy : team;
    sums.set(u.type, (sums.get(u.type) ?? 0) + u.hp);
  }
  const out = new Map<UnitTypeId, number>();
  for (const e of GBA_TYPES) {
    let v = s16(enemy.get(e) ?? 0);
    if (v !== 0) for (const type of GBA_TYPES) v = s16(v - (team.get(type) ?? 0) * chartDamage(t, fp, type, e, 'primary'));
    out.set(e, v);
  }
  return out;
}

/**
 * The candidates against enemy type `e`: weighted types whose damage (AW2 the
 * better weapon, AW1 the primary) reaches `minDamage`; AW2 strikes out the
 * types already over 1.5 × their weight in share.
 */
function candidates(m: Market, e: UnitTypeId, minDamage: number, fp: Firepower): Map<UnitTypeId, number> {
  const { t } = m;
  const out = new Map<UnitTypeId, number>();
  for (const type of GBA_TYPES) {
    if (rowOf(t, type).buyWeight === 0) continue;
    const primary = chartDamage(t, fp, type, e, 'primary');
    // AW2 compares the stored byte; AW1 compares first, then stores the byte.
    const raw = t.game === 'aw2' ? Math.max(primary, chartDamage(t, fp, type, e, 'secondary')) & 0xff : primary;
    const d = raw & 0xff;
    if (raw >= minDamage && d > 0) out.set(type, d);
  }
  if (t.game === 'aw2') {
    const share = shares(m);
    for (const type of GBA_TYPES) {
      const weight = rowOf(t, type).buyWeight;
      if (weight + (weight >> 1) < share.get(type)!) out.delete(type);
    }
  }
  return out;
}

/**
 * The loop of sub_08060AB0: the enemy type with the highest positive threat
 * (the first wins), then its candidates by damage (the first wins): one with
 * no free factory or too dear is skipped; an indirect one when the army's
 * indirect share exceeds `[0x21]`, or one costing more than `[0x23]` % of the
 * funds, gives up on that enemy type. The running maximum is not reset
 * between enemy types: after giving up on one, the next must out-threat the
 * last candidate's damage (r7 / AW1 r8 carried over).
 */
export function counterPurchase(m: Market): UnitTypeId | null {
  const { t } = m;
  const fp = firepowerOf(t);
  const indirectShare = m.own.length === 0 ? 100 : div(classCount(m, 'indirect') * 100, m.own.length);
  const threat = threats(t, fp);
  let max = 0;
  for (;;) {
    let e: UnitTypeId | null = null;
    for (const type of GBA_TYPES) {
      if (max < threat.get(type)!) {
        max = threat.get(type)!;
        e = type;
      }
    }
    if (!e) return null;
    const pool = candidates(m, e, max > 100 ? 40 : Math.trunc(max / 3) & 0xff, fp);
    for (;;) {
      max = 0;
      let pick: UnitTypeId | null = null;
      for (const [type, d] of pool) {
        if (max < d) {
          max = d;
          pick = type;
        }
      }
      if (!pick) break;
      pool.delete(pick);
      if (!available(m, pick) || !hasFactory(m, factoryKind(t.rules, pick)) || priceOf(m, pick) > m.funds) continue;
      const price = priceOf(m, pick);
      if ((aiClass(t.rules, pick) === 'indirect' && indirectShare > t.profile.indirectShareMax) || div(price * 100, m.funds) > t.profile.counterMoneyMax) break;
      return pick;
    }
    threat.set(e, 0);
  }
}
