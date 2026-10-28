import type { CoBlock, CoDef, StatRow, StatRowKey } from './co.js';
import { MOVE_TYPES, TERRAINS, UNIT_TYPES, type MoveType, type TerrainId, type UnitTypeId } from './ids.js';
import { cloneData, type ChartRow, type MoveCostRow, type Ruleset, type UnitStats } from './rules.js';

/**
 * Custom rules: a map creator starts from the exact rules of a game (the
 * map's base and unit choices) and overrides any value. Every field is
 * optional; what is absent keeps the exact game's value. The same object is
 * what the editor writes, what the server validates, and what the player's
 * "rules of this map" screen lists (describeCustomRules).
 */

export interface GeneralRules {
  /** Maximum good luck bonus in percent for every unit (replaces the COs' luck). 0: no luck. */
  luck?: number;
  /** Capture points of a property (20 in the three games). */
  capturePoints?: number;
  /** Shown HP repaired each day on an owned property (2 in the three games). */
  repairHp?: number;
  /** Whether CO Powers and Super CO Powers can be used. */
  powers?: boolean;
  /** Power meter gain in percent (100: as in the game). */
  powerChargePercent?: number;
}

export type ResolvedGeneral = Required<Omit<GeneralRules, 'luck'>> & Pick<GeneralRules, 'luck'>;

export interface UnitOverride {
  cost?: number;
  move?: number;
  moveType?: MoveType;
  vision?: number;
  fuel?: number;
  fuelPerDay?: number;
  ammo?: number;
  minRange?: number;
  maxRange?: number;
  /** Transport capacity (only for units that carry). */
  capacity?: number;
  /** Whether the unit can capture properties. */
  captures?: boolean;
  /** Damage chart changes of the primary / secondary weapon, by target. 0: cannot hit. */
  primary?: ChartRow;
  secondary?: ChartRow;
}

export interface TerrainOverride {
  defenseStars?: number;
  /** Funds per turn the owner earns (properties only). */
  income?: number;
}

export interface CoBlockOverride {
  stats?: Partial<Record<StatRowKey, StatRow>>;
  goodLuck?: number;
  badLuck?: number;
  vision?: number;
  repair?: number;
  counter?: number;
  costPercent?: number;
  captureRate?: number;
  towerFirepower?: number;
  towerDefense?: number;
}

export interface CoOverride {
  powerStars?: number;
  superStars?: number;
  /** [day-to-day, CO Power, Super CO Power] */
  blocks?: [CoBlockOverride?, CoBlockOverride?, CoBlockOverride?];
}

export interface CustomRules {
  general?: GeneralRules;
  units?: Partial<Record<UnitTypeId, UnitOverride>>;
  terrains?: Partial<Record<TerrainId, TerrainOverride>>;
  /** Movement cost changes per move type and terrain, in every weather. -1: impassable. */
  moveCosts?: Partial<Record<MoveType, MoveCostRow>>;
  /** Keyed like Ruleset.cos ("awds:sami"). */
  cos?: Record<string, CoOverride>;
}

/** General rules of the exact games. Luck is absent: each CO's own luck applies. */
export const DEFAULT_GENERAL: ResolvedGeneral = {
  capturePoints: 20,
  repairHp: 2,
  powers: true,
  powerChargePercent: 100,
};

/** Allowed ranges, shared by the editor's controls and the server's validation. */
export const LIMITS = {
  general: {
    luck: [0, 100],
    capturePoints: [1, 99],
    repairHp: [0, 10],
    powerChargePercent: [0, 1000],
  },
  unit: {
    cost: [0, 999990],
    move: [0, 15],
    vision: [0, 15],
    fuel: [1, 99],
    fuelPerDay: [0, 99],
    ammo: [0, 99],
    minRange: [0, 15],
    maxRange: [0, 15],
    capacity: [0, 4],
  },
  chart: [0, 255],
  terrain: { defenseStars: [0, 10], income: [0, 99990] },
  moveCost: [-1, 15],
  co: {
    stars: [0, 20],
    stat: [-100, 400],
    goodLuck: [1, 200],
    badLuck: [0, 200],
    vision: [-5, 10],
    repair: [-2, 10],
    counter: [-100, 400],
    costPercent: [-100, 400],
    captureRate: [-100, 1900],
    towerFirepower: [-50, 100],
    towerDefense: [-50, 100],
  },
} as const;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Every problem in a custom rules object (empty when valid). Never trust an uploaded map without it. */
export function validateCustomRules(c: CustomRules, cos: Record<string, CoDef> = {}): string[] {
  const errors: string[] = [];
  const range = (path: string, v: unknown, [lo, hi]: readonly [number, number]) => {
    if (!isInt(v) || v < lo || v > hi) errors.push(`${path} must be an integer from ${lo} to ${hi}`);
  };
  const keys = (path: string, obj: object | undefined, allowed: readonly string[]) => {
    for (const k of Object.keys(obj ?? {})) if (!allowed.includes(k)) errors.push(`${path}.${k} is not a known field`);
  };
  keys('custom', c, ['general', 'units', 'terrains', 'moveCosts', 'cos']);
  const g = c.general ?? {};
  keys('general', g, [...Object.keys(DEFAULT_GENERAL), 'luck']);
  for (const [k, lim] of Object.entries(LIMITS.general)) {
    const v = g[k as keyof GeneralRules];
    if (v !== undefined) range(`general.${k}`, v, lim);
  }
  if (g.powers !== undefined && typeof g.powers !== 'boolean') errors.push('general.powers must be true or false');

  keys('units', c.units, UNIT_TYPES);
  for (const [type, o] of Object.entries(c.units ?? {}) as [UnitTypeId, UnitOverride | null][]) {
    // JSON null would make the field reads below throw instead of reporting the problem.
    if (o === null) {
      errors.push(`units.${type} must be an object`);
      continue;
    }
    keys(`units.${type}`, o, [...Object.keys(LIMITS.unit), 'moveType', 'captures', 'primary', 'secondary']);
    for (const [k, lim] of Object.entries(LIMITS.unit)) {
      const v = o[k as keyof UnitOverride];
      if (v !== undefined) range(`units.${type}.${k}`, v, lim);
    }
    if (o.moveType !== undefined && !MOVE_TYPES.includes(o.moveType)) errors.push(`units.${type}.moveType is not a move type`);
    if (o.captures !== undefined && typeof o.captures !== 'boolean') errors.push(`units.${type}.captures must be true or false`);
    for (const w of ['primary', 'secondary'] as const) {
      keys(`units.${type}.${w}`, o[w], [...UNIT_TYPES, 'subDived', 'stealthHidden', 'tile', 'structure', 'weakPoint']);
      for (const [t, v] of Object.entries(o[w] ?? {})) range(`units.${type}.${w}.${t}`, v, LIMITS.chart);
    }
  }
  keys('terrains', c.terrains, TERRAINS);
  for (const [t, o] of Object.entries(c.terrains ?? {})) {
    keys(`terrains.${t}`, o, Object.keys(LIMITS.terrain));
    for (const [k, lim] of Object.entries(LIMITS.terrain)) {
      const v = o?.[k as keyof TerrainOverride];
      if (v !== undefined) range(`terrains.${t}.${k}`, v, lim);
    }
  }
  keys('moveCosts', c.moveCosts, MOVE_TYPES);
  for (const [m, row] of Object.entries(c.moveCosts ?? {})) {
    keys(`moveCosts.${m}`, row, TERRAINS);
    for (const [t, v] of Object.entries(row ?? {})) {
      range(`moveCosts.${m}.${t}`, v, LIMITS.moveCost);
      if (v === 0) errors.push(`moveCosts.${m}.${t} cannot be 0 (use -1 for impassable)`);
    }
  }
  for (const [id, o] of Object.entries(c.cos ?? {}) as [string, CoOverride | null][]) {
    if (Object.keys(cos).length && !cos[id]) errors.push(`cos.${id} is not a known CO`);
    if (o === null) {
      errors.push(`cos.${id} must be an object`);
      continue;
    }
    keys(`cos.${id}`, o, ['powerStars', 'superStars', 'blocks']);
    if (o.powerStars !== undefined) range(`cos.${id}.powerStars`, o.powerStars, LIMITS.co.stars);
    if (o.superStars !== undefined) range(`cos.${id}.superStars`, o.superStars, LIMITS.co.stars);
    if (o.blocks !== undefined && (!Array.isArray(o.blocks) || o.blocks.length > 3)) errors.push(`cos.${id}.blocks must have up to 3 entries`);
    (o.blocks ?? []).forEach((b, i) => {
      if (!b) return;
      const path = `cos.${id}.blocks.${i}`;
      keys(path, b, ['stats', ...Object.keys(LIMITS.co).filter((k) => k !== 'stars' && k !== 'stat')]);
      for (const [k, lim] of Object.entries(LIMITS.co)) {
        if (k === 'stars' || k === 'stat') continue;
        const v = b[k as keyof CoBlockOverride];
        if (v !== undefined) range(`${path}.${k}`, v, lim);
      }
      for (const [row, stat] of Object.entries(b.stats ?? {})) {
        keys(`${path}.stats.${row}`, stat, ['firepower', 'defense', 'move', 'range']);
        for (const [k, v] of Object.entries(stat ?? {})) range(`${path}.stats.${row}.${k}`, v, LIMITS.co.stat);
      }
    });
  }
  return errors;
}

/** Applies a custom rules object to an exact ruleset (returns a new ruleset). */
export function applyCustomRules(base: Ruleset, c: CustomRules): Ruleset {
  const r: Ruleset = cloneData(base);
  r.general = { ...r.general, ...c.general };
  for (const [type, o] of Object.entries(c.units ?? {}) as [UnitTypeId, UnitOverride][]) {
    const u = r.units[type];
    if (!u) continue;
    const { primary, secondary, capacity, ...stats } = o;
    Object.assign(u, stats);
    if (capacity !== undefined && u.carries) u.carries.capacity = capacity;
    if (primary) u.primary = { ...u.primary, ...primary };
    if (secondary) u.secondary = { ...u.secondary, ...secondary };
  }
  for (const [t, o] of Object.entries(c.terrains ?? {}) as [TerrainId, TerrainOverride][]) {
    r.terrains[t] = { ...(r.terrains[t] ?? { defenseStars: 0 }), ...o };
  }
  for (const [m, row] of Object.entries(c.moveCosts ?? {}) as [MoveType, MoveCostRow][]) {
    for (const chart of Object.values(r.moveCharts)) {
      if (chart) chart[m] = { ...chart[m], ...row };
    }
  }
  for (const [id, o] of Object.entries(c.cos ?? {})) {
    const co = r.cos[id];
    if (!co) continue;
    if (o.powerStars !== undefined) {
      co.powerStars = o.powerStars;
      // An AW1 CO's cost in funds gives way to the stars the creator chose.
      delete co.powerCharge;
    }
    if (o.superStars !== undefined) co.superStars = o.superStars;
    (o.blocks ?? []).forEach((b, i) => {
      if (!b) return;
      const block: CoBlock = co.blocks[i as 0 | 1 | 2];
      const { stats, ...fields } = b;
      Object.assign(block, fields);
      if (stats) {
        block.stats ??= {};
        for (const [row, stat] of Object.entries(stats) as [StatRowKey, StatRow][]) {
          block.stats[row] = { ...block.stats[row], ...stat };
        }
      }
    });
  }
  r.custom = true;
  return r;
}

/** One rule a custom map changes, for the "rules of this map" screen. Labels come from the UI's language files. */
export interface RuleChange {
  section: 'general' | 'unit' | 'damage' | 'terrain' | 'move' | 'co';
  /** Unit type, terrain, move type or CO the change is about. */
  subject: string;
  /** Field (e.g. "cost", "primary.tank", "blocks.1.stats.foot.firepower"). */
  field: string;
  from: number | boolean | string | null;
  to: number | boolean | string | null;
}

/** Lists what a custom rules object actually changes compared with the exact ruleset. */
export function describeCustomRules(base: Ruleset, c: CustomRules): RuleChange[] {
  const out: RuleChange[] = [];
  const push = (section: RuleChange['section'], subject: string, field: string, from: unknown, to: unknown) => {
    const f = (from ?? null) as RuleChange['from'];
    if (f !== to) out.push({ section, subject, field, from: f, to: to as RuleChange['to'] });
  };
  for (const [k, v] of Object.entries(c.general ?? {})) push('general', 'game', k, base.general[k as keyof GeneralRules], v);
  for (const [type, o] of Object.entries(c.units ?? {}) as [UnitTypeId, UnitOverride][]) {
    const u = base.units[type];
    if (!u) continue;
    for (const [k, v] of Object.entries(o)) {
      if (k === 'primary' || k === 'secondary') {
        for (const [t, d] of Object.entries(v as ChartRow)) push('damage', type, `${k}.${t}`, u[k]?.[t as keyof ChartRow] ?? 0, d);
      } else if (k === 'capacity') {
        push('unit', type, k, u.carries?.capacity, v);
      } else {
        push('unit', type, k, u[k as keyof UnitStats], v);
      }
    }
  }
  for (const [t, o] of Object.entries(c.terrains ?? {}) as [TerrainId, TerrainOverride][]) {
    for (const [k, v] of Object.entries(o)) push('terrain', t, k, base.terrains[t]?.[k as keyof TerrainOverride], v);
  }
  for (const [m, row] of Object.entries(c.moveCosts ?? {}) as [MoveType, MoveCostRow][]) {
    for (const [t, v] of Object.entries(row)) push('move', m, t, base.moveCharts.default?.[m]?.[t as TerrainId] ?? -1, v);
  }
  for (const [id, o] of Object.entries(c.cos ?? {})) {
    const co = base.cos[id];
    if (!co) continue;
    if (o.powerStars !== undefined) push('co', id, 'powerStars', co.powerStars, o.powerStars);
    if (o.superStars !== undefined) push('co', id, 'superStars', co.superStars, o.superStars);
    (o.blocks ?? []).forEach((b, i) => {
      if (!b) return;
      const block = co.blocks[i as 0 | 1 | 2];
      for (const [k, v] of Object.entries(b)) {
        if (k !== 'stats') {
          push('co', id, `blocks.${i}.${k}`, block[k as keyof CoBlock], v);
          continue;
        }
        for (const [row, stat] of Object.entries(v as Record<string, StatRow>)) {
          for (const [sk, sv] of Object.entries(stat)) {
            push('co', id, `blocks.${i}.stats.${row}.${sk}`, block.stats?.[row as StatRowKey]?.[sk as keyof StatRow] ?? 0, sv);
          }
        }
      }
    });
  }
  return out;
}
