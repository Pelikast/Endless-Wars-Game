import type { RankRule, RomMission } from '@awm/rom';

/**
 * Pars the rank bench (docs/research/ranks.md) proposes to relax where its
 * robot could not reach the S in Normal: the owner wants the S reachable on
 * every mission, with the original conditions changed only where that is
 * proven impossible (docs/PLAN.md, decision C1). The robot proved weaker than
 * a good player (AW2: 11 S out of 34), so a proposal is only a hint; it is
 * applied once the owner confirms it (`confirmed`). The mission card then
 * shows the relaxed par beside the game's.
 */
export interface ParAdjustment {
  /** The relaxed par: the best day the bench's robot measured, never more lenient. */
  par: number;
  /** Why, in one line (the bench's finding). */
  why: string;
  /** The owner confirmed it: the game is scored with this par. Absent: proposal only. */
  confirmed?: boolean;
}

export const PAR_ADJUSTMENTS: Readonly<Record<string, ParAdjustment>> = {
  'awds:237': { par: 20, why: 'Snow Hunters: no factory, 23 units guard the three Minicannons; best win day 20 (Impossible, seed 2).' },
  'awds:230:hard': { par: 29, why: 'Fog Rolls In (hard): a fogged war of attrition; best win day 29 (Hard seed 1, Impossible seed 1).' },
  'aw2:147': { par: 10, why: 'Tanks!!!: fog, ten Md Tanks; best win day 10 (Hard seed 3: A 279 at par 8).' },
  'aw2:147:hard': { par: 10, why: 'Tanks!!! (hard): best win day 10 (Hard seeds 1 and 3: A 271 and 278 at par 7).' },
  'aw2:153': { par: 24, why: 'Factory Blues: the factory sends units every day while Black Hole spares its seams; best win day 24 (Impossible seed 1: A 266 at par 15).' },
  'aw2:165': { par: 21, why: 'To the Rescue: four Lasers across a 28 × 28 map; best win day 21 (Hard seeds 1 and 3: A 257 at par 11).' },
};

/** The rank rule Endless Wars scores a mission with: the game's, its par relaxed when confirmed above. */
export function rankRule(mission: Pick<RomMission, 'id' | 'rank'>): RankRule | undefined {
  const adjusted = PAR_ADJUSTMENTS[mission.id];
  return mission.rank && adjusted?.confirmed ? { ...mission.rank, par: adjusted.par } : mission.rank;
}
