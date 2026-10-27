import { LIMITS, MOVE_TYPES, type CustomRules, type Ruleset, type TerrainId } from '@awm/engine';

/**
 * Editing a map's custom rules field by field. A field is a path into
 * `CustomRules` ("units.tank.cost", "general.luck", "cos.awds:sami.blocks.0.goodLuck").
 * Setting a field back to the exact game's value removes it, so the custom
 * object only ever holds real changes (what describeCustomRules lists).
 */

export type RuleValue = number | boolean | string | null;
export type FieldKind = 'number' | 'bool' | 'moveType';

export interface FieldDef {
  key: string;
  kind: FieldKind;
  limits?: readonly [number, number];
}

export const GENERAL_FIELDS: FieldDef[] = [
  { key: 'luck', kind: 'number', limits: LIMITS.general.luck },
  { key: 'capturePoints', kind: 'number', limits: LIMITS.general.capturePoints },
  { key: 'repairHp', kind: 'number', limits: LIMITS.general.repairHp },
  { key: 'powers', kind: 'bool' },
  { key: 'powerChargePercent', kind: 'number', limits: LIMITS.general.powerChargePercent },
];

export const UNIT_FIELDS: FieldDef[] = [
  { key: 'cost', kind: 'number', limits: LIMITS.unit.cost },
  { key: 'move', kind: 'number', limits: LIMITS.unit.move },
  { key: 'moveType', kind: 'moveType' },
  { key: 'vision', kind: 'number', limits: LIMITS.unit.vision },
  { key: 'fuel', kind: 'number', limits: LIMITS.unit.fuel },
  { key: 'fuelPerDay', kind: 'number', limits: LIMITS.unit.fuelPerDay },
  { key: 'ammo', kind: 'number', limits: LIMITS.unit.ammo },
  { key: 'minRange', kind: 'number', limits: LIMITS.unit.minRange },
  { key: 'maxRange', kind: 'number', limits: LIMITS.unit.maxRange },
  { key: 'capacity', kind: 'number', limits: LIMITS.unit.capacity },
  { key: 'captures', kind: 'bool' },
];

export const TERRAIN_FIELDS: FieldDef[] = [
  { key: 'defenseStars', kind: 'number', limits: LIMITS.terrain.defenseStars },
  { key: 'income', kind: 'number', limits: LIMITS.terrain.income },
];

export const CO_FIELDS: FieldDef[] = [
  { key: 'powerStars', kind: 'number', limits: LIMITS.co.stars },
  { key: 'superStars', kind: 'number', limits: LIMITS.co.stars },
];

/** Fields of one CO block (day-to-day, CO Power, Super CO Power). `stats.all.*` is the bonus to every unit. */
export const CO_BLOCK_FIELDS: FieldDef[] = [
  { key: 'stats.all.firepower', kind: 'number', limits: LIMITS.co.stat },
  { key: 'stats.all.defense', kind: 'number', limits: LIMITS.co.stat },
  { key: 'goodLuck', kind: 'number', limits: LIMITS.co.goodLuck },
  { key: 'badLuck', kind: 'number', limits: LIMITS.co.badLuck },
  { key: 'counter', kind: 'number', limits: LIMITS.co.counter },
  { key: 'costPercent', kind: 'number', limits: LIMITS.co.costPercent },
  { key: 'captureRate', kind: 'number', limits: LIMITS.co.captureRate },
  { key: 'vision', kind: 'number', limits: LIMITS.co.vision },
  { key: 'repair', kind: 'number', limits: LIMITS.co.repair },
  { key: 'towerFirepower', kind: 'number', limits: LIMITS.co.towerFirepower },
];

/** Simple ready-made changes offered first. */
export const PRESETS: Record<'noLuck' | 'fastCapture' | 'noPowers', [string, RuleValue][]> = {
  noLuck: [['general.luck', 0]],
  fastCapture: [['general.capturePoints', 10]],
  noPowers: [['general.powers', false]],
};
export type Preset = keyof typeof PRESETS;

/** Splits a field path; CO keys keep their colon ("cos.awds:sami.powerStars"). */
const parts = (path: string) => path.split('.');

/** The exact game's value of a field (null: none, e.g. luck left to each CO). */
export function exactValue(exact: Ruleset, path: string): RuleValue {
  const p = parts(path);
  switch (p[0]) {
    case 'general':
      return (exact.general as unknown as Record<string, RuleValue>)[p[1]!] ?? null;
    case 'units': {
      const u = exact.units[p[1] as keyof Ruleset['units']];
      if (!u) return null;
      if (p[2] === 'primary' || p[2] === 'secondary') return u[p[2]]?.[p[3] as keyof NonNullable<typeof u.primary>] ?? 0;
      if (p[2] === 'capacity') return u.carries?.capacity ?? null;
      if (p[2] === 'captures') return u.captures ?? false;
      return ((u as unknown as Record<string, RuleValue>)[p[2]!] ?? null) as RuleValue;
    }
    case 'terrains': {
      const tr = exact.terrains[p[1] as TerrainId];
      // Absent income: the map's funds per property.
      if (p[2] === 'income') return tr?.income ?? null;
      return tr?.defenseStars ?? 0;
    }
    case 'moveCosts':
      return exact.moveCharts.default?.[p[1] as (typeof MOVE_TYPES)[number]]?.[p[2] as TerrainId] ?? -1;
    case 'cos': {
      const co = exact.cos[p[1]!];
      if (!co) return null;
      if (p[2] !== 'blocks') return (co as unknown as Record<string, RuleValue>)[p[2]!] ?? null;
      let v: unknown = co.blocks[Number(p[3]) as 0 | 1 | 2];
      for (const k of p.slice(4)) v = (v as Record<string, unknown> | undefined)?.[k];
      return (v as RuleValue | undefined) ?? (p[4] === 'goodLuck' ? 10 : 0);
    }
  }
  return null;
}

/** The custom value of a field, undefined when the map keeps the exact value. */
export function customValue(custom: CustomRules | undefined, path: string): RuleValue | undefined {
  let v: unknown = custom;
  for (const k of parts(path)) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  return v as RuleValue | undefined;
}

export function fieldValue(custom: CustomRules | undefined, exact: Ruleset, path: string): RuleValue {
  const v = customValue(custom, path);
  return v === undefined ? exactValue(exact, path) : v;
}

export const isChanged = (custom: CustomRules | undefined, path: string) => customValue(custom, path) !== undefined;

function prune(obj: Record<string, unknown> | unknown[]): boolean {
  for (const k of Object.keys(obj)) {
    const v = (obj as Record<string, unknown>)[k];
    if (v && typeof v === 'object' && prune(v as Record<string, unknown>)) delete (obj as Record<string, unknown>)[k];
  }
  if (Array.isArray(obj)) {
    while (obj.length && (obj[obj.length - 1] === undefined || obj[obj.length - 1] === null)) obj.pop();
    return obj.length === 0;
  }
  return Object.keys(obj).length === 0;
}

/** Removes a field (back to the exact value). */
export function resetField(custom: CustomRules, path: string): void {
  const p = parts(path);
  let v: Record<string, unknown> | undefined = custom as Record<string, unknown>;
  for (const k of p.slice(0, -1)) {
    v = v?.[k] as Record<string, unknown> | undefined;
    if (!v) return;
  }
  if (!v) return;
  if (Array.isArray(v)) (v as unknown[])[Number(p[p.length - 1])] = undefined;
  else delete v[p[p.length - 1]!];
  prune(custom as Record<string, unknown>);
}

/** Removes every field under a prefix ("units.tank": the whole Tank card). */
export function resetCard(custom: CustomRules, prefix: string): void {
  resetField(custom, prefix);
}

/** Sets a field; the exact value (or an out-of-range number, clamped) is stored as no change. */
export function setField(custom: CustomRules, exact: Ruleset, path: string, value: RuleValue, limits?: readonly [number, number]): void {
  let v = value;
  if (typeof v === 'number' && limits) v = Math.max(limits[0], Math.min(limits[1], Math.round(v)));
  if (v === exactValue(exact, path) || v === null || (typeof v === 'number' && Number.isNaN(v))) {
    resetField(custom, path);
    return;
  }
  const p = parts(path);
  let o = custom as Record<string, unknown>;
  for (let i = 0; i < p.length - 1; i++) {
    const k = p[i]!;
    if (o[k] === undefined || o[k] === null) o[k] = p[i] === 'blocks' ? [] : {};
    o = o[k] as Record<string, unknown>;
  }
  o[p[p.length - 1]!] = v;
}

export function presetActive(custom: CustomRules | undefined, preset: Preset): boolean {
  return PRESETS[preset].every(([path, v]) => customValue(custom, path) === v);
}

/** Turns a preset on, or off when it already is. */
export function togglePreset(custom: CustomRules, exact: Ruleset, preset: Preset): void {
  const on = presetActive(custom, preset);
  for (const [path, v] of PRESETS[preset]) {
    if (on) resetField(custom, path);
    else setField(custom, exact, path, v);
  }
}

/** Number of changed fields under a prefix (to mark cards that differ). */
export function changesUnder(custom: CustomRules | undefined, prefix: string): number {
  const v = customValue(custom, prefix);
  const count = (x: unknown): number =>
    x === undefined || x === null ? 0 : typeof x === 'object' ? Object.values(x as object).reduce((n: number, y) => n + count(y), 0) : 1;
  return count(v);
}
