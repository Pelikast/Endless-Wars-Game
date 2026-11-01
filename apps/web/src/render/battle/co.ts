import { BATTLE_ANGRY, BATTLE_HAPPY, battleAir, type BattleKit } from '@awm/rom';
import { shownHp } from '@awm/engine';
import { ARMY_COLOURS, faceBack, tilePicture } from './pictures.js';
import { otherSide, type BattleSpec } from './spec.js';
import type { BattleFaces, BattleLine } from './view.js';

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

/**
 * Per side: the CO's faces (start and end moods, the army's colour behind), and the bubble with
 * the line said at the end when the CO ends happy or angry (null without a CO or its pictures).
 */
export function battleCast(kit: BattleKit, spec: BattleSpec): { faces: (BattleFaces | null)[]; lines: (BattleLine | null)[] } {
  const faces = spec.sides.map((s, i) => {
    const face = s.co ? kit.faces?.[s.co] : null;
    if (!face) return null;
    const [start, end] = moods(spec, i as 0 | 1);
    const pic = (m: number) => tilePicture(face.moods[m]!, 5, 6, face.palette, i === 1);
    const first = pic(start);
    return { start: first, end: start === end ? first : pic(end), back: faceBack(first, ARMY_COLOURS[s.army] ?? '#999', i === 1) };
  });
  const lines = spec.sides.map((s, i) => {
    const end = moods(spec, i as 0 | 1)[1];
    const q = kit.quotes;
    if (!q || end === NORMAL || !s.co || !faces[i]) return null;
    const line = pickLine(s.co, end);
    return {
      bubble: tilePicture(q.bubbles[i + (battleAir(s.type) ? 2 : 0)]!, 8, 4, q.palette),
      line: tilePicture(q.lines[line]!, 8, 4, q.palette),
    };
  });
  return { faces, lines };
}
