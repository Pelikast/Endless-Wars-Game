import { describe, expect, it } from 'vitest';
import { GAME_RULES, resolveRuleset } from '@awm/engine';
import { checkPlanCos, checkSeatPlan, type SeatPlan } from '../src/index.js';

/** The seat plan's checks (docs/MATCHES.md § 13.1). */

const H = (team: number) => ({ by: 'human', team });
const C = (team: number, extra: object = {}) => ({ by: 'computer', team, ...extra });

describe('checkSeatPlan', () => {
  it('accepts a plan with two humans and two teams, computer seats carrying COs', () => {
    expect(checkSeatPlan([H(0), H(1)], 2)).toEqual([H(0), H(1)]);
    const plan = checkSeatPlan([H(0), C(1, { co: 'aw2:andy', tagCo: null }), H(2), C(3, { co: null })], 4);
    expect(plan?.[1]).toEqual(C(1, { co: 'aw2:andy', tagCo: null }));
    expect(plan?.[3]).toEqual(C(3, { co: null }));
    expect(checkSeatPlan([H(0), H(0), C(1)], 3)).not.toBeNull();
  });

  it('refuses a wrong length or a number of armies outside 2 to 5', () => {
    expect(checkSeatPlan([H(0), H(1)], 3)).toBeNull();
    expect(checkSeatPlan([H(0), H(1), C(2)], 2)).toBeNull();
    expect(checkSeatPlan([H(0)], 1)).toBeNull();
    expect(checkSeatPlan([H(0), H(1), H(2), H(3), C(0), C(1)], 6)).toBeNull();
    expect(checkSeatPlan([H(0), H(1), H(2), H(3), C(0)], 5)).toHaveLength(5);
    expect(checkSeatPlan('plan', 2)).toBeNull();
  });

  it('needs two humans and two teams', () => {
    expect(checkSeatPlan([H(0), C(1)], 2)).toBeNull();
    expect(checkSeatPlan([H(2), H(2), C(2)], 3)).toBeNull();
  });

  it('refuses a bad team, a bad kind, and COs on a human seat', () => {
    expect(checkSeatPlan([H(0), H(5)], 2)).toBeNull();
    expect(checkSeatPlan([H(0), H(4)], 2)).toHaveLength(2);
    expect(checkSeatPlan([H(0), H(-1)], 2)).toBeNull();
    expect(checkSeatPlan([H(0), H(1.5)], 2)).toBeNull();
    expect(checkSeatPlan([H(0), { by: 'robot', team: 1 }], 2)).toBeNull();
    expect(checkSeatPlan([H(0), { by: 'human', team: 1, co: null }], 2)).toBeNull();
    expect(checkSeatPlan([H(0), H(1), { by: 'human', team: 1, tagCo: null }], 3)).toBeNull();
    expect(checkSeatPlan([H(0), H(1), null], 3)).toBeNull();
  });

  it('bounds the CO ids to 64 characters', () => {
    expect(checkSeatPlan([H(0), H(1), C(1, { co: 'x'.repeat(64) })], 3)).not.toBeNull();
    expect(checkSeatPlan([H(0), H(1), C(1, { co: 'x'.repeat(65) })], 3)).toBeNull();
    expect(checkSeatPlan([H(0), H(1), C(1, { tagCo: 5 })], 3)).toBeNull();
  });
});

describe('checkPlanCos', () => {
  const { cos } = resolveRuleset({ base: 'aw2' }, GAME_RULES);
  const plan = (co: string | null, tagCo: string | null): SeatPlan => [H(0), H(1), C(1, { co, tagCo })] as SeatPlan;
  it('knows the computer seats\' COs against the rules', () => {
    expect(checkPlanCos(plan('aw2:andy', null), cos)).toBeNull();
    expect(checkPlanCos(plan('aw2:nobody', null), cos)).toBe('co');
    expect(checkPlanCos(plan(null, 'aw2:nobody'), cos)).toBe('co');
    expect(checkPlanCos(plan(null, null), cos)).toBeNull();
  });
});
