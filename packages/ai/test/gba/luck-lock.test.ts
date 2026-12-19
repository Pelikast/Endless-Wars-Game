import { describe, expect, it } from 'vitest';
import { battleSides, resolveBattleWith, rollingLuck, type Combatant } from '@awm/engine';
import { movedTo } from '../../src/options.js';
import { scoreAttack } from '../../src/gba/attack.js';
import { DsRng } from '../../src/ds/random.js';
import { board, idx } from './setup.js';

/** A luck source that records every draw and answers the top of the range. */
class CountingLuck extends DsRng {
  draws = 0;
  override below(range: number): number {
    this.draws++;
    return range - 1;
  }
}

/** The tank (unit 1) at (1, 0) against the tank at (2, 0), as the estimate sees them: the score's `dealt` and `lost`, from the sides given. */
function estimate(b: ReturnType<typeof board>, locked: boolean, luck: (range: number) => number) {
  const target = b.s.units[1]!;
  const sides = battleSides(b.s, b.rules, movedTo(b.s.units[0]!, 1, 0), target)!;
  const mark = (c: Combatant): Combatant => (locked ? { ...c, luckLocked: true } : rollingLuck(c));
  return resolveBattleWith(b.rules.base, mark(sides.attacker), mark(sides.defender), sides.canCounter, luck, sides.defenderFirst);
}

describe.each(['aw1', 'aw2'] as const)('the mission luck lock in the %s computer player\'s attack score', (game) => {
  const lockedBoard = (luckLock?: { day: number; player: number }) =>
    board(['. . . .'], [['tank', 0, 0, 0], ['tank', 1, 2, 0]], { rules: { base: game }, ...(luckLock ? { luckLock } : {}) });

  it('does nothing before the lock engages', () => {
    const b = lockedBoard({ day: 2, player: 0 });
    const a = b.actor(1);
    const luck = new CountingLuck(0);
    a.rng = luck;
    scoreAttack(a, idx(b, 1, 0), b.s.units[1]!);
    expect(luck.draws).toBeGreaterThan(0);
  });

  if (game === 'aw1') {
    it('takes the locked damage (base + 5) and draws no luck', () => {
      const b = lockedBoard({ day: 1, player: 0 });
      expect(b.s.luckLocked).toBe(true);
      const a = b.actor(1);
      const luck = new CountingLuck(0);
      a.rng = luck;
      const r = estimate(b, true, () => {
        throw new Error('drew luck');
      });
      const score = scoreAttack(a, idx(b, 1, 0), b.s.units[1]!);
      expect(luck.draws).toBe(0);
      // The same blow as the estimate computed by hand: a locked tank deals its base + 5, unlike any roll.
      expect(score).toBe((r.defenderHpLost * 68 - 34 * r.attackerHpLost) & 0xffff);
    });
  } else {
    it('still rolls the luck: the forecast of AW2 is not read through the flag', () => {
      const b = lockedBoard({ day: 1, player: 0 });
      expect(b.s.luckLocked).toBe(true);
      const a = b.actor(1);
      const luck = new CountingLuck(0);
      a.rng = luck;
      const score = scoreAttack(a, idx(b, 1, 0), b.s.units[1]!);
      expect(luck.draws).toBeGreaterThan(0);
      const r = estimate(b, false, (range) => range - 1);
      expect(score).toBe(Math.max(0, r.defenderHpLost * 6 - 6 * r.attackerHpLost));
    });
  }
});
