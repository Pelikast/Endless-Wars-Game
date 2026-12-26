/** The shapes shared by the generator: what is drawn from a seed, and what comes out of it. */
import type { GameId, MapDef, Weather } from '@awm/engine';

export const FAMILIES = ['plains', 'highlands', 'river', 'coast', 'islands', 'passes', 'battle'] as const;
export type Family = (typeof FAMILIES)[number];

export type SizeClass = 'small' | 'medium';
export type Economy = 'poor' | 'normal' | 'rich';
/** How the two halves answer each other: across a mirror line, or by a half turn. */
export type Symmetry = 'mirror' | 'rotate';

/** Everything drawn once from a seed: the layout attempts that follow share it. */
export interface Plan {
  seed: number;
  family: Family;
  base: GameId;
  size: SizeClass;
  width: number;
  height: number;
  /** The armies face each other from the top and bottom instead of the left and right. */
  vertical: boolean;
  symmetry: Symmetry;
  /** Army 1 (the person) starts at the far end of the axis instead of the near one; the second flips across it. */
  flipAlong: boolean;
  flipAcross: boolean;
  economy: Economy;
  fog: boolean;
  weather: Weather;
  silos: boolean;
  comTowers: boolean;
  airports: boolean;
  /** CO keys ("aw2:andy"), army 1 then army 2. */
  cos: [string, string];
  /** Army colours, army 1 then army 2. */
  armies: [string, string];
}

/** What a challenge is made of, for the variety between one day and the next. */
export interface Features {
  family: Family;
  base: GameId;
  size: SizeClass;
  width: number;
  height: number;
  cos: [string, string];
  economy: Economy;
  fog: boolean;
  weather: Weather;
  silos: boolean;
  comTowers: boolean;
  airports: boolean;
  ports: boolean;
  /** Units stand on the map before the first turn. */
  predeployed: boolean;
}

export interface Challenge {
  seed: number;
  map: MapDef;
  family: Family;
  features: Features;
  /** Estimated edge of army 1 over army 2 from the layout, about -1 to 1 (0: even). */
  advantage: number;
  /** Extra strength given after the layout: above 0 to army 1 (the person), below 0 to army 2. */
  handicap: number;
}

export interface GenerateOptions {
  family?: Family;
  base?: GameId;
  size?: SizeClass;
  /** -MAX_HANDICAP to MAX_HANDICAP, 0 by default: the trials' way of evening out a layout. */
  handicap?: number;
}

export const MAX_HANDICAP = 3;
