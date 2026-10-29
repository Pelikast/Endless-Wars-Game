import type { UnitTypeId } from '@awm/engine';

/**
 * Frames from the start of a side's shots to the hit on the other side, from Dual Strike's HP
 * drain profiles (Battle_PickHpDrainProfiles; gBattleDrainProfile0-4, overlay 2 at 0x023698FC,
 * 20 bytes each: the shooters' hit list starts at the halfword at +4, the target's step list, where
 * the hit sprites and the HP loss start, at +6). A Sub uses profile 4 (100 → 220); an indirect
 * weapon (`BattleUnit.gun` 3) profile 2 (70 → 230), a burst (gun 2) profile 1 (60 → 110), a weapon
 * with a projectile (`BATTLE.unk_48`, our `shots`) profile 3 (100 → 220), the others profile 0
 * (60 → 110).
 */
export function impactDelay(type: UnitTypeId, gun: number, projectile: boolean): number {
  if (type === 'sub') return 120;
  if (gun === 3) return 160;
  if (gun === 2) return 50;
  return projectile ? 120 : 50;
}
