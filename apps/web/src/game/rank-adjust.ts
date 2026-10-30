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
  'awds:142': { par: 28, why: 'Sole Harbor (War Room): best win day 28 (Hard seed 1: A 264 at par 18, S 282 at par 28).' },
  'awds:143': { par: 22, why: 'Pivot Isle (War Room): best win day 22 (Hard seed 1: A 270 at par 15, S 285 at par 22).' },
  'aw2:109': { par: 21, why: 'Moji Island (War Room): best win day 21 (Hard seed 2: A 272 at par 14, S 288 at par 21).' },
  'aw2:147': { par: 10, why: 'Tanks!!!: fog, ten Md Tanks; best win day 10 (Hard seed 3: A 279 at par 8).' },
  'aw2:147:hard': { par: 10, why: 'Tanks!!! (hard): best win day 10 (Hard seeds 1 and 3: A 271 and 278 at par 7).' },
  'aw2:153': { par: 24, why: 'Factory Blues: the factory sends units every day while Black Hole spares its seams; best win day 24 (Impossible seed 1: A 266 at par 15).' },
  'aw2:165': { par: 21, why: 'To the Rescue: four Lasers across a 28 × 28 map; best win day 21 (Hard seeds 1 and 3: A 257 at par 11).' },
  'aw1:119': { par: 10, why: 'APC ABCs (training, A at best): best win day 10 (Impossible seed 1: B 821 at par 6, A 931 at par 10).' },
  'aw1:128': { par: 7, why: 'Special Intel (training, A at best): one unit each in the fog; best win day 7 (Hard seed 3: B 765 at par 3, A 985 at par 7).' },
  'aw1:130': { par: 14, why: 'Gunfighter!: best win day 14 without a loss (Impossible seed 1: A 935 at par 10, S 999 at par 14).' },
  'aw1:134': { par: 9, why: "Olaf's Navy: fog; best win day 9 (Impossible seed 1: A 922 at par 7, S 967 at par 9)." },
  'aw1:136': { par: 7, why: 'Max Strikes! (second): best win day 7 without a loss (Impossible seed 3: A 935 at par 5, S 999 at par 7).' },
  'aw1:136:hard': { par: 10, why: 'Max Strikes! (second, Advance Campaign): power and technique count 100; only win day 10 (Hard seeds 1 and 3: B 750 at par 4, S 999 at par 10).' },
  'aw1:139': { par: 12, why: 'History Lesson!: fog; best win day 12 without a loss (Impossible seed 2: A 945 at par 9, S 999 at par 12).' },
  'aw1:152': { par: 20, why: 'Naval Clash! (third): fog; win day 20 (Hard seed 1: B 796 at par 10, S 961 at par 20; the day-16 win lacks technique).' },
  'aw1:156': { par: 25, why: 'Battle Mystery! (first): fog; only win day 25 (Hard seed 1: B 685 at par 9, S 980 at par 25).' },
  'aw1:159': { par: 7, why: 'Andy Times Two!: Eagle allied, at the computer; best win day 7 (Hard and Impossible seed 2: A 904 at par 5, S 969 at par 7).' },
};

/** The rank rule Endless Wars scores a mission with: the game's, its par relaxed when confirmed above. */
export function rankRule(mission: Pick<RomMission, 'id' | 'rank'>): RankRule | undefined {
  const adjusted = PAR_ADJUSTMENTS[mission.id];
  return mission.rank && adjusted?.confirmed ? { ...mission.rank, par: adjusted.par } : mission.rank;
}
