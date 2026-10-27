import { forecastDamage, shownHp } from './combat.js';
import { canSeeUnit, visibleTiles } from './fog.js';
import type { PlayerIndex } from './ids.js';
import { combatantFor, sameTeam, unitStats } from './query.js';
import type { ChartColumn, Ruleset } from './rules.js';
import { inBounds, tileIndex, type GameState, type Unit } from './state.js';

/**
 * Black Hole's map objects (AW2 and Dual Strike). Their numbers come from the
 * ROMs (`structures` in packages/engine/data); the behaviour follows the
 * games' code: MapObjects_TickCountdowns, MapObjectTurnTask_TargetNext,
 * Cannon_AddBestTarget, ObjectHealTask_RepairUnits (Dual Strike) and
 * sub_0803ED60 / sub_0803E594 / sub_0803E6C4 / sub_0803E764 / sub_0803E808 (AW2).
 */
export const STRUCTURE_TYPES = [
  'minicannon',
  'blackCannon',
  'laser',
  'volcano',
  'deathray',
  'factory',
  'blackCrystal',
  'blackObelisk',
  'gboltWeakPoint',
] as const;
export type StructureType = (typeof STRUCTURE_TYPES)[number];

/** Cannon facings, in the games' order (ConeDirection: variant 0..3). */
export const FACINGS = ['down', 'up', 'left', 'right'] as const;
export type Facing = (typeof FACINGS)[number];

/** Footprint in tiles (map layout: the games' creation functions). */
export const STRUCTURE_SIZE: Record<StructureType, [number, number]> = {
  minicannon: [1, 1],
  blackCannon: [3, 3],
  laser: [1, 1],
  volcano: [4, 4],
  deathray: [3, 3],
  factory: [3, 4],
  blackCrystal: [1, 1],
  blackObelisk: [3, 3],
  gboltWeakPoint: [1, 1],
};

/** Numbers of one structure type in one game, read from the ROM. */
export interface StructureStats {
  /** Starting HP (internal, like units). 0: cannot be attacked. */
  hp: number;
  /** Internal HP a shot takes off (the target keeps at least 1). */
  damage?: number;
  /** Cannons: lines in the fire cone, and the tile it starts from per facing (from the top-left tile). */
  range?: number;
  shotOrigin?: [number, number][];
  /** Crystal / Obelisk: shown HP given to the owner's units within `healRange` at the start of its turns. */
  heal?: number;
  healRange?: number;
  /** Damage chart column units attack it with. */
  chart?: ChartColumn;
  /** Fixed countdown and interval set by the game's map loader (volcano, Deathray); the others take the map's. */
  countdown?: number;
  interval?: number;
  /** AW2's map loader: interval of up-facing Black Cannons (the down-facing ones take the map's). */
  upInterval?: number;
}

/** A structure as a map places it. */
export interface MapStructure {
  type: StructureType;
  /** Top-left tile. Its tiles must be `structure` terrain. */
  x: number;
  y: number;
  facing?: Facing;
  /**
   * Player whose turns run it and whose side it is on (the games: any Black
   * Hole army). Absent: neutral. The volcano runs on the first player's turns
   * whoever owns it.
   */
  owner?: PlayerIndex;
  /** Owner's turns before the first shot (the games' state), then between shots (startState). Default 1. */
  countdown?: number;
  interval?: number;
  /** Volcano: tiles it hits, one list per day (cycled by day number). */
  targets?: [number, number][][];
}

export interface StructureState {
  id: number;
  type: StructureType;
  x: number;
  y: number;
  width: number;
  height: number;
  facing: Facing;
  owner: PlayerIndex | null;
  /** Internal HP; 0 with `maxHp` 0: cannot be attacked. */
  hp: number;
  maxHp: number;
  destroyed: boolean;
  countdown: number;
  interval: number;
  targets: [number, number][][];
}

export type StructureEvent =
  | { type: 'structureFired'; structure: number; tiles: [number, number][]; hits: { unit: number; hp: number }[] }
  | { type: 'structureHealed'; structure: number; units: number[] }
  | { type: 'structureHit'; structure: number; attacker: number; hp: number }
  | { type: 'structureDestroyed'; structure: number };

export function structureStats(rules: Ruleset, type: StructureType): StructureStats {
  return rules.structures[type] ?? { hp: 0 };
}

export function createStructures(defs: MapStructure[] | undefined, rules: Ruleset): StructureState[] {
  return (defs ?? []).map((d, i) => {
    const [width, height] = STRUCTURE_SIZE[d.type];
    const stats = structureStats(rules, d.type);
    const hp = stats.hp;
    return {
      id: i + 1,
      type: d.type,
      x: d.x,
      y: d.y,
      width,
      height,
      facing: d.facing ?? 'down',
      owner: d.owner ?? null,
      hp,
      maxHp: hp,
      destroyed: false,
      countdown: d.countdown ?? stats.countdown ?? 1,
      interval: d.interval ?? stats.interval ?? 1,
      targets: d.targets ?? [],
    };
  });
}

/** The tile units attack it on: its own tile, or the bottom centre of a large one (MapObject_GetTargetTile). */
export function structureTargetTile(st: StructureState): [number, number] {
  return [st.x + Math.floor(st.width / 2), st.y + st.height - 1];
}

/** The tile its effects are measured from (the "core" tile the map stores it on). */
export function structureCore(st: StructureState): [number, number] {
  return [st.x + Math.floor((st.width - 1) / 2), st.y + Math.floor((st.height - 1) / 2)];
}

export function structureCovers(st: StructureState, x: number, y: number): boolean {
  return x >= st.x && y >= st.y && x < st.x + st.width && y < st.y + st.height;
}

/** A standing structure units can attack on (x, y). */
export function structureAt(s: GameState, x: number, y: number): StructureState | undefined {
  return s.structures.find((st) => !st.destroyed && st.maxHp > 0 && structureTargetTile(st).every((v, i) => v === (i ? y : x)));
}

/** Structures that still count for their owner's rout (attackable and standing). */
export function standingStructures(s: GameState, owner: PlayerIndex): StructureState[] {
  return s.structures.filter((st) => st.owner === owner && !st.destroyed && st.maxHp > 0);
}

/** Chart value of the weapon `u` uses on a structure, or null when it cannot hit it. */
export function structureWeapon(
  rules: Ruleset,
  u: Unit,
  st: StructureState,
): { weapon: 'primary' | 'secondary'; chart: number } | null {
  if (st.maxHp === 0) return null;
  const stats = unitStats(rules, u.type);
  const column = structureStats(rules, st.type).chart ?? 'mdTank';
  // A unit from a game without object columns: they equal the Md Tank's in both games.
  const value = (row: typeof stats.primary) => row?.[column] ?? row?.mdTank ?? 0;
  if (u.ammo > 0 && value(stats.primary) > 0) return { weapon: 'primary', chart: value(stats.primary) };
  if (value(stats.secondary) > 0) return { weapon: 'secondary', chart: value(stats.secondary) };
  return null;
}

/**
 * Chart value of the weapon `u` uses on a pipe seam. AW2's chart has no seam
 * column: like map objects, it uses the Md Tank's (sub_080251D8).
 */
export function seamWeapon(rules: Ruleset, u: Unit): { weapon: 'primary' | 'secondary'; chart: number } | null {
  const stats = unitStats(rules, u.type);
  const value = (row: typeof stats.primary) => (row && 'tile' in row ? row.tile : row?.mdTank) ?? 0;
  if (u.ammo > 0 && value(stats.primary) > 0) return { weapon: 'primary', chart: value(stats.primary) };
  if (value(stats.secondary) > 0) return { weapon: 'secondary', chart: value(stats.secondary) };
  return null;
}

/** Whether the structure acts on `player`'s turns. */
export function structureActsFor(st: StructureState, player: PlayerIndex): boolean {
  return st.type === 'volcano' ? player === 0 : st.owner === player;
}

function cone(s: GameState, ox: number, oy: number, facing: Facing, length: number, out: [number, number][]): void {
  // RangeMap_FillCone: 1 tile at the tip, 2 more on each following line.
  for (let step = 1; step <= length; step++) {
    const along = step - 1;
    for (let w = -along; w <= along; w++) {
      const [x, y] =
        facing === 'down' ? [ox + w, oy + along] : facing === 'up' ? [ox + w, oy - along] : facing === 'left' ? [ox - along, oy + w] : [ox + along, oy + w];
      if (inBounds(s, x, y)) out.push([x, y]);
    }
  }
}

/**
 * Tiles the structure's next shot covers (the B-button range of the games):
 * a cannon's cone, the laser's row and column, the Deathray's columns below
 * it, the volcano's tiles for the next day it fires.
 */
export function structureFireTiles(s: GameState, rules: Ruleset, st: StructureState, day = s.day): [number, number][] {
  if (st.destroyed) return [];
  const stats = structureStats(rules, st.type);
  const out: [number, number][] = [];
  switch (st.type) {
    case 'minicannon':
    case 'blackCannon': {
      const origins = stats.shotOrigin ?? [];
      const [dx, dy] = origins[FACINGS.indexOf(st.facing)] ?? origins[0] ?? [0, 0];
      cone(s, st.x + dx, st.y + dy, st.facing, stats.range ?? 0, out);
      break;
    }
    case 'laser':
      for (let x = 0; x < s.width; x++) if (x !== st.x) out.push([x, st.y]);
      for (let y = 0; y < s.height; y++) if (y !== st.y) out.push([st.x, y]);
      break;
    case 'deathray':
      for (let y = st.y + st.height; y < s.height; y++) for (let x = st.x; x < st.x + st.width; x++) out.push([x, y]);
      break;
    case 'volcano':
      if (st.targets.length) for (const t of st.targets[day % st.targets.length]!) if (inBounds(s, t[0], t[1])) out.push(t);
      break;
  }
  return out;
}

/** Tiles of the structure's heal (Crystal, Obelisk): a diamond around its core. */
export function structureHealTiles(s: GameState, rules: Ruleset, st: StructureState): [number, number][] {
  const r = structureStats(rules, st.type).healRange ?? 0;
  if (st.destroyed || !r) return [];
  const [cx, cy] = structureCore(st);
  const out: [number, number][] = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r + Math.abs(dy); dx <= r - Math.abs(dy); dx++) if (inBounds(s, cx + dx, cy + dy)) out.push([cx + dx, cy + dy]);
  }
  return out;
}

function unitOn(s: GameState, x: number, y: number): Unit | undefined {
  return s.units.find((u) => u.x === x && u.y === y && u.carriedBy === null);
}

/** Takes damage off a unit; map weapons never destroy (Unit_DamageAtTile keeps 1 HP) and spare Oozium. */
function hit(u: Unit, damage: number): number {
  if (u.type === 'oozium') return u.hp;
  u.hp = u.hp < damage + 1 ? 1 : u.hp - damage;
  return u.hp;
}

/**
 * Start of `player`'s turn: each structure that acts for them counts down
 * and fires at 0, or heals. Deterministic: no randomness involved.
 */
export function runStructures(
  s: GameState,
  rules: Ruleset,
  player: PlayerIndex,
  events: { push(...e: StructureEvent[]): number },
): void {
  for (const st of s.structures) {
    if (st.destroyed || !structureActsFor(st, player)) continue;
    const stats = structureStats(rules, st.type);
    if (stats.heal) {
      const healed: number[] = [];
      for (const [x, y] of structureHealTiles(s, rules, st)) {
        const u = unitOn(s, x, y);
        if (!u || u.owner !== st.owner || u.type === 'oozium') continue;
        const us = unitStats(rules, u.type);
        u.hp = Math.min(100, (shownHp(u.hp) + stats.heal) * 10);
        u.fuel = us.fuel;
        u.ammo = us.ammo;
        healed.push(u.id);
      }
      if (healed.length) events.push({ type: 'structureHealed', structure: st.id, units: healed });
      continue;
    }
    if (!stats.damage) continue;
    if (st.countdown <= 0) st.countdown = st.interval;
    st.countdown--;
    if (st.countdown > 0) continue;
    const tiles = structureFireTiles(s, rules, st);
    const hits: { unit: number; hp: number }[] = [];
    if (st.type === 'minicannon' || st.type === 'blackCannon') {
      // Cannon_AddBestTarget: the visible enemy worth the most (HP x cost), ties to the later tile.
      const team = s.players[player]!.team;
      const vis = visibleTiles(s, rules, team);
      let best: Unit | undefined;
      let bestValue = 0;
      const order = [...tiles].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      for (const [x, y] of order) {
        const u = unitOn(s, x, y);
        if (!u || u.dived || sameTeam(s, u.owner, player) || !canSeeUnit(s, vis, team, u)) continue;
        const value = u.hp * Math.floor(unitStats(rules, u.type).cost / 100);
        if (bestValue <= value) {
          best = u;
          bestValue = value;
        }
      }
      if (best) hits.push({ unit: best.id, hp: hit(best, stats.damage) });
    } else {
      for (const [x, y] of tiles) {
        const u = unitOn(s, x, y);
        if (!u) continue;
        // The Deathray spares Black Hole (its owner's side); the laser and the volcano hit everyone.
        if (st.type === 'deathray' && st.owner !== null && sameTeam(s, u.owner, st.owner)) continue;
        hits.push({ unit: u.id, hp: hit(u, stats.damage) });
      }
    }
    events.push({ type: 'structureFired', structure: st.id, tiles, hits });
  }
}

/** Tile index -> damage `team`'s units risk there from the structures' next shots (for the AI). */
export function structureDangerTiles(s: GameState, rules: Ruleset, team: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const st of s.structures) {
    const damage = structureStats(rules, st.type).damage ?? 0;
    if (st.destroyed || !damage) continue;
    if (st.type !== 'volcano' && st.owner !== null && s.players[st.owner]!.team === team) continue;
    for (const [x, y] of structureFireTiles(s, rules, st, st.type === 'volcano' ? s.day + 1 : s.day)) {
      const i = tileIndex(s, x, y);
      out.set(i, Math.max(out.get(i) ?? 0, damage));
    }
  }
  return out;
}

/** Expected HP a unit standing on its current tile takes off the structure (no luck). */
export function forecastStructureDamage(s: GameState, rules: Ruleset, u: Unit, st: StructureState): number {
  const w = structureWeapon(rules, u, st);
  if (!w) return 0;
  const atk = combatantFor(s, rules, u, w.chart, u.type);
  return Math.min(st.hp, forecastDamage(rules.base, atk, { ...atk, hp: st.hp, chart: 0, defenseBonus: 0, globalDefense: 0, terrainDefense10: 0 }));
}
