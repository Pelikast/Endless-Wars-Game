import { unitStats, type Ruleset, type Unit, type UnitTypeId } from '@awm/engine';

/**
 * Dual Strike's unit type numbering and move groups, as the AI's loops use
 * them: "lowest type wins ties" means this order, and the build tables are
 * indexed by it (enum UnitType, Ov000_gUnitStats[].moveGroup).
 */

/** Unit types 1-26 in Dual Strike's order. */
export const DS_TYPES: readonly UnitTypeId[] = [
  'infantry', 'mech', 'mdTank', 'megatank', 'tank', 'recon', 'apc', 'neotank', 'piperunner', 'artillery', 'rockets', 'stealth', 'blackBomb',
  'antiAir', 'missiles', 'fighter', 'bomber', 'blackBoat', 'bCopter', 'tCopter', 'battleship', 'cruiser', 'lander', 'sub', 'carrier', 'oozium',
];

/** `type <= UNIT_MECH`: the foot soldiers. */
export const isFootType = (type: UnitTypeId) => type === 'infantry' || type === 'mech';

const cls = (rules: Ruleset, type: UnitTypeId) => unitStats(rules, type).unitClass;

/** MOVE_GROUP_FOOT | TIRES | TREAD. */
export const isGround = (rules: Ruleset, type: UnitTypeId) => ['foot', 'directVehicle', 'indirectVehicle'].includes(cls(rules, type));
/** MOVE_GROUP_TIRES | TREAD. */
export const isVehicle = (rules: Ruleset, type: UnitTypeId) => ['directVehicle', 'indirectVehicle'].includes(cls(rules, type));
export const isSea = (rules: Ruleset, type: UnitTypeId) => cls(rules, type) === 'navy';
export const isAir = (rules: Ruleset, type: UnitTypeId) => ['plane', 'copter'].includes(cls(rules, type));

/** UnitType_GetAttackKind: direct (range 1), indirect (more), none, or the Black Bomb's own kind. */
export function attackKind(rules: Ruleset, type: UnitTypeId): 'direct' | 'indirect' | 'none' | 'bomb' {
  if (type === 'blackBomb') return 'bomb';
  const st = unitStats(rules, type);
  if (st.maxRange === 0) return 'none';
  return st.maxRange > 1 ? 'indirect' : 'direct';
}

/** Unit_IsHarmless: no weapon and nothing aboard. */
export const harmless = (rules: Ruleset, u: Unit) => unitStats(rules, u.type).maxRange === 0 && u.type !== 'blackBomb' && !u.cargo.length;

/** A unit of `type` standing on `idx` for the floods and estimates that work from a tile, not from a unit. */
export function phantom(width: number, type: UnitTypeId, idx: number, owner: number): Unit {
  return { id: -1, type, owner, x: idx % width, y: Math.floor(idx / width), hp: 100, fuel: 99, ammo: 99, done: false, dived: false, capture: 0, cargo: [], carriedBy: null, paralysed: false };
}
