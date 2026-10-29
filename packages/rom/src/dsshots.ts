import { readSpriteSheet, type SpriteSheet } from './dsanim.js';
import type { NdsRom } from './nds.js';

/**
 * What Dual Strike draws on the map when something fires at it: the silo's missile
 * (sturmds `SiloMissileLaunch_*`, `SiloMissileFall_*`, `SiloMissile_Explode`), the Black
 * Cannon's and Minicannon's shots (`CannonShotTask_*`), the volcano's eruption and falling rocks
 * (`TileListTask_PlayEffect`, `TileStrikeTask_*`) and the Black Bomb's blast (`BlackBombBlast_Hit`).
 * Kept on the device with the battle kit.
 */
export interface ShotKit {
  /** Animations: 0 the launch flash (once), 1 the missile rising and 2 falling (loop), 3 the blast. */
  silo: SpriteSheet;
  /** Animations by facing (`CannonShot_GetFacingAnim`: 0, 1, 4, 5 for down, up, left, right): the muzzle flash, and the impact 2 after it. */
  blackCannon: SpriteSheet;
  minicannon: SpriteSheet;
  /** The eruption over the volcano (one animation). */
  eruption: SpriteSheet;
  /** A rock: 0 falling (loop), 1 its impact. */
  rock: SpriteSheet;
  /** The Black Bomb's blast (one animation). */
  bomb: SpriteSheet;
}

/** Animation files of the US ROM's main module, with their `/bmap` tiles and palettes (second screen's 2D path). */
const SHEETS: Record<keyof ShotKit, { anim: number; tiles: string; palettes: string[] }> = {
  silo: { anim: 0x0213dd38, tiles: '065', palettes: ['066'] },
  // `CannonShot_Get2dGraphicsFile`, `CannonShotTask_PlayMuzzleFlash`: palette file 06b holds two rows.
  blackCannon: { anim: 0x0213fe0c, tiles: '068', palettes: ['06b'] },
  minicannon: { anim: 0x021400d8, tiles: '06a', palettes: ['06b'] },
  eruption: { anim: 0x021480e0, tiles: '07b', palettes: ['07c'] },
  rock: { anim: 0x02148eec, tiles: '079', palettes: ['07c'] },
  bomb: { anim: 0x0213d11c, tiles: '05f', palettes: ['060'] },
};

/** Pixels the missile moves each frame: up when launched, down when it falls (`SiloMissile*_Update`). */
export const MISSILE_RISE = 5;
export const MISSILE_FALL = 8;
/** Pixels a volcano rock falls each frame (`TileStrikeTask_UpdateFall2d`), from 16 below the view's top. */
export const ROCK_FALL = 10;
/** Frames between two rocks (the tile list script waits 12 after each start). */
export const ROCK_GAP = 12;
/** Pixel offset of a cannon's muzzle from its top-left tile (`CannonShot_GetMuzzleOffset`). */
export const MUZZLE_OFFSET: Record<'blackCannon' | 'minicannon', [number, number]> = { blackCannon: [24, 48], minicannon: [8, 16] };
/** The eruption plays 32 pixels right and 8 down of the volcano's top-left tile (`TileListTask_PlayEffect`). */
export const ERUPTION_OFFSET: [number, number] = [32, 8];

/** `CannonShot_GetFacingAnim`: the first animation of a facing (`FACINGS` order: down, up, left, right). */
export const CANNON_FACING_ANIMATION = [0, 1, 4, 5] as const;

export function readDsShots(nds: NdsRom): ShotKit | undefined {
  const kit: Partial<ShotKit> = {};
  for (const [name, def] of Object.entries(SHEETS) as [keyof ShotKit, (typeof SHEETS)[keyof ShotKit]][]) {
    const sheet = readSpriteSheet(nds, def.anim, def.tiles, def.palettes);
    if (!sheet) return undefined;
    kit[name] = sheet;
  }
  const { silo, blackCannon, minicannon, eruption, rock, bomb } = kit;
  if (!silo || !blackCannon || !minicannon || !eruption || !rock || !bomb) return undefined;
  if (silo.animations.length < 4 || blackCannon.animations.length < 4 || minicannon.animations.length < 8 || rock.animations.length < 2) return undefined;
  return { silo, blackCannon, minicannon, eruption, rock, bomb };
}
