/** The three source games. Every rule, stat and asset is tagged with one. */
export const GAMES = ['aw1', 'aw2', 'awds'] as const;
export type GameId = (typeof GAMES)[number];

/** Union of the unit types across the three games. Not every game has every type. */
export const UNIT_TYPES = [
  'infantry',
  'mech',
  'recon',
  'tank',
  'mdTank',
  'neotank',
  'megatank',
  'apc',
  'artillery',
  'rockets',
  'antiAir',
  'missiles',
  'piperunner',
  'fighter',
  'bomber',
  'stealth',
  'blackBomb',
  'bCopter',
  'tCopter',
  'battleship',
  'cruiser',
  'lander',
  'sub',
  'blackBoat',
  'carrier',
  'oozium',
] as const;
export type UnitTypeId = (typeof UNIT_TYPES)[number];

/** Union of the map terrains across the three games. */
export const TERRAINS = [
  'plain',
  'river',
  'mountain',
  'wood',
  'road',
  'bridge',
  'sea',
  'shoal',
  'reef',
  'pipe',
  'pipeSeam',
  'brokenSeam',
  'silo',
  'siloUsed',
  'city',
  'base',
  'airport',
  'port',
  'hq',
  'lab',
  'comTower',
  /** Part of a special structure (Black Cannon, Laser, Deathray...): impassable, no defense. */
  'structure',
] as const;
export type TerrainId = (typeof TERRAINS)[number];

export const ARMIES = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole'] as const;
export type Army = (typeof ARMIES)[number];

/** Terrains that can be owned and captured. */
export const PROPERTY_TERRAINS: ReadonlySet<TerrainId> = new Set([
  'city',
  'base',
  'airport',
  'port',
  'hq',
  'lab',
  'comTower',
]);

/** Movement classes; each is a row of a movement cost chart (Dual Strike order). */
export const MOVE_TYPES = ['foot', 'boots', 'treads', 'tires', 'air', 'sea', 'lander', 'pipe', 'oozium'] as const;
export type MoveType = (typeof MOVE_TYPES)[number];

export const WEATHERS = ['clear', 'rain', 'snow', 'sandstorm'] as const;
export type Weather = (typeof WEATHERS)[number];

/** Landscape of the battle screen's backgrounds (Dual Strike's map tilesets 0-3). */
export const LANDSCAPES = ['normal', 'snow', 'desert', 'wasteland'] as const;
export type Landscape = (typeof LANDSCAPES)[number];

/** Player slot on a map: 0-based, up to 4 armies (5 in AW2 maps is not supported). */
export type PlayerIndex = number;
