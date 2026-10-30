import type { RankRule, RomMission } from '@awm/rom';

/**
 * Pars relaxed where the rank bench (docs/research/ranks.md) shows the S out
 * of reach in Normal: the owner wants the S reachable on every mission, and
 * the original conditions changed only where that is proven impossible
 * (docs/PLAN.md, decision C1). Each par is the best day the bench's robot
 * measured, never more lenient; the mission card shows it beside the game's.
 */
export interface ParAdjustment {
  /** The relaxed par. */
  par: number;
  /** Why, in one line (the bench's finding). */
  why: string;
}

export const PAR_ADJUSTMENTS: Readonly<Record<string, ParAdjustment>> = {
  'awds:237': { par: 20, why: 'Snow Hunters: no factory, 23 units guard the three Minicannons; best win day 20 (Impossible, seed 2).' },
  'awds:230:hard': { par: 29, why: 'Fog Rolls In (hard): a fogged war of attrition; best win day 29 (Hard seed 1, Impossible seed 1).' },
};

/** The rank rule Endless Wars scores a mission with: the game's, its par relaxed when listed above. */
export function rankRule(mission: Pick<RomMission, 'id' | 'rank'>): RankRule | undefined {
  const adjusted = PAR_ADJUSTMENTS[mission.id];
  return mission.rank && adjusted ? { ...mission.rank, par: adjusted.par } : mission.rank;
}
