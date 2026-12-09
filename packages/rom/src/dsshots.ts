import { codePath, type CodeStep } from './armsig.js';
import { readCodeSheet, type SheetPaths, type SpriteSheet } from './dsanim.js';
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

/** The cannon shot task's main function (US 0x020D9494), entry 0x24 of the script its caller loads. */
const CANNON: CodeStep[] = [{ literal: 0 }, { word: 0x24 }];
/** The volcano's tile list task (US 0x020D906C) names both the eruption's files and the rocks' colours. */
const VOLCANO = 0x400294c2;

/**
 * The animation files of the main module and the `/bmap` tiles and palettes of the second
 * screen's 2D path, from functions both builds share (US names `065`-`07c`, EU renumbered).
 */
const SHEETS: Record<keyof ShotKit, SheetPaths> = {
  // `SiloMissileLaunch_*`; the names from the missile's graphics loader.
  silo: { anim: codePath(0x707a6aca, { literal: 6 }), tiles: codePath(0xade51838, { literal: 2 }), palettes: [codePath(0xade51838, { literal: 3 })] },
  // `CannonShot_Get2dGraphicsFile`, `CannonShotTask_PlayMuzzleFlash`: palette file 06b holds two rows.
  blackCannon: {
    anim: codePath(0xe2e4117e, ...CANNON, { call: 5 }, { literal: 0 }),
    tiles: codePath(0xe2e4117e, ...CANNON, { call: 12 }, { literal: 0 }),
    palettes: [codePath(0xe2e4117e, ...CANNON, { literal: 5 })],
  },
  minicannon: {
    anim: codePath(0xe2e4117e, ...CANNON, { call: 5 }, { literal: 1 }),
    tiles: codePath(0xe2e4117e, ...CANNON, { call: 12 }, { literal: 1 }),
    palettes: [codePath(0xe2e4117e, ...CANNON, { literal: 5 })],
  },
  eruption: { anim: codePath(VOLCANO, { literal: 16 }), tiles: codePath(VOLCANO, { literal: 12 }), palettes: [codePath(VOLCANO, { literal: 13 })] },
  // `TileStrikeTask_*`: the rock's tiles from the strike task (entry 0x44 of its script).
  rock: { anim: codePath(0x4f28bf6e, { literal: 0 }), tiles: codePath(0xc42fecff, { literal: 0 }, { word: 0x44 }, { literal: 9 }), palettes: [codePath(VOLCANO, { literal: 6 })] },
  // `BlackBombBlast_Hit`.
  bomb: { anim: codePath(0x3456154e, { literal: 4 }), tiles: codePath(0x36cefeee, { literal: 9 }), palettes: [codePath(0x36cefeee, { literal: 6 })] },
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
  for (const [name, paths] of Object.entries(SHEETS) as [keyof ShotKit, SheetPaths][]) {
    const sheet = readCodeSheet(nds, paths);
    if (!sheet) return undefined;
    kit[name] = sheet;
  }
  const { silo, blackCannon, minicannon, eruption, rock, bomb } = kit;
  if (!silo || !blackCannon || !minicannon || !eruption || !rock || !bomb) return undefined;
  if (silo.animations.length < 4 || blackCannon.animations.length < 4 || minicannon.animations.length < 8 || rock.animations.length < 2) return undefined;
  return { silo, blackCannon, minicannon, eruption, rock, bomb };
}
