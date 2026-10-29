import { type CoDef, type Unit, type UnitTypeId } from '@awm/engine';
import data from '../../data/ds-profiles.json' with { type: 'json' };

/**
 * The computer player's profile (AiProfile_BuildForPlayer, AiProfile_Build):
 * per unit type the danger limits, the service thresholds and the weights of
 * the standing orders, per CO the power settings. Numbers read from Dual
 * Strike (packages/ai/scripts/ds-profiles.ts, docs/research/ds-ai/build.md § 2).
 *
 * The original draws its random numbers (the limits' roll, a unit's order,
 * the tie-breaks) from the game's generator and the frame counter. Endless
 * Wars has none of that: the limits take the middle of their spread and every
 * per-unit draw is a fixed hash of the unit, so the same game gets the same
 * moves.
 */

type PowerHook = 'firstCheck' | 'always' | 'andy' | 'olaf' | 'sonja' | 'drake' | 'colin' | 'sasha' | 'eagle' | 'hachi' | 'kindle' | 'none';

export interface UnitProfile {
  /** A tile is dangerous from this much direct threat (threatMaxLimit) or summed indirect threat (threatSumLimit). */
  maxLimit: number;
  sumLimit: number;
  /** Fuel percent under which the unit wants supplies (unk_03). */
  fuel: number;
  /** HP under which the unit wants repairs (unk_04). */
  repair: number;
  /** Weights of the standing orders 0-6 (negative first weight: always order 0). */
  orders: number[];
  /** Percent chance that a unit is not kept near home (mods units[1], read against unk_0c_4). */
  stayHome: number;
}

export interface Profile {
  hook: PowerHook;
  /** [pct, roll] alone, [pct, roll] with a tag partner, then [tagChargePct, tagRoll] (AiProfile unk_04..07). */
  power: number[];
  /** AiProfile.unk_08: foot quotas, Mech chance, transport targets, claim cap, search factors... */
  flags: number[];
  units: Partial<Record<UnitTypeId, UnitProfile>>;
}

type Template = (typeof data.templates)[keyof typeof data.templates];

/**
 * AiProfile_Randomise(base, spread, roll). The original rolls once a turn;
 * here the roll is the middle of its range (the base value), or 100 once a
 * power is on (AiProfile_RerollThreatLimits: bolder for the rest of the turn).
 */
function limit([base, spread]: number[], draw: number): number {
  const b = base ?? 0;
  const sp = spread ?? 0;
  return Math.min(255, Math.max(1, b + Math.trunc((sp * draw) / 100) - (sp >> 1)));
}

function build(template: Template, draw: number): Profile {
  const units: Partial<Record<UnitTypeId, UnitProfile>> = {};
  for (const [type, u] of Object.entries(template.units)) {
    const mods: { stayHome: number } | undefined = (data.mods.units as Record<string, { stayHome: number }>)[type];
    units[type as UnitTypeId] = { maxLimit: limit(u.maxLimit, draw), sumLimit: limit(u.sumLimit, draw), fuel: u.fuel, repair: u.repair, orders: u.orders, stayHome: mods?.stayHome ?? 0 };
  }
  return { hook: template.hook as PowerHook, power: template.power, flags: data.mods.flags, units };
}

const cache = new Map<string, Profile>();

/**
 * The profile of a CO (the front CO of a pair); AW1 and AW2 COs take the
 * Dual Strike CO of the same name, others template 0. `powerOn`: a power
 * runs, the danger limits take their top roll.
 */
export function profileFor(co: CoDef | null, powerOn: boolean): Profile {
  const name = co ? co.id.slice(co.id.indexOf(':') + 1) : 'none';
  const key = `${name}|${powerOn}`;
  let p = cache.get(key);
  if (!p) {
    const id = (data.templateOf as Record<string, number>)[name] ?? data.templateOf.none;
    const template = (data.templates as Record<string, Template>)[String(id)] ?? data.templates['0'];
    p = build(template, powerOn ? 100 : 50);
    cache.set(key, p);
  }
  return p;
}

/** Infantry-like defaults for a type the profile lacks (never dangerous, never asks for service). */
const FALLBACK: UnitProfile = { maxLimit: 255, sumLimit: 255, fuel: 0, repair: 0, orders: [-1], stayHome: 0 };

export function unitProfile(p: Profile, type: UnitTypeId): UnitProfile {
  return p.units[type] ?? FALLBACK;
}

/** A fixed draw in 0-99 standing for the original's `Rng_Next() % 100` (no frame counter, no generator). */
export function roll(...keys: number[]): number {
  let h = 0x811c9dc5;
  for (const k of keys) {
    h = Math.imul(h ^ (k & 0xffff), 0x01000193);
    h = Math.imul(h ^ (k >>> 16), 0x01000193);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) % 100;
}

/** Salts that keep the per-unit draws apart. */
const ORDER_DRAW = 1;
const HOME_DRAW = 2;

/**
 * AiBuild_RollOrder: the unit's standing order 0-6, drawn by weight once for
 * the unit's whole life (the original draws it when the unit is bought; maps
 * of the three games carry no order, so placed units draw theirs too).
 */
export function unitOrder(p: Profile, u: Unit): number {
  const w = unitProfile(p, u.type).orders;
  if ((w[0] ?? -1) < 0) return 0;
  const total = w.reduce((sum, x) => sum + Math.max(0, x), 0);
  if (total <= 0) return 0;
  let r = Math.floor((roll(ORDER_DRAW, u.id) * total) / 100);
  for (let i = 0; i < w.length; i++) {
    const wi = Math.max(0, w[i]!);
    if (wi > r) return i;
    r -= wi;
  }
  return 0;
}

/** MapUnit.unk_0c_4 (AiBuild_BuyAtSite): set unless the draw falls under the type's percent. */
export function staysHome(p: Profile, u: Unit): boolean {
  return roll(HOME_DRAW, u.id) >= unitProfile(p, u.type).stayHome;
}
