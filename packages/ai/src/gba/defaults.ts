import { GBA_AI_DEFAULT_SERVICE, GBA_AI_MODES, UNIT_TYPES, type GbaAiProfile, type GbaAiTypeRow, type UnitTypeId } from '@awm/engine';

/**
 * The profile of an army whose map carries none (a map made in the editor):
 * our own round numbers, close to the typical records of each game
 * (docs/research/gba-ai/design.md § 3, build.md § 2), decided by the owner in
 * session 53. No record of either ROM is copied. The approved numbers are the
 * same for AW1 and AW2 (their typical records match), so one table serves both
 * base games; a game's rules simply never ask for the rows of types it lacks.
 */

const NO_MODE = 255;
/** Modes 1-5 at 20 % each (sub_08061178: the first threshold above the roll). */
const FIVE_MODES = [20, 40, 60, 80, 100, NO_MODE, NO_MODE];
const NONE = Array<number>(GBA_AI_MODES).fill(NO_MODE);

type Role = 'soldier' | 'direct' | 'indirect' | 'transport';

const ROLE: Partial<Record<UnitTypeId, Role>> = {
  infantry: 'soldier', mech: 'soldier', apc: 'transport', tCopter: 'transport', lander: 'transport', blackBoat: 'transport',
  artillery: 'indirect', rockets: 'indirect', missiles: 'indirect', battleship: 'indirect', piperunner: 'indirect', carrier: 'indirect',
};

/** Purchase weights: tanks and artillery high, air and naval low; soldiers and transports come from their own steps. */
const WEIGHT: Partial<Record<UnitTypeId, number>> = {
  tank: 30, mdTank: 20, artillery: 20, neotank: 10, rockets: 10, antiAir: 10, recon: 5, missiles: 5, bCopter: 5, fighter: 2, bomber: 2, battleship: 2, cruiser: 2, sub: 2,
};

function row(type: UnitTypeId): GbaAiTypeRow {
  const role = ROLE[type] ?? 'direct';
  const careful = role === 'indirect' ? 100 : role === 'transport' ? 50 : 10;
  const modes = role === 'direct' || role === 'indirect' ? FIVE_MODES : NONE;
  return { risk: 90, careful, ...GBA_AI_DEFAULT_SERVICE, modes: [...modes], buyWeight: WEIGHT[type] ?? 0 };
}

/** The army-wide fields: soldier quota 5 / 20 % / 20 %, Mech +5 % a day, transport quotas 0-5 %, radius factors 100 / 127. */
const ARMY = {
  minSoldiers: 5, soldiersPerFreeProperty: 20, soldierShare: 20, mechPerDay: 5, tCopterQuota: 0, apcQuotaAirport: 5, apcQuota: 5, landerQuota: 0,
  compositionMax: 100, footClaimDivisor: 5, tCopterClaimDivisor: 10, apcClaimDivisor: 10, propertyClaimDivisor: 3, unknown0D: 1, radiusFactor: 100,
  landerRadius: 127, indirectShareMax: 20, landerMinLandUnits: 2, counterMoneyMax: 50,
};

/** The default profile: one record for every CO and both GBA games. */
export const DEFAULT_PROFILE: GbaAiProfile = {
  ...ARMY,
  record: 0,
  co: '',
  rows: Object.fromEntries(UNIT_TYPES.map((type) => [type, row(type)])),
};
