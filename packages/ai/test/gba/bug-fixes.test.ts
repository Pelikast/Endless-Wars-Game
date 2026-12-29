import { describe, expect, it } from 'vitest';
import { bugFixesOf, joinGuards, type BugFixes, type BugFixId, type UnitTypeId } from '@awm/engine';
import { scoreAttack } from '../../src/gba/attack.js';
import { gbaPurchase } from '../../src/gba/build.js';
import { soldierStep } from '../../src/gba/foot.js';
import { landerStep } from '../../src/gba/lander.js';
import { modeGoal, searchFlood } from '../../src/gba/modes.js';
import { threatOf } from '../../src/gba/threat.js';
import { emptyTransport } from '../../src/gba/transport.js';
import { STAY } from '../../src/ds/context.js';
import { board, drivenAway, idx, NoLuck, profileWith, type Board } from './setup.js';

/**
 * Each of the original games' bugs fixed alone: one probe per place that reproduces a bug, on AW1 rules
 * (which have them all). A probe's answer changes with its own fix only, and with the `true` of earlier
 * versions for the five fixes they had.
 */

type Placed = [UnitTypeId, number, number, number];
const place = (type: UnitTypeId, owner: number, x: number, y: number) => ({ type, owner, x, y });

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

const PROBES: [string, BugFixId, (fixBugs?: BugFixes) => unknown][] = [
  ['soldiers that do not fire (context.ts)', 'soldierFire', soldierFires],
  ['the wrapped attack score (attack.ts)', 'scoreWrap', attackScore],
  ['the phantom soldier hunted (modes.ts)', 'phantomCargo', phantomGoal],
  ['the phantom soldier’s threat (threat.ts)', 'phantomCargo', phantomThreat],
  ['the Landers’ counter (zones.ts)', 'landerCount', landerLands],
  ['the guard dropped by a join (objectives.ts)', 'joinGuard', guardAfterJoin],
  ['the soldier cap (build.ts)', 'neutralCap', soldierBought],
  ['the transport the map loaded (context.ts)', 'loadedByMap', mapLoadedApc],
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
