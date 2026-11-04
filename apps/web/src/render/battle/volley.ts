import { shownHp, type UnitTypeId } from '@awm/engine';
import { battleAir, type BattleUnit } from '@awm/rom';
import type { PieceKind } from './view.js';

/** Who fires on the battle screen and where each shot lands, as Dual Strike's hit lists decide it (`Battle_TaskUpdate`). */

/** Figures a side shows at `hp` (on 100): one per 2 HP shown, rounded up (`SHOWN_HP`); a large figure stands alone. */
export const figuresFor = (u: BattleUnit, hp: number): number => (hp <= 0 ? 0 : u.single ? 1 : Math.ceil(shownHp(hp) / 2));

/**
 * Which of its scripts a side fires by (`BattleLayer.fire`, `BattleFlash.scripts`;
 * `Battle_GetAirGroundMatchup`): 0 both at the same altitude, 1 from the ground at the air, 2 from
 * the air at the ground. The infantry aims up at aircraft, the Anti-Air's flashes leave its barrels' tips.
 */
export function matchup(me: UnitTypeId, them: UnitTypeId): 0 | 1 | 2 {
  const [meAir, themAir] = [battleAir(me), battleAir(them)];
  return meAir === themAir ? 0 : meAir ? 2 : 1;
}

/** What weapon `w`'s flashes and sparks are: a rapid-fire weapon's (`gun` 2, which the game hits with its light hit sound) are gunfire. */
export const fireKind = <K extends 'muzzle' | 'spark'>(unit: BattleUnit, w: 0 | 1, kind: K): K | Extract<PieceKind, 'gunfire'> => (unit.gun[w] === 2 ? 'gunfire' : kind);

/**
 * Shots a side fires with `standing` figures at `hp`: each standing figure fires once; a large
 * figure fires once per 2 HP shown, each from its own gun (`BattleFighterTask_SpawnStep`).
 */
export function shotsFired(u: BattleUnit, standing: number, hp: number): number {
  if (standing <= 0 || hp <= 0) return 0;
  return u.single ? Math.min(5, Math.ceil(shownHp(hp) / 2)) : standing;
}

/**
 * The target's figure each of `shots` shots lands on, among `targets` standing: shot i on figure i
 * (`func_ov002_023552d0`: the shooters' and the target's step lists share their key offsets), the
 * shots going round again when they outnumber the figures. A lone survivor's single shot hits one figure.
 */
export function shotTargets(shots: number, targets: number): number[] {
  return targets > 0 ? Array.from({ length: shots }, (_, i) => i % targets) : [];
}
