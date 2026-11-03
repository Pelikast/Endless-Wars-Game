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
  'aw2:155': { par: 30, why: 'Show Stopper: best win day 30 (Impossible seed 1: A 276 at par 23, S 286 at par 30).' },
  'aw2:159': { par: 18, why: 'Foul Play: best win day 18 (Impossible seed 2: A 270 at par 12, S 286 at par 18).' },
  'aw2:165': { par: 18, why: 'To the Rescue: best win day 18 (Extreme seed 2: A 259 at par 11, S 280 at par 18).' },
  'aw2:147:hard': { par: 10, why: 'Tanks!!! (hard): best win day 10 (Extreme seed 1: A 278 at par 7, S 292 at par 10).' },
  'aw2:165:hard': { par: 24, why: 'To the Rescue (hard): best win day 24 (Extreme seed 1: A 251 at par 11, S 290 at par 24).' },
  'aw2:108': { par: 15, why: 'Spann Island (War Room): best win day 15 (Extreme seed 1: A 276 at par 10, S 292 at par 15).' },
  'aw2:109': { par: 19, why: 'Moji Island (War Room): best win day 19 (Extreme seed 1: A 272 at par 14, S 283 at par 19).' },
  'aw2:110': { par: 21, why: 'Duo Falls (War Room): best win day 21 (Extreme seed 1: A 276 at par 16, S 286 at par 21).' },
  'aw2:112': { par: 20, why: 'Pivot Isle (War Room): best win day 20 (Extreme seed 1: A 272 at par 15, S 283 at par 20).' },
  'aw1:130': { par: 14, why: 'Gunfighter!: best win day 14 (Extreme seed 1: A 923 at par 10, S 988 at par 14).' },
  'aw1:131': { par: 18, why: 'Air Ace!: best win day 18 (Extreme seed 1: C 649 at par 6, S 979 at par 18).' },
  'aw1:132': { par: 19, why: 'Max Strikes! (first): best win day 19 (Extreme seed 1: B 712 at par 7, S 997 at par 19).' },
  'aw1:136': { par: 7, why: 'Max Strikes! (second): best win day 7 (Extreme seed 1: A 935 at par 5, S 999 at par 7).' },
  'aw1:140': { par: 13, why: "Sami's Debut!: best win day 13 (Extreme seed 1: A 915 at par 9, S 985 at par 13)." },
  'aw1:141': { par: 9, why: 'Kanbei Arrives!: best win day 9 (Extreme seed 2: A 855 at par 5, S 985 at par 9).' },
  'aw1:142': { par: 15, why: 'Mighty Kanbei!: best win day 15 (Extreme seed 2: B 762 at par 7, S 952 at par 15).' },
  'aw1:144': { par: 15, why: 'Divide & Conquer!: best win day 15 (Impossible seed 1: A 921 at par 12, S 961 at par 15).' },
  'aw1:145': { par: 12, why: 'Sami Marches On!: best win day 12 (Impossible seed 3: A 937 at par 10, S 967 at par 12).' },
  'aw1:147': { par: 15, why: 'Captain Drake! (first): best win day 15 (Impossible seed 1: A 924 at par 11, S 984 at par 15).' },
  'aw1:149': { par: 16, why: 'Captain Drake! (third): best win day 16 (Impossible seed 1: A 905 at par 12, S 960 at par 16).' },
  'aw1:159': { par: 12, why: 'Andy Times Two!: best win day 12 (Impossible seed 3: B 760 at par 5, S 990 at par 12).' },
  'aw1:130:hard': { par: 19, why: 'Gunfighter! (Advance Campaign): best win day 19 (Impossible seed 1: A 850 at par 10, S 999 at par 19).' },
  'aw1:138:hard': { par: 14, why: 'Blizzard Battle! (Advance Campaign): best win day 14 (Impossible seed 2: A 875 at par 8, S 999 at par 14).' },
  'aw1:142:hard': { par: 18, why: 'Mighty Kanbei! (Advance Campaign): best win day 18 (Extreme seed 1: B 670 at par 6, S 999 at par 18).' },
  'aw1:160:hard': { par: 61, why: 'Enigma (Advance Campaign): best win day 61 (Impossible seed 3: B 685 at par 21, S 999 at par 61; a 61-day par is hardly sensible).' },
  'aw1:122': { par: 12, why: 'Air Assault (training, A at best): best win day 12 (Impossible seed 2: B 747 at par 7, A 862 at par 12).' },
  'aw1:123': { par: 7, why: 'Air Defense (training, A at best): best win day 7 (Impossible seed 2: B 845 at par 5, A 910 at par 7).' },
  'aw1:126': { par: 18, why: 'Climate Status (training, A at best): best win day 18 (Extreme seed 2: B 666 at par 8, A 871 at par 18).' },
  'aw1:95': { par: 15, why: 'Spann Island (War Room): best win day 15 (Impossible seed 3: A 920 at par 10, S 999 at par 15).' },
  'aw1:98': { par: 24, why: 'Sole Harbor (War Room): best win day 24 (Extreme seed 2: A 905 at par 18, S 960 at par 24).' },
  'aw1:99': { par: 23, why: 'Pivot Isle (War Room): best win day 23 (Impossible seed 3: A 885 at par 15, S 970 at par 23).' },
};

/** The rank rule Endless Wars scores a mission with: the game's, its par relaxed when confirmed above. */
export function rankRule(mission: Pick<RomMission, 'id' | 'rank'>): RankRule | undefined {
  const adjusted = PAR_ADJUSTMENTS[mission.id];
  return mission.rank && adjusted?.confirmed ? { ...mission.rank, par: adjusted.par } : mission.rank;
}
