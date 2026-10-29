import { unitStats, type CoDef, type Ruleset, type Unit, type UnitTypeId } from '@awm/engine';
import data from '../../data/ds-profiles.json' with { type: 'json' };
import { lifeStream } from './random.js';

/**
 * The computer player's profile (AiProfile_BuildForPlayer, AiProfile_Build):
 * per unit type the danger limits, the service thresholds and the weights of
 * the standing orders, per CO the power settings. Numbers read from Dual
 * Strike (packages/ai/scripts/ds-profiles.ts, docs/research/ds-ai/build.md § 2).
 * The draws come from random.ts: the limits' roll once a turn, a unit's
 * order and its search range once for its life.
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
  /** Build permission and weight in percent (mods units[0], AiUnitProfile.unk_00). */
  build: number;
  /** Percent chance that a new armed unit keeps a short search range (mods units[1], unk_05 against unk_0c_4). */
  localChance: number;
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
type Mods = { build: number; stayHome: number };

/** AiProfile_Randomise(base, spread, roll): signed division, clamped to 1-255. */
function limit([base, spread]: number[], draw: number): number {
  const b = base ?? 0;
  const sp = spread ?? 0;
  return Math.min(255, Math.max(1, b + Math.trunc((sp * draw) / 100) - (sp >> 1)));
}

function build(template: Template, draw: number): Profile {
  const units: Partial<Record<UnitTypeId, UnitProfile>> = {};
  for (const [type, u] of Object.entries(template.units)) {
    const mods: Mods | undefined = (data.mods.units as Record<string, Mods>)[type];
    units[type as UnitTypeId] = {
      maxLimit: limit(u.maxLimit, draw), sumLimit: limit(u.sumLimit, draw), fuel: u.fuel, repair: u.repair, orders: u.orders,
      build: mods?.build ?? 0, localChance: mods?.stayHome ?? 0,
    };
  }
  return { hook: template.hook as PowerHook, power: template.power, flags: data.mods.flags, units };
}

const cache = new Map<string, Profile>();

/** AiProfile_Build's roll for the danger limits is Rng_Range(0, 100) of the turn; 100 once a power runs (AiProfile_RerollThreatLimits) or in the back half of a tag turn. */
export const POWER_ROLL = 100;

/**
 * The profile of a CO (the front CO of a pair) for a roll of its danger
 * limits; AW1 and AW2 COs take the Dual Strike CO of the same name, others
 * template 0.
 */
export function profileFor(co: CoDef | null, draw: number): Profile {
  const name = co ? co.id.slice(co.id.indexOf(':') + 1) : 'none';
  const key = `${name}|${draw}`;
  let p = cache.get(key);
  if (!p) {
    const id = (data.templateOf as Record<string, number>)[name] ?? data.templateOf.none;
    const template = (data.templates as Record<string, Template>)[String(id)] ?? data.templates['0'];
    p = build(template, draw);
    cache.set(key, p);
  }
  return p;
}

/** Infantry-like defaults for a type the profile lacks (never dangerous, never asks for service, never built by score). */
const FALLBACK: UnitProfile = { maxLimit: 255, sumLimit: 255, fuel: 0, repair: 0, orders: [-1], build: 0, localChance: 0 };

export function unitProfile(p: Profile, type: UnitTypeId): UnitProfile {
  return p.units[type] ?? FALLBACK;
}

/**
 * AiBuild_RollOrder: the unit's standing order 0-6, drawn by weight with an
 * unsigned remainder kept in a u8; ships and types with a negative first
 * weight get order 0 without a draw. Drawn from the unit's own stream, so a
 * placed unit (the three games' maps carry no order) and a bought one keep
 * theirs for life. The original also leaves out order 6 when an own base is
 * near the HQ and no enemy is: that depends on the board at purchase, which
 * a stateless player cannot see again, so it is not applied.
 */
export function unitOrder(p: Profile, rules: Ruleset, u: Unit, game: number): number {
  const w = unitProfile(p, u.type).orders;
  if ((w[0] ?? -1) < 0 || unitStats(rules, u.type).unitClass === 'navy') return 0;
  const weights = w.map((x) => Math.max(0, x));
  const total = weights.reduce((sum, x) => sum + x, 0);
  if (total <= 0) return 0;
  let r = lifeStream(game, u.id).below(total) & 0xff;
  for (let i = 0; i < weights.length; i++) {
    if (weights[i]! > r) return i;
    r -= weights[i]!;
  }
  return 0;
}

/**
 * MapUnit.unk_0c_4 for an armed unit that is not a foot soldier
 * (AiBuild_BuyAtSite): it searches far unless its roll falls under the
 * type's percent. The original reads the stale roll of the turn's last unit;
 * here it is the second draw of the unit's own stream (the order is the
 * first).
 */
export function rollsFar(p: Profile, u: Unit, game: number): boolean {
  const life = lifeStream(game, u.id);
  life.next();
  return life.roll() >= unitProfile(p, u.type).localChance;
}
