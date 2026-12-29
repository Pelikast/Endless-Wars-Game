import { describe, expect, it } from 'vitest';
import { bugFixesOf, joinGuards, stepGbaServiceStates, type BugFixes, type BugFixId, type UnitTypeId } from '@awm/engine';
import { scoreAttack } from '../../src/gba/attack.js';
import { gbaPurchase } from '../../src/gba/build.js';
import { chooseFactory, freeFactories } from '../../src/gba/factory.js';
import { footGoal, soldierStep } from '../../src/gba/foot.js';
import { landerStep } from '../../src/gba/lander.js';
import { modeGoal, searchFlood } from '../../src/gba/modes.js';
import { canStop, moveToward } from '../../src/gba/move.js';
import { threatOf } from '../../src/gba/threat.js';
import { emptyTransport, unload } from '../../src/gba/transport.js';
import { STAY } from '../../src/ds/context.js';
import { board, drivenAway, idx, NoLuck, profileWith, type Board } from './setup.js';

/**
 * Each of the original games' bugs fixed alone: one probe per place that reproduces a bug, on AW1 rules
 * (which have them all). A probe's answer changes with its own fix only, and with the `true` of earlier
 * versions for the five fixes they had.
 */

type Placed = [UnitTypeId, number, number, number];
const place = (type: UnitTypeId, owner: number, x: number, y: number) => ({ type, owner, x, y });
const aw1 = { rules: { base: 'aw1' } } as const;

/** The board with `fixBugs` on its state, absent when there is none. */
function fixed(b: Board, fixBugs: BugFixes | undefined): Board {
  if (fixBugs) b.s.fixBugs = fixBugs;
  return b;
}

/** A soldier of row[0] 90 beside an enemy, on the roll 91: AW1 fires on it, the fixed test does not. */
function soldierFires(fixBugs?: BugFixes) {
  const b = fixed(board(['. . . . .', '. . . . .'], [], { rules: { base: 'aw1' }, units: [place('infantry', 0, 0, 0), place('infantry', 1, 1, 0)] }), fixBugs);
  b.t.rows.set('infantry', { ...b.t.profile.rows.infantry!, risk: 90 });
  const o = soldierStep(b.actor(1, 91));
  return o !== null && o !== STAY && o.then.type === 'attack';
}

/** A tank's score against a dying infantry capturing an HQ: past 65535. */
function attackScore(fixBugs?: BugFixes) {
  const b = fixed(board(['H0 . . . b0'], [['tank', 0, 2, 0], ['infantry', 1, 0, 0]], { rules: { base: 'aw1' } }), fixBugs);
  b.s.units[1]!.hp = 30;
  b.s.units[1]!.capture = 20;
  const a = b.actor(1);
  a.rng = new NoLuck(0);
  return scoreAttack(a, idx(b, 1, 0), b.s.units[1]!);
}

/** The goal of mode 4 after the only enemy soldier left in an APC. */
function phantomGoal(fixBugs?: BugFixes) {
  const { a } = drivenAway({ base: 'aw1', actor: 'infantry', cargo: 'infantry', fixBugs });
  a.mode = 4;
  return modeGoal(a, searchFlood(a), false);
}

/** The tiles that the carried soldier still threatens. */
function phantomThreat(fixBugs?: BugFixes) {
  const { b, a } = drivenAway({ base: 'aw1', actor: 'tank', cargo: 'mech', fixBugs });
  return [5, 6, 9].map((x) => threatOf(a)[idx(b, x, 1)]);
}

/** Whether a Lander with a mode-4 Tank lands it, with six Tanks of its own and one enemy. */
function landerLands(fixBugs?: BugFixes) {
  const own = Array.from({ length: 6 }, (_, i) => place('tank', 0, 7 + i, 1));
  const lander = { ...place('lander', 0, 3, 0), aiMode: 0, cargo: [{ type: 'tank' as const, aiMode: 4 }] };
  const units = [lander, ...own, place('infantry', 1, 12, 0)];
  const b = fixed(board(['H0 . s ~ s C- . . . . . . .', '~ ~ ~ ~ s . . . . . . . .'], [], { rules: { base: 'aw1' }, units }), fixBugs);
  // A Lander whose cargo boarded in play, so that its places are counted (TryBoardReachableTransport 0x08066564).
  delete b.s.units[0]!.aiReserved;
  const out = landerStep(b.actor(1, 99));
  return out !== null && out !== STAY && out.then.type === 'unload';
}

/** The guards after a unit joins one that is guarded. */
function guardAfterJoin(fixBugs?: BugFixes) {
  const b = fixed(board(['. . . .'], [['infantry', 0, 0, 0], ['infantry', 0, 1, 0]], { rules: { base: 'aw1' }, objectives: [{ type: 'protectUnit', player: 0, unit: 1 }] }), fixBugs);
  joinGuards(b.s, b.rules, 1, 2);
  return b.s.objectiveUnits[0];
}

/** The purchase of an army of five soldiers beside thirty neutral cities. */
function soldierBought(fixBugs?: BugFixes) {
  const rows = ['H0 b0 . . . . . . . H1', '. . . . . . . . . .', ...Array.from({ length: 3 }, () => 'C- C- C- C- C- C- C- C- C- C-')];
  const profile = profileWith({}, { apcQuota: 0, apcQuotaAirport: 0, tCopterQuota: 0, landerQuota: 0, minSoldiers: 5, soldierShare: 20, soldiersPerFreeProperty: 20 });
  const soldiers = Array.from({ length: 5 }, (_, i): Placed => ['infantry', 0, i, 1]);
  const b = fixed(board(rows, soldiers, { rules: { base: 'aw1' }, players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profile }, { army: 'blueMoon' }] }), fixBugs);
  b.s.players[0]!.funds = 50000;
  const a = gbaPurchase(b.t);
  return a?.type === 'build' && a.unitType === 'infantry';
}

/** Whether an APC the map loaded runs the empty transport's routine, as AW1's computer does (aiReservedPlaces 0). */
function mapLoadedApc(fixBugs?: BugFixes) {
  const units = [{ ...place('apc', 0, 0, 0), cargo: [{ type: 'infantry' as const }] }];
  const b = fixed(board(['. . . .'], [], { rules: { base: 'aw1' }, units }), fixBugs);
  return emptyTransport(b.actor(1, 99)) !== null;
}

/** A tank's score against an enemy APC: AW1 doubles an empty one as if it carried a unit. */
function apcScore(fixBugs?: BugFixes, loaded = false) {
  const apc = { ...place('apc', 1, 1, 0), ...(loaded ? { cargo: [{ type: 'infantry' as const }] } : {}) };
  const b = fixed(board(['. . . .'], [], { ...aw1, units: [place('tank', 0, 0, 0), apc] }), fixBugs);
  const a = b.actor(1);
  a.rng = new NoLuck(0);
  return scoreAttack(a, idx(b, 0, 0), b.s.units[1]!);
}

/** A tank of careful 100 whose goal lies across the sea, where the goal's flood reaches no tile it can reach. */
function unreachedMove(fixBugs?: BugFixes) {
  const b = fixed(board(['. . . . ~ .'], [['tank', 0, 1, 0]], aw1), fixBugs);
  b.t.rows.set('tank', { ...b.t.profile.rows.tank!, careful: 100 });
  return moveToward(b.actor(1, 0), idx(b, 5, 0));
}

/** What an empty APC does when the only request left is a dead soldier's. */
function deadRider(fixBugs?: BugFixes) {
  const b = fixed(board(['. . . . . . . .'], [['apc', 0, 0, 0]], aw1), fixBugs);
  b.s.players[0]!.gbaDeadRides = [{ id: 9, slot: 2, x: 5, y: 0, ride: 1 }];
  return emptyTransport(b.actor(1, 99));
}

/** Where two empty APCs go, in turn, for the requests of the soldiers. */
function transportsSent(fixBugs: BugFixes | undefined, soldiers: [number, number][]) {
  const units: Placed[] = [['apc', 0, 0, 0], ['apc', 0, 0, 1], ...soldiers.map(([x, y]): Placed => ['infantry', 0, x, y])];
  const b = fixed(board(['. . . . . . . . . . . .', '. . . . . . . . . . . .'], units, aw1), fixBugs);
  soldiers.forEach((_, i) => b.t.requests.set(3 + i, 1));
  return [1, 2].map((id) => emptyTransport(b.actor(id, 99)));
}

/** The tiles claimed when an APC drops its soldier onto a city, from a plain. */
function dropClaims(fixBugs?: BugFixes) {
  const units = [{ ...place('apc', 0, 1, 0), cargo: [{ type: 'infantry' as const }] }];
  const b = fixed(board(['. . . . C- .'], [], { ...aw1, units }), fixBugs);
  // Its place counted, so that only the claim tells the two apart (see `mapLoadedApc`).
  delete b.s.units[0]!.aiReserved;
  unload(b.actor(1, 99));
  return [...b.t.claims.foot];
}

/** A loaded APC beside a city whose last drop side is in the leftmost column. */
function columnDrop(fixBugs?: BugFixes) {
  const units = [{ ...place('apc', 0, 2, 0), cargo: [{ type: 'infantry' as const }] }];
  const b = fixed(board(['C- . .', '. . .'], [], { ...aw1, units }), fixBugs);
  delete b.s.units[0]!.aiReserved;
  return unload(b.actor(1, 99));
}

/** The port that builds a Lander when its only cargo to be is a Rocket beside the second one. */
function landerPort(fixBugs?: BugFixes) {
  const b = fixed(board(['P0 . . . . . . . . P0', '. . . . . . . . . .'], [['rockets', 0, 8, 1]], aw1), fixBugs);
  return chooseFactory(b.t, 'lander', 1, freeFactories(b.t))?.idx;
}

/** The service state, at its army's turn start, of a tank with a full tank and no ammo. */
function emptyGunService(fixBugs?: BugFixes) {
  const b = fixed(board(['. . .'], [['tank', 0, 0, 0]], aw1), fixBugs);
  Object.assign(b.s.units[0]!, { aiService: 'supply', ammo: 0 });
  stepGbaServiceStates(b.s, b.rules, b.s.players[0]!);
  return b.s.units[0]!.aiService;
}

/** A tank's search flood 6, 7 and 9 tiles away on a map with a port, its army's maxTravelTurns (profile byte 0x0E) 1. */
function searchReach(fixBugs?: BugFixes, turns = 1, rows = ['. . . . . . . . . . P-'], type: UnitTypeId = 'tank') {
  const players = [{ army: 'orangeStar' as const, ai: true, gbaAiProfile: profileWith({}, { radiusFactor: turns }) }, { army: 'blueMoon' as const }];
  const b = fixed(board(rows, [[type, 0, 0, 0]], { ...aw1, players }), fixBugs);
  const plane = searchFlood(b.actor(1));
  return [6, 7, 9].map((x) => plane[idx(b, x, 0)]);
}

/** Whether a healthy Lander may end its move on its own port. */
function landerOnPort(fixBugs?: BugFixes) {
  const b = fixed(board(['P0 ~ ~'], [['lander', 0, 1, 0]], aw1), fixBugs);
  return canStop(b.actor(1), idx(b, 0, 0));
}

const PROBES: [string, BugFixId, (fixBugs?: BugFixes) => unknown][] = [
  ['soldiers that do not fire (context.ts)', 'soldierFire', soldierFires],
  ['the wrapped attack score (attack.ts)', 'scoreWrap', attackScore],
  ['the phantom soldier hunted (modes.ts)', 'phantomCargo', phantomGoal],
  ['the phantom soldier’s threat (threat.ts)', 'phantomCargo', phantomThreat],
  ['the Landers’ counter (zones.ts)', 'landerCount', landerLands],
  ['the guard dropped by a join (objectives.ts)', 'joinGuard', guardAfterJoin],
  ['the soldier cap (build.ts)', 'neutralCap', soldierBought],
  ['the transport the map loaded (context.ts)', 'loadedByMap', mapLoadedApc],
  ['the empty transport’s value as a target (attack.ts)', 'transportTarget', apcScore],
  ['the tile no flood reached (move.ts)', 'threatEdge', unreachedMove],
  ['the dead soldier’s request (transport.ts)', 'deadRiders', deadRider],
  ['the soldier two transports go to (transport.ts)', 'servedRider', (fixBugs) => transportsSent(fixBugs, [[6, 0]])],
  ['the property a drop claims (transport.ts)', 'dropClaim', dropClaims],
  ['the Lander’s port (factory.ts)', 'ferriedTypes', landerPort],
  ['the drop from the leftmost column (transport.ts)', 'dropColumn', columnDrop],
  ['the end of a resupply (engine gbaai.ts)', 'supplyAmmo', emptyGunService],
  ['the search flood’s limit (modes.ts)', 'travelLimit', searchReach],
  ['the ship’s own port (move.ts)', 'ownPort', landerOnPort],
];

describe.each(PROBES)('%s', (_, own, probe) => {
  it(`changes with ${own} alone`, () => {
    const original = probe();
    const changed = probe([own]);
    expect(changed).not.toEqual(original);
    for (const id of bugFixesOf('aw1').filter((other) => other !== own)) expect([id, probe([id])]).toEqual([id, original]);
    // `true` had the first five fixes only.
    expect(probe(true)).toEqual(bugFixesOf('aw1').indexOf(own) < 5 ? changed : original);
  });
});

describe('every fix at once', () => {
  it('is what each probe sees of its own', () => {
    const all = bugFixesOf('aw1');
    for (const [, own, probe] of PROBES) expect(probe(all)).toEqual(probe([own]));
  });
});

describe('the values the new fixes give', () => {
  it('values a loaded transport as before and an empty one at an eighth (ScoreAttackForecast 0x0805F914)', () => {
    expect(apcScore(['transportTarget'], true)).toBe(apcScore(undefined, true));
    expect(apcScore(['transportTarget'])!).toBeLessThan(apcScore()! / 8);
  });

  it('never takes a tile the goal’s flood missed (MoveUnitTowardCell 0x08060044)', () => {
    expect(unreachedMove()).toEqual({ dest: 0, then: { type: 'wait' } });
    expect(unreachedMove(['threatEdge'])).toBeNull();
  });

  it('sends the second transport to the next soldier (FindFootSoldierPickupCell 0x08061A60)', () => {
    const soldiers: [number, number][] = [[5, 0], [11, 1]];
    const [first, second] = transportsSent(undefined, soldiers);
    expect(transportsSent(['servedRider'], soldiers)[0]).toEqual(first);
    expect(transportsSent(['servedRider'], soldiers)[1]).not.toEqual(second);
    expect(transportsSent(['servedRider'], [[6, 0]])[1]).toBe(STAY);
  });

  it('claims the city dropped onto, not the transport’s stop (TryUnloadTransport 0x08064960)', () => {
    expect(dropClaims()).toEqual([0, 0, 0, 0, 0, 0]);
    expect(dropClaims(['dropClaim'])).toEqual([0, 0, 0, 0, 1, 0]);
  });

  it('drops from the leftmost column', () => {
    expect(columnDrop()).toBeNull();
    expect(columnDrop(['dropColumn'])).toMatchObject({ dest: 3, then: { type: 'unload', drops: [{ x: 0, y: 0 }] } });
  });

  it('limits a land unit’s search flood to maxTravelTurns × move on a map with a port (GetAiTravelCostLimit 0x0805FDA8)', () => {
    const on = ['travelLimit'] as const;
    const whole = searchReach();
    // A tank's move is 6: the 7th tile is the flood's ring, the 9th is off it.
    expect(searchReach(on)).toEqual([6, 121, -1]);
    // No limit: no port, a profile without the byte, an air unit, or a product past 120.
    expect(searchReach(on, 1, ['. . . . . . . . . . .'])).toEqual(whole);
    expect(searchReach(on, 0)).toEqual(whole);
    expect(searchReach(on, 100)).toEqual(whole);
    expect(searchReach(on, 1, undefined, 'bCopter')).toEqual(searchReach(undefined, 1, undefined, 'bCopter'));
  });

  it('gives a soldier no property past the limit, not even on the ring (DecideFootSoldierAction 0x08064C44 adds none)', () => {
    const goal = (fixBugs?: BugFixes) => {
      const players = [{ army: 'orangeStar' as const, ai: true, gbaAiProfile: profileWith({}, { radiusFactor: 1 }) }, { army: 'blueMoon' as const }];
      const b = fixed(board(['. . . . C- . P-'], [['infantry', 0, 0, 0]], { ...aw1, players }), fixBugs);
      const a = b.actor(1);
      return footGoal(a, searchFlood(a), false);
    };
    expect([goal(), goal(['travelLimit'])]).toEqual([4, -1]);
  });
});
