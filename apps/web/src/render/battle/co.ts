import { BATTLE_ANGRY, BATTLE_HAPPY } from '@awm/rom';
import { shownHp } from '@awm/engine';
import { otherSide, type BattleSpec } from './spec.js';

/** CO moods: the face shown before and after the fight. */
export const NORMAL = 0;
export const HAPPY = 1;
export const ANGRY = 2;
export type Mood = typeof NORMAL | typeof HAPPY | typeof ANGRY;

/**
 * The CO's face before and after the fight (`Battle_GetStartMood`, `Battle_GetSideMood`):
 * normal, happy (the other side was destroyed), angry (destroyed, far behind, or weak and
 * unable to hit back).
 */
export function moods(spec: BattleSpec, i: 0 | 1): [Mood, Mood] {
  const me = spec.sides[i];
  const other = spec.sides[otherSide(i)];
  if (!me.co) return [NORMAL, NORMAL];
  /** The side hits in this fight. */
  const fires = (k: number) => k === spec.attacker || spec.countered;
  let start: Mood;
  if (!fires(i) || !fires(otherSide(i))) start = fires(i) || shownHp(me.hpBefore) >= shownHp(other.hpBefore) + 3 ? NORMAL : ANGRY;
  else if (shownHp(me.hpBefore) <= 4 && shownHp(other.hpBefore) <= 4) start = ANGRY;
  else start = shownHp(me.hpBefore) + 4 <= shownHp(other.hpBefore) ? ANGRY : NORMAL;
  const end = me.hpAfter <= 0 ? ANGRY : other.hpAfter <= 0 ? HAPPY : shownHp(me.hpAfter) + 4 <= shownHp(other.hpAfter) ? ANGRY : NORMAL;
  return [start, end];
}

/**
 * The lines each CO draws from (`Battle_PickHappyQuote`, `Battle_PickAngryQuote`), as indices
 * in `BATTLE_HAPPY` / `BATTLE_ANGRY`, by Dual Strike CO id; the rest use the first three.
 */
const HAPPY_PICKS: Record<number, number[]> = { 9: [0, 4], 11: [3, 4], 12: [4], 13: [2, 3], 14: [3], 15: [4], 18: [0], 19: [0], 22: [0], 25: [0, 3], 26: [0, 3], 27: [3] };
const ANGRY_PICKS: Record<number, number[]> = {
  1: [1, 2], 2: [0, 2], 3: [0, 2], 6: [2, 3], 9: [0, 3], 11: [3], 12: [3], 13: [0, 2], 14: [3], 15: [3], 18: [0, 3], 19: [1, 2, 3], 20: [3], 22: [0, 3], 25: [1, 2], 26: [0, 2], 27: [1, 3],
};

/** The line a CO says at the end in a happy or angry mood, picked at random among its own. */
export function pickLine(co: number, mood: Exclude<Mood, typeof NORMAL>, random: () => number = Math.random): number {
  const picks = (mood === HAPPY ? HAPPY_PICKS : ANGRY_PICKS)[co] ?? [0, 1, 2];
  return (mood === HAPPY ? BATTLE_HAPPY : BATTLE_ANGRY)[picks[Math.floor(random() * picks.length)]!]!;
}
