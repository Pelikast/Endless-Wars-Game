import { fixesBug, playerAt, unitCost, unitStats, type Action, type Unit, type UnitTypeId } from '@awm/engine';
import { DS_TYPES } from '../ds/kinds.js';
import { buildStream, type DsRng } from '../ds/random.js';
import { counterPurchase } from './build-counter.js';
import { aiClass, div, holdings, isEnemy, rowOf, searchClass, type Turn } from './context.js';
import { chooseFactory, factoryKind, freeFactories, type Factory, type FactoryKind } from './factory.js';
import { modeOf } from './profile.js';

/**
 * The GBA computer player's purchases (state 5, sub_080606D0; AW1
 * 0x08066E70), docs/research/gba-ai/build.md: one attempt per free factory,
 * each recounting the army and running the steps in order (soldier,
 * transports, counter purchase, Sub, composition) until one names a type,
 * then building it when the army can pay (sub_080610D0). Endless Wars asks for
 * one action at a time: each call runs the attempts on the current state and
 * returns the first build.
 */

/** Unit types 1-24 of the GBA games (Dual Strike numbering): the order of every "first wins". */
export const GBA_TYPES: readonly UnitTypeId[] = DS_TYPES.slice(0, 24);
/** A share struck out or without weight (0xFF in gUnknown_03004640). */
const NO_SHARE = 0xff;
/** At most 64 units per army: the build needs `units <= 0x3F`. */
const MAX_UNITS = 64;
/**
 * The neutral army's holdings as the soldier cap reads them: sub_08061DA8(0) (AW1 0x080687C4) adds 1 to the counters
 * +0x0C..+0x0F of army record 0, which neither game ever fills (the emulator reads 0, 0, 0, 0 on Ring Islands and The
 * Trident beside 39 and 29 neutral properties at +0x10 or +0x11), so the neutral properties of the map never count,
 * unless the game has this bug fixed (`neutralCap`): then they are counted as an army's own.
 */
const NEUTRAL_HOLDINGS = 1;

/** One purchase attempt's view of the army (sub_08060718's recount). */
export interface Market {
  t: Turn;
  funds: number;
  /** Every unit of the army, carried ones included (its 64 slots). */
  own: Unit[];
  factories: Factory[];
}

/** A type the rules know and allow; the original's records may weigh types the game lacks. */
export const available = (m: Market, type: UnitTypeId) => !!m.t.rules.units[type] && !(m.t.rules.choice.bannedUnits ?? []).includes(type);
export const priceOf = (m: Market, type: UnitTypeId) => unitCost(m.t.s, m.t.rules, m.t.me, type);
/** sub_08060ED4: free factories of a class. */
export const hasFactory = (m: Market, kind: FactoryKind) => m.factories.some((f) => f.kind === kind);
/** sub_08057FA8: the army's units of a type. */
const countOf = (m: Market, type: UnitTypeId) => m.own.filter((u) => u.type === type).length;
/** sub_08057F00: the army's units of an AI class. */
export const classCount = (m: Market, cls: ReturnType<typeof aiClass>) => m.own.filter((u) => aiClass(m.t.rules, u.type) === cls).length;

/** sub_08060D78: no Mech up to day 3, then `day × profile[0x03]` %, at most 80. */
function mechChance(t: Turn): number {
  return t.s.day <= 3 ? 0 : Math.min(80, t.s.day * t.profile.mechPerDay);
}

/**
 * sub_08060894 (needs a free base): no soldier once the army has
 * `profile[0x00]` soldiers, more than `[0x02]` % of its units and more than
 * `[0x01]` % of the neutral holdings (1 in the games); else Mech when `rand % 100 < mech`.
 */
function soldier(m: Market, mech: number, rng: DsRng): UnitTypeId | null {
  const { profile } = m.t;
  if (!hasFactory(m, 'base')) return null;
  const soldiers = classCount(m, 'foot');
  const neutral = fixesBug(m.t.s, 'neutralCap') ? holdings(m.t, null) : NEUTRAL_HOLDINGS;
  if (soldiers >= profile.minSoldiers && div(soldiers * 100, m.own.length) > profile.soldierShare && div(soldiers * 100, neutral) > profile.soldiersPerFreeProperty) return null;
  return rng.below(100) < mech ? 'mech' : 'infantry';
}

/** `n × 100 / of`, 100 when `of` is 0 (sub_0806096C, sub_080609B8, sub_08060A20). */
const ratio = (n: number, of: number) => (of === 0 ? 100 : Math.trunc((n * 100) / of));

/**
 * The Lander ratio's ceiling: `profile[0x07]` halved in AW2 (sub_08060A20: `ldrb [0x07]; lsrs #1; cmp`), whole in
 * AW1 (0x080670FC: `ldrb [0x07]; cmp`, no shift).
 */
const landerQuota = (t: Turn) => (t.game === 'aw1' ? t.profile.landerQuota : t.profile.landerQuota >> 1);

/**
 * sub_08060930 (AW1 0x0806700C), each sub-step overwriting the previous:
 * T-Copter (an airport on the map), APC, Lander (a port on the map, more land
 * units than `[0x22]`), each under its quota of the soldiers (landers: of the
 * land units, see `landerQuota`).
 */
function transport(m: Market): UnitTypeId | null {
  const { profile, mix } = m.t;
  const soldiers = classCount(m, 'foot');
  let pick: UnitTypeId | null = null;
  if (mix & 1 && hasFactory(m, 'airport') && ratio(countOf(m, 'tCopter'), soldiers) < profile.tCopterQuota) pick = 'tCopter';
  if (hasFactory(m, 'base') && ratio(countOf(m, 'apc'), soldiers) < (mix & 1 ? profile.apcQuotaAirport : profile.apcQuota)) pick = 'apc';
  if (mix & 2 && hasFactory(m, 'port')) {
    // The land units are every unit whose move-class bits & 7 are set (foot, tires, treads), soldiers included, in both
    // games: AW2 sub_08057F54(7) tests `gUnknown_085D5ABC[type]+0x1A`, AW1 0x0805F01C(7) `+0x14` of its 0x70-byte rows
    // (0x08282FCC); both are exactly what `searchClass` calls 'land'. The `mix & 2` gate is the same in both (AW1 0x0806702A).
    const land = m.own.filter((u) => searchClass(unitStats(m.t.rules, u.type)) === 'land').length;
    if (land > profile.landerMinLandUnits && ratio(countOf(m, 'lander'), land) < landerQuota(m.t)) pick = 'lander';
  }
  return pick;
}

/** sub_08060A7C: a Sub when the enemies' Battleships outnumber the army's Subs and a port is free. */
function sub(m: Market): UnitTypeId | null {
  const { t } = m;
  const battleships = t.s.units.filter((u) => u.type === 'battleship' && isEnemy(t, u.owner)).length;
  return battleships > countOf(m, 'sub') && hasFactory(m, 'port') ? 'sub' : null;
}

/** sub_08060F00: each type's share of the army against its purchase weight, `count × 1000 / units × 10 / weight` (0xFF without weight). */
export function shares(m: Market): Map<UnitTypeId, number> {
  const out = new Map<UnitTypeId, number>();
  for (const type of GBA_TYPES) {
    const weight = rowOf(m.t, type).buyWeight;
    out.set(type, weight === 0 ? NO_SHARE : Math.trunc((div(countOf(m, type) * 1000, m.own.length) * 10) / weight));
  }
  return out;
}

/**
 * sub_08060D4C: the lowest share after the vetoes of sub_08060F74 (no free
 * factory, unaffordable and, in AW2 alone, Missiles and Fighter without an
 * airport the team does not own; AW1's ExcludeUnbuildableAiUnitTypes
 * 0x080677F8 has the first two only), nothing over `[0x08]`; ties → the
 * larger weight (the first such type).
 */
function composition(m: Market): UnitTypeId | null {
  const { t } = m;
  const share = shares(m);
  const airVeto = t.game === 'aw2' && !t.s.tiles.some((tile) => tile.terrain === 'airport' && (tile.owner === null || isEnemy(t, tile.owner)));
  for (const type of GBA_TYPES) {
    const vetoed = !available(m, type) || !hasFactory(m, factoryKind(t.rules, type)) || priceOf(m, type) > Math.min(m.funds, t.options.maxBuyCost ?? Infinity);
    if (vetoed || (airVeto && (type === 'missiles' || type === 'fighter'))) share.set(type, NO_SHARE);
  }
  let low = NO_SHARE;
  let best: UnitTypeId | null = null;
  for (const type of GBA_TYPES) {
    if (share.get(type)! < low) {
      low = share.get(type)!;
      best = type;
    }
  }
  if (low > t.profile.compositionMax) return null;
  const ties = GBA_TYPES.filter((type) => share.get(type) === low);
  if (ties.length <= 1) return ties[0] ?? null;
  let weight = 0;
  for (const type of ties) {
    if (rowOf(t, type).buyWeight > weight) {
      weight = rowOf(t, type).buyWeight;
      best = type;
    }
  }
  return best;
}

/** sub_080610D0: when the army can pay and has fewer than 64 units, the mode, then the factory. */
function build(m: Market, type: UnitTypeId): Action | null {
  const { t } = m;
  if (!available(m, type) || priceOf(m, type) > m.funds || m.own.length >= MAX_UNITS) return null;
  const site = chooseFactory(t, type, modeOf(t, { id: t.s.nextUnitId, type }), m.factories);
  return site ? { type: 'build', x: site.idx % t.s.width, y: Math.floor(site.idx / t.s.width), unitType: type } : null;
}

/**
 * The turn's next purchase, or null when every attempt is spent. RunAiProduction 0x08066E70 makes one attempt per
 * factory free as the phase starts: AW1 keeps the attempts left between its decisions.
 */
export function gbaPurchase(t: Turn): Action | null {
  const factories = freeFactories(t);
  const rng = buildStream(t.seed, t.s.stats.unitsBuilt[t.me] ?? 0);
  const mech = mechChance(t);
  for (let left = t.buysLeft ?? factories.length; left > 0; left--) {
    const m: Market = { t, funds: playerAt(t.s, t.me).funds, own: t.s.units.filter((u) => u.owner === t.me), factories };
    // Plain purchases (Easy, level-options.ts): the soldiers and the composition only.
    const type = soldier(m, mech, rng) ?? (t.options.plainBuys ? null : transport(m) ?? counterPurchase(m) ?? sub(m)) ?? composition(m);
    const action = type ? build(m, type) : null;
    if (action) {
      t.buysLeft = left - 1;
      return action;
    }
  }
  return null;
}
