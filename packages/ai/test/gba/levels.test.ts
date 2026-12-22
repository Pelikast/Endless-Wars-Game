import { describe, expect, it } from 'vitest';
import type { UnitTypeId } from '@awm/engine';
import { forecast } from '../../src/options.js';
import { pickAttack, scoreAttack } from '../../src/gba/attack.js';
import { gbaPurchase } from '../../src/gba/build.js';
import { rowOf } from '../../src/gba/context.js';
import { threatOf } from '../../src/gba/threat.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { DsRng } from '../../src/ds/random.js';
import type { LevelOptions } from '../../src/level-options.js';
import { board, idx, NoLuck, profileWith } from './setup.js';

/** The tank (unit 1, owner 0) against the unit at (x, y) from `stand`, luck off: [HP% dealt, HP% lost]. */
function trade(b: ReturnType<typeof board>, stand: [number, number], x: number, y: number): [number, number] {
  const target = b.s.units.find((u) => u.x === x && u.y === y)!;
  const f = forecast(b.s, b.rules, b.s.units[0]!, stand[0], stand[1], target)!;
  return [Math.min(f.damage, target.hp), f.counter ?? 0];
}

const withOptions = (b: ReturnType<typeof board>, options: LevelOptions) => {
  b.t.options = options;
  return b;
};

describe('GBA AI under a level (level-options.ts)', () => {
  it('a fearless level sees no threat; Hard rolls careful at least half the time', () => {
    const units: [UnitTypeId, number, number, number][] = [['tank', 0, 0, 0]];
    const threat: [UnitTypeId, number, number, number][] = [['tank', 0, 0, 0], ['tank', 1, 3, 0]];
    expect(threatOf(board(['. . . .'], threat).actor(1)).some((v) => v === 1)).toBe(true);
    expect(threatOf(withOptions(board(['. . . .'], threat), { fearless: true }).actor(1)).every((v) => v === 0)).toBe(true);
    const hard = withOptions(board(['. .'], units), { careful: 50 }).t;
    expect([rowOf(hard, 'tank').careful, rowOf(hard, 'artillery').careful]).toEqual([50, 100]);
    expect(rowOf(board(['. .'], units).t, 'tank').careful).toBe(10);
  });

  it('any trade: no risk cut-off and only the HP dealt counts', () => {
    const units: [UnitTypeId, number, number, number][] = [['tank', 0, 0, 0], ['tank', 1, 2, 0]];
    const b = withOptions(board(['. . .'], units, { players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profileWith({ tank: { risk: 20 } }) }, { army: 'blueMoon' }] }), { anyTrade: true });
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [dealt] = trade(b, [1, 0], 2, 0);
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(dealt * 6);
  });

  it('any trade: a hurt APC keeps its priority, as at Normal (the raw HP dealt, not capped to the HP left)', () => {
    const b = withOptions(board(['. . .'], [['tank', 0, 0, 0], ['apc', 1, 2, 0]], { rules: { base: 'aw1' } }), { anyTrade: true });
    const apc = b.s.units[1]!;
    const score = () => {
      const a = b.actor(1);
      a.rng = new NoLuck(0);
      return scoreAttack(a, idx(b, 1, 0), apc);
    };
    // AW1 scores an APC 187 per HP% dealt. The full one takes 67; the hurt one dies, and counts the 72 the shot
    // forecasts (more than at full HP: its terrain star protects it less), not its 30 HP left.
    expect(score()).toBe(67 * 187);
    apc.hp = 30;
    expect(score()).toBe(72 * 187);
  });

  it('a stray level sometimes strikes another target than the best, the same one for the same draws', () => {
    const b = withOptions(board(['. . . . .', '. . . . .'], [['artillery', 0, 0, 0], ['infantry', 1, 1, 1], ['tank', 1, 2, 0]]), { stray: 100 });
    const picks = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const pick = () => {
        const a = b.actor(1);
        a.rng = new DsRng(seed);
        return JSON.stringify(pickAttack(a));
      };
      expect(pick()).toBe(pick());
      picks.add(pick());
    }
    expect(picks.size).toBe(2);
  });

  it('steady fire: an indirect unit fires whatever its roll against row[0]', () => {
    // row[0] = 1: the original fires on a roll of 0 only (and refuses a trade losing 1 HP% or more, which the artillery never does).
    const units = [{ type: 'artillery' as const, owner: 0, x: 0, y: 0, aiMode: 0 }, { type: 'infantry' as const, owner: 1, x: 2, y: 0 }];
    const b = board(['. . . H1'], [], { units, players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profileWith({ artillery: { risk: 1 } }) }, { army: 'blueMoon' }] });
    expect(gbaNextAction(b.s, b.rules, 'aw2')).toEqual({ type: 'endTurn' });
    expect(gbaNextAction(b.s, b.rules, 'aw2', { steadyFire: true })).toMatchObject({ type: 'move', unit: 1, then: { type: 'attack', x: 2, y: 0 } });
  });

  it('no powers: the power checks are skipped', () => {
    const b = board(['. . . . . . H1'], [['tank', 0, 0, 0], ['infantry', 1, 6, 0]], {
      rules: { base: 'aw1' },
      players: [{ army: 'greenEarth', co: 'aw1:eagle', ai: true }, { army: 'blueMoon', ai: true }],
    });
    b.s.players[0]!.charge = 1_000_000;
    b.s.units[0]!.done = true;
    expect(gbaNextAction(b.s, b.rules, 'aw1')).toEqual({ type: 'power', which: 'power' });
    expect(gbaNextAction(b.s, b.rules, 'aw1', { noPowers: true })).not.toEqual({ type: 'power', which: 'power' });
  });

  it('plain purchases skip the transports, and nothing dearer than the cap is bought', () => {
    const rows = ['H0 b0 . . . . . . . H1', '. . . . . . . . . .'];
    const infantry = Array.from({ length: 5 }, (_, i): [UnitTypeId, number, number, number] => ['infantry', 0, i, 1]);
    const game = (profile: ReturnType<typeof profileWith>, options: LevelOptions, units = infantry) => {
      const b = withOptions(board(rows, units, { players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profile }, { army: 'blueMoon' }] }), options);
      b.s.players[0]!.funds = 50000;
      return gbaPurchase(b.t);
    };
    expect(game(profileWith({}, { apcQuota: 30 }), {})).toMatchObject({ unitType: 'apc' });
    expect(game(profileWith({}, { apcQuota: 30 }), { plainBuys: true })).not.toMatchObject({ unitType: 'apc' });
    const noTransport = profileWith({}, { apcQuota: 0, apcQuotaAirport: 0, tCopterQuota: 0, landerQuota: 0 });
    // Tanks, Md Tanks and Artillery are dearer than 5000: the Recon is the composition's choice.
    expect(game(noTransport, { maxBuyCost: 5000 }, [...infantry, ['tank', 0, 5, 1]])).toMatchObject({ unitType: 'recon' });
  });

  it('a woken mode 0 unit hunts an enemy within two turns at a wake of 2 and still waits for a farther one', () => {
    const place = (x: number) => ({ units: [{ type: 'tank' as const, owner: 0, x: 0, y: 0, aiMode: 0 }, { type: 'infantry' as const, owner: 1, x, y: 1 }] });
    const near = board(['. . . . . . . . . . . . . . . . . . . H1', '. . . . . . . . . . . . . . . . . . . .'], [], place(11));
    expect(gbaNextAction(near.s, near.rules, 'aw2')).toEqual({ type: 'endTurn' });
    expect(gbaNextAction(near.s, near.rules, 'aw2', { wake: 2 })).toMatchObject({ type: 'move', unit: 1, then: { type: 'wait' } });
    const far = board(['. . . . . . . . . . . . . . . . . . . H1', '. . . . . . . . . . . . . . . . . . . .'], [], place(19));
    expect(gbaNextAction(far.s, far.rules, 'aw2', { wake: 2 })).toEqual({ type: 'endTurn' });
  });

  it('a woken soldier with nothing to capture hunts as far as its own wake says', () => {
    const units = { units: [{ type: 'infantry' as const, owner: 0, x: 0, y: 0 }, { type: 'infantry' as const, owner: 1, x: 15, y: 1 }] };
    const b = board(['. . . . . . . . . . . . . . . .', '. . . . . . . . . . . . . . . .'], [], units);
    expect(gbaNextAction(b.s, b.rules, 'aw2', { wake: 99 })).toEqual({ type: 'endTurn' });
    expect(gbaNextAction(b.s, b.rules, 'aw2', { soldierWake: 99 })).toMatchObject({ type: 'move', unit: 1, then: { type: 'wait' } });
  });
});
