import { fixesBug } from './bug-fixes.js';
import { UNIT_TYPES, type UnitTypeId } from './ids.js';
import { unitStats } from './query.js';
import type { Ruleset } from './rules.js';
import type { GameState, Player } from './state.js';

/**
 * The computer-player settings of Advance Wars 1 and 2 that a map carries
 * (docs/research/gba-ai/build.md, move.md): the AI mode of each placed unit
 * and the profile record each army's CO gets on the map. They are read from
 * the player's ROM at import and travel in the MapDef, so that a server
 * without a ROM replays the same computer. No rule reads them.
 */

/**
 * A placed unit's GBA AI mode (unit +0x0B): 0 waits until it can attack, 1
 * marches on an enemy HQ, 2-7 other goals (move.md § 1); 8-9 only index the
 * cargo tables of landers and transports (sub_0805B3F4). AW2 maps set it per
 * unit (byte 9 of the unit line, sub_080196F4); every placed AW1 unit has 0.
 * Absent: the computer rolls it as for a unit it builds (sub_08061178).
 */
export interface GbaUnitAi {
  aiMode?: number;
}

export const GBA_AI_MODE_COUNT = 10;

/**
 * The profile's army-wide fields and their offsets in the record
 * (docs/research/gba-ai/profile.md § 1): the four header bytes, the row of
 * unit type 0 (+0x04 to +0x0F) and three bytes of the Mech row that the mode
 * roll never reads (a Mech's `modes[0]` is 255), +0x21 to +0x23, the same
 * bytes as `rows.mech.modes[1..3]`. AW2 readers named; AW1 reads the same
 * offsets (same code at other addresses, aw1.md).
 */
export const GBA_AI_ARMY_FIELDS = {
  /** Soldier quotas apply only from this many soldiers (sub_08060894); the foot claim limit when `soldiers / footClaimDivisor` is 0 (sub_0805DFF4). */
  minSoldiers: 0x00,
  /** No soldier bought when `soldiers × 100 / (neutral holdings)` exceeds it (sub_08060894): 1 in the games, `neutral properties + 1` with `neutralCap` fixed. */
  soldiersPerFreeProperty: 0x01,
  /** … and `soldiers × 100 / units` exceeds it. */
  soldierShare: 0x02,
  /** Mech chance: 0 up to day 3, then `day × this`, at most 80 (sub_08060D78). */
  mechPerDay: 0x03,
  /** T-Copter bought when `T-Copters × 100 / soldiers` is under it, with an airport (sub_0806096C). */
  tCopterQuota: 0x04,
  /** APC quota on a map with an airport (sub_080609B8). */
  apcQuotaAirport: 0x05,
  /** APC quota otherwise. */
  apcQuota: 0x06,
  /** Lander bought when `landers × 100 / land units` is under half of it, with a port (sub_08060A20). */
  landerQuota: 0x07,
  /** The composition purchase buys nothing when the lowest share exceeds it (sub_08060FFC). */
  compositionMax: 0x08,
  /** Soldiers per property claim (sub_0805DFF4). */
  footClaimDivisor: 0x09,
  /** Destination claims of a loaded T-Copter (sub_08059978). */
  tCopterClaimDivisor: 0x0a,
  /** Destination claims of a loaded APC (sub_080598BC). */
  apcClaimDivisor: 0x0b,
  /** Mode 3 claims (sub_0805EE40, sub_0805EF00). */
  propertyClaimDivisor: 0x0c,
  /** No reader found: kept raw. */
  unknown0D: 0x0d,
  /**
   * AW1's maxTravelTurns, meant as a land unit's travel limit on a map with a port (GetAiTravelCostLimit 0x0805FDA8):
   * never read (that test never passes on the cartridge; AW2's search radius, sub_08058F30, is always 120).
   */
  radiusFactor: 0x0e,
  /** Flood radius of the lander and cargo routines (sub_0805BE10, sub_0805AD90, sub_0805AE88). */
  landerRadius: 0x0f,
  /** Counter purchase of an indirect unit refused when the own indirect share exceeds it (sub_08060AB0). */
  indirectShareMax: 0x21,
  /** Lander bought only with more land units than this (sub_08060A20). */
  landerMinLandUnits: 0x22,
  /** Counter purchase only when `price × 100 / funds` is at most this (sub_08060AB0). */
  counterMoneyMax: 0x23,
} as const;

export type GbaAiArmyField = keyof typeof GBA_AI_ARMY_FIELDS;

/** One unit type's 12-byte row of a profile (record + 4 + 12 × type, Dual Strike numbering). */
export interface GbaAiTypeRow {
  /** [0] Risk: attack refused when the counter reaches it (attack.md § 3); fire chance of indirects and soldiers. */
  risk: number;
  /** [1] Careful chance: the unit avoids threatened tiles when its roll is under it; 100 lets it step back (sub_080591E4). */
  careful: number;
  /** [2] Goes to resupply under this fuel % (sub_08061DCC). */
  fuel: number;
  /** [3] Goes to repair under this internal HP (sub_08061DCC). */
  repairHp: number;
  /**
   * [4..10] Cumulative thresholds of the mode roll of bought and factory units (sub_08061178; AW1
   * 0x08067B78 reads the 7 too): mode i + 1 for the first `modes[i]` other than 255 above
   * `rand % 100`, else 1; `modes[0]` 255: 0 for types up to Mech, else 1.
   */
  modes: number[];
  /** [11] Composition purchase weight (sub_08060D4C). */
  buyWeight: number;
}

/** The profile record (0x130 bytes) the original loads for an army each turn (sub_08061788; AW1 0x0806820C). */
export type GbaAiProfile = Record<GbaAiArmyField, number> & {
  /** Index of the record in the game's table (AW2 0x085771C4, AW1 0x0811A918). */
  record: number;
  /** AW1 only: the map's base record (entry +0x22), whose army bytes this profile keeps and whose rows are added to the record's (0x08068350). */
  baseRecord?: number;
  /** The CO the record was selected for: the army's CO on the map (the default one when the player picks). */
  co: string;
  /** Unit types 1-24 (Infantry to Sub). */
  rows: Partial<Record<UnitTypeId, GbaAiTypeRow>>;
};

/** Mode thresholds per row (modes 1-7). */
export const GBA_AI_MODES = 7;

const isByte = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 255;

function cleanRow(v: unknown): GbaAiTypeRow | null {
  const r = v as Partial<GbaAiTypeRow> | null;
  if (!r || typeof r !== 'object') return null;
  if (!isByte(r.risk) || !isByte(r.careful) || !isByte(r.fuel) || !isByte(r.repairHp) || !isByte(r.buyWeight)) return null;
  if (!Array.isArray(r.modes) || r.modes.length !== GBA_AI_MODES || !r.modes.every(isByte)) return null;
  return { risk: r.risk, careful: r.careful, fuel: r.fuel, repairHp: r.repairHp, modes: [...r.modes], buyWeight: r.buyWeight };
}

/** A map file's profile, checked and limited to known fields; null when any field is malformed. */
export function cleanGbaAiProfile(v: unknown): GbaAiProfile | null {
  const p = v as Partial<GbaAiProfile> | null;
  if (!p || typeof p !== 'object' || !isByte(p.record) || (p.baseRecord !== undefined && !isByte(p.baseRecord))) return null;
  if (typeof p.co !== 'string' || p.co.length > 40 || !p.rows || typeof p.rows !== 'object') return null;
  const header = {} as Record<GbaAiArmyField, number>;
  for (const f of Object.keys(GBA_AI_ARMY_FIELDS) as GbaAiArmyField[]) {
    const b = p[f];
    if (!isByte(b)) return null;
    header[f] = b;
  }
  const rows: Partial<Record<UnitTypeId, GbaAiTypeRow>> = {};
  for (const [type, row] of Object.entries(p.rows)) {
    const clean = cleanRow(row);
    if (!UNIT_TYPES.includes(type as UnitTypeId) || !clean) return null;
    rows[type as UnitTypeId] = clean;
  }
  return { ...header, record: p.record, ...(p.baseRecord !== undefined ? { baseRecord: p.baseRecord } : {}), co: p.co, rows };
}

/** The GBA AI's service state of a unit (unit +9 bits 0-2, docs/research/gba-ai/service.md § 1); absent: none. */
export type GbaAiService = 'supply' | 'repair';

/** The service thresholds of a type the army's profile has no row for: the default profile's, the same for every type (packages/ai gba/defaults.ts). */
export const GBA_AI_DEFAULT_SERVICE: Pick<GbaAiTypeRow, 'fuel' | 'repairHp'> = { fuel: 20, repairHp: 20 };

/**
 * sub_08061E98 (AW1 0x080688B0 and its handlers 0x080687E8, 0x0806886C,
 * 0x08068898) as a computer army's turn starts: one step of each of its
 * units' service state, which the original keeps in the unit across turns.
 * From none: repair under the row's HP (checked first), else supply with no
 * ammo or under the row's fuel %; supply ends over max fuel − 5 (AW1 and AW2
 * do not look at ammo again, unless an AW1 game has this fixed: `supplyAmmo`),
 * repair over 91 HP. No rule reads it, only the GBA AI.
 */
export function stepGbaServiceStates(s: GameState, rules: Ruleset, p: Player): void {
  for (const u of s.units) {
    if (u.owner !== p.index) continue;
    const st = unitStats(rules, u.type);
    const outOfAmmo = st.ammo > 0 && u.ammo === 0;
    if (u.aiService === 'repair') {
      if (u.hp > 91) delete u.aiService;
    } else if (u.aiService === 'supply') {
      if (u.fuel > st.fuel - 5 && !(outOfAmmo && rules.base === 'aw1' && fixesBug(s, 'supplyAmmo'))) delete u.aiService;
    } else {
      const row = p.gbaAiProfile?.rows[u.type] ?? GBA_AI_DEFAULT_SERVICE;
      if (u.hp < row.repairHp) u.aiService = 'repair';
      // `fuel × 100 / max < row` in whole numbers, written without the division.
      else if (outOfAmmo || u.fuel * 100 < row.fuel * st.fuel) u.aiService = 'supply';
    }
  }
}

/** A soldier's transport request (unit +9 bits 3-5): 1 APC, 2 T-Copter, 3 Lander; the AI keeps it in the unit across turns. */
export type GbaRide = 1 | 2 | 3;

/** What the AW1 computer works out once as its turn starts (StartAiTurn 0x08068308) and captures would change. */
export interface GbaTurnStart {
  /** Properties of the capture opportunity map, as tile indexes (BuildCaptureOpportunityMap 0x08068570). */
  front: number[];
  /** Σ of the enemy armies' holdings (CountEnemyProperties 0x0806871C). */
  enemyHoldings: number;
}

/**
 * The memory of an AW1 computer's turn. The cartridge runs a state machine
 * (RunNextAiStep 0x08068524): each phase queues its units once, each queued
 * unit is evaluated once, and the counters live through the turn. The AI is
 * pure, so each of its actions carries what the decision added
 * (`Action.memo`), and the engine keeps the sum on the player
 * (`Player.gbaAiMemory`). Plain JSON, kept small: actions are stored and sent.
 */
export interface GbaAiMemo {
  /** Position in the phase table the next decision resumes at. */
  at: number;
  /** Units of that phase's queue still to evaluate, in order; absent: the phase has not started. */
  queue?: number[];
  /** Tiles claimed, once per claim: soldiers, then mode 3 indirect and direct units. */
  foot?: number[];
  indirect?: number[];
  direct?: number[];
  /** Units an escort or a transport was promised to, once per promise. */
  escort?: number[];
  /** Phase 7 cleared the escort counts before the ones above. */
  clearEscorts?: true;
  /** Transport requests that changed, [unit id, request or 0 for none]; applied to the units, never kept in the memory. */
  rides?: [number, number][];
  /** Places the computer now counts as taken on its transports, [unit id, count] (`Unit.aiReserved`); applied to the units. */
  reserved?: [number, number][];
  /** Units whose service state this decision cleared. */
  served?: number[];
  /** Purchase attempts left this turn (RunAiProduction 0x08066E70 makes one per site free as it starts). */
  buysLeft?: number;
  /** Sent with the first decision of the turn. */
  turnStart?: GbaTurnStart;
}

/** A dead unit's slot that still holds its transport request (`Player.gbaDeadRides`, slots.ts). */
export interface GbaDeadRide {
  id: number;
  slot: number;
  x: number;
  y: number;
  ride: GbaRide;
}

/** The kinds of property and target claims the memory adds up. */
export const GBA_CLAIM_KINDS = ['foot', 'indirect', 'direct'] as const;

/** Adds a decision of `p`'s AW1 computer to the turn's memory, and writes its requests, places and service states on the units. */
export function rememberGbaAi(s: GameState, p: Player, memo: GbaAiMemo): void {
  const was = p.gbaAiMemory;
  const next: GbaAiMemo = { at: memo.at };
  if (memo.queue) next.queue = [...memo.queue];
  for (const key of GBA_CLAIM_KINDS) {
    const claims = [...(was?.[key] ?? []), ...(memo[key] ?? [])];
    if (claims.length) next[key] = claims;
  }
  const escort = [...(memo.clearEscorts ? [] : was?.escort ?? []), ...(memo.escort ?? [])];
  if (escort.length) next.escort = escort;
  const turnStart = was?.turnStart ?? memo.turnStart;
  if (turnStart) next.turnStart = { front: [...turnStart.front], enemyHoldings: turnStart.enemyHoldings };
  const buysLeft = memo.buysLeft ?? was?.buysLeft;
  if (buysLeft !== undefined) next.buysLeft = buysLeft;
  p.gbaAiMemory = next;
  const own = new Map(s.units.filter((u) => u.owner === p.index).map((u) => [u.id, u]));
  for (const [id, ride] of memo.rides ?? []) {
    const u = own.get(id);
    if (!u) continue;
    if (ride === 1 || ride === 2 || ride === 3) u.aiRide = ride;
    else delete u.aiRide;
  }
  for (const [id, places] of memo.reserved ?? []) {
    const u = own.get(id);
    if (u) u.aiReserved = places;
  }
  for (const id of memo.served ?? []) delete own.get(id)?.aiService;
}

/** Once the order has played: a count of places equal to the cargo says nothing and is dropped. */
export function settleReserved(s: GameState, memo: GbaAiMemo): void {
  for (const [id] of memo.reserved ?? []) {
    const u = s.units.find((o) => o.id === id);
    if (u && u.aiReserved === u.cargo.length) delete u.aiReserved;
  }
}
