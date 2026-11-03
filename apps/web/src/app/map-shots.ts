import { METEOR_FRAMES, ROCK_GAP } from '@awm/rom';
import type { Tile } from '@awm/ai';
import type { Shot, ShotHit } from '../game/shots.js';
import type { BoardView } from '../render/board.js';
import type { Camera } from '../render/camera.js';
import { ShotPictures } from '../render/shots/pictures.js';
import { BOLT_FADE_IN, BOLT_HOLD, BOLT_SECOND_FLASH, BOLT_STRIKE, meteorStartX, METEOR_STAY } from '../render/shots/strike-motion.js';
import { StrikePictures } from '../render/shots/strikes.js';
import { lengthOf, type TileAnimation } from '../render/tile-effects.js';
import { app } from './context.js';

/** Game pixels in a map tile. */
const TILE = 16;
/** Frames the tasks wait after a blast (`WAIT_FRAMES 60` of the silo scripts, 40 after a bomb or a volcano). */
const AFTER_MISSILE = 60;
const AFTER_BLAST = 40;
/** `ScreenShake_Start` and `ScreenFlash_Start` of each landing: frames and game pixels. */
const MISSILE_SHAKE = { frames: 60, amplitude: 2 };
const CANNON_SHAKE = { frames: 20, amplitude: 1 };
const ROCK_SHAKE = { frames: 8, amplitude: 1 };
const FLASH_FRAMES = 3;
/** Von Bolt's bolt: `ScreenFlash_Start(4, 0, 20)` and `ScreenShake_Start(2, 90)` as it strikes. */
const BOLT_FLASH = 12;
const BOLT_SHAKE = { frames: 90, amplitude: 2 };
/** The shake under the landed meteor (AW2 `gUnknown_08581608`: offsets of up to 7 pixels). */
const METEOR_SHAKE_AMPLITUDE = 4;
/** The rock starts 16 pixels below the view's top (`TileStrikeTask_Init2d`). */
const ROCK_START = 16;

let pictures: ShotPictures | null = null;
let picturesKit: unknown = null;
let strikePictures: StrikePictures | null = null;
let strikeKits: readonly unknown[] = [];

/**
 * Plays the shots of an action on the board one after the other, as Dual Strike's tasks do: the
 * view goes to the silo, the missile leaves, the view goes to the target, the missile lands and
 * blows up; a cannon flashes, then its shell lands on its target; the volcano erupts, then rocks
 * fall one after the other. `sound` plays a sound kit effect.
 */
export function playShots(board: BoardView, camera: Camera, shots: readonly Shot[], sound: (use: string) => void): void {
  const kit = app.battleKit?.shots;
  if (!pictures || picturesKit !== kit) {
    pictures = new ShotPictures(kit);
    picturesKit = kit;
  }
  const bolt = app.battleKit?.powers?.bolt;
  const meteor = app.artKits.find((k) => k.meteor)?.meteor;
  if (!strikePictures || strikeKits[0] !== bolt || strikeKits[1] !== meteor) {
    strikePictures = new StrikePictures(bolt, meteor);
    strikeKits = [bolt, meteor];
  }
  const show = new ShotShow(board, camera, pictures, strikePictures, sound);
  board.whenStill(() => show.next(shots, 0));
}

class ShotShow {
  constructor(
    private readonly board: BoardView,
    private readonly camera: Camera,
    private readonly pictures: ShotPictures,
    private readonly strikes: StrikePictures,
    private readonly sound: (use: string) => void,
  ) {}

  /** Plays shot `i` and schedules the next once it is over. */
  next(shots: readonly Shot[], i: number): void {
    const shot = shots[i];
    if (!shot) return;
    const then = (frames: number) => this.board.cues.at(frames, () => this.next(shots, i + 1));
    switch (shot.kind) {
      case 'silo':
        return this.silo(shot, then);
      case 'bomb':
        return this.bomb(shot, then);
      case 'cannon':
        return this.cannon(shot, then);
      case 'volcano':
        return this.volcano(shot, then);
      case 'beam':
        return this.beam(shot, then);
      case 'bolt':
        return this.strikes.hasBolt ? this.bolt(shot, then) : this.blast(shot, then);
      case 'meteor':
        // Without AW1 or AW2, Dual Strike's bolt stands in for Sturm's meteor (he takes Von Bolt's music too).
        return this.strikes.hasMeteor ? this.meteor(shot, then) : this.strikes.hasBolt ? this.bolt(shot, then) : this.blast(shot, then);
    }
  }

  /** Scrolls the view to show a tile and a margin around it. */
  private look(tile: Tile): void {
    this.camera.ensureVisible(tile[0], tile[1], 2);
  }

  /** Game pixels from the view's top edge down to a tile's bottom (what a missile or a rock crosses). */
  private heightOver(tile: Tile): number {
    const c = this.camera;
    const top = Math.max(0, (c.insetTop - c.y) / c.tile) * TILE;
    return Math.max(TILE, (tile[1] + 1) * TILE - top);
  }

  private pop(hits: readonly ShotHit[]): void {
    for (const h of hits) this.board.popHp(h.tile, h.hp);
  }

  private silo(shot: Extract<Shot, { kind: 'silo' }>, then: (frames: number) => void): void {
    const fall = (delay: number) => {
      const to = shot.to;
      if (!to) return then(delay);
      this.board.cues.at(delay, () => {
        this.look(to);
        const falling = this.pictures.missileFall(this.heightOver(to));
        const land = lengthOf(falling.steps);
        this.board.effects.play(falling, to, 0, null, () => {
          this.board.shake(MISSILE_SHAKE.frames, MISSILE_SHAKE.amplitude);
          this.board.flash(FLASH_FRAMES);
          this.sound('missile:hit');
          this.pop(shot.hits);
        });
        const blast = this.pictures.missileBlast();
        this.board.effects.play(blast, to, land);
        then(land + lengthOf(blast.steps) + AFTER_MISSILE);
      });
    };
    const from = shot.from;
    if (!from) return fall(0);
    this.look(from);
    this.sound('missile');
    const flash = this.pictures.launchFlash();
    this.board.effects.play(flash, from);
    const rising = this.pictures.missileRise(this.heightOver(from));
    this.board.effects.play(rising, from);
    // The launch task waits for the flash, then 60 frames (`data_02168e48`).
    fall(Math.max(lengthOf(flash.steps), lengthOf(rising.steps)) + AFTER_MISSILE);
  }

  private bomb(shot: Extract<Shot, { kind: 'bomb' }>, then: (frames: number) => void): void {
    this.look(shot.at);
    const blast = this.pictures.bombBlast();
    this.board.effects.play(blast, shot.at);
    this.sound('missile:hit');
    this.pop(shot.hits);
    then(lengthOf(blast.steps) + AFTER_BLAST);
  }

  private cannon(shot: Extract<Shot, { kind: 'cannon' }>, then: (frames: number) => void): void {
    // `CannonShotTask_Start` looks one tile down and right of the cannon's corner.
    this.look([shot.at[0] + 1, shot.at[1] + 1]);
    this.sound('cannon');
    const flash = this.pictures.muzzleFlash(shot.type, shot.facing);
    this.board.effects.play(flash, shot.at);
    this.board.cues.at(lengthOf(flash.steps), () => {
      this.look(shot.target);
      const impact = this.pictures.impact(shot.type, shot.facing);
      this.board.effects.play(impact, shot.target);
      this.sound('cannon:hit');
      this.board.shake(CANNON_SHAKE.frames, CANNON_SHAKE.amplitude);
      this.board.flash(FLASH_FRAMES);
      this.pop(shot.hits);
      then(lengthOf(impact.steps));
    });
  }

  private volcano(shot: Extract<Shot, { kind: 'volcano' }>, then: (frames: number) => void): void {
    // `func_020d9234` looks one tile right and two down of the volcano's corner.
    this.look([shot.at[0] + 1, shot.at[1] + 2]);
    this.sound('volcano');
    const eruption = this.pictures.eruption();
    this.board.effects.play(eruption, shot.at);
    this.board.cues.at(lengthOf(eruption.steps), () => {
      let last = 0;
      shot.tiles.forEach((tile, i) => {
        this.board.cues.at(i * ROCK_GAP, () => {
          this.look(tile);
          const falling = this.pictures.rockFall(this.heightOver(tile) + ROCK_START);
          const impact = this.pictures.rockImpact();
          const land = lengthOf(falling.steps);
          this.board.effects.play(falling, tile, 0, null, () => {
            this.sound('volcano:rock');
            this.board.shake(ROCK_SHAKE.frames, ROCK_SHAKE.amplitude);
            this.pop(shot.hits.filter((h) => h.tile[0] === tile[0] && h.tile[1] === tile[1]));
          });
          this.board.effects.play(impact, tile, land);
          last = Math.max(last, i * ROCK_GAP + land + lengthOf(impact.steps));
        });
      });
      // The rocks are started before their fall is measured: the next shot waits for the longest.
      this.board.cues.at(shot.tiles.length * ROCK_GAP, () => then(Math.max(0, last - shot.tiles.length * ROCK_GAP) + AFTER_BLAST));
    });
  }

  private beam(shot: Extract<Shot, { kind: 'beam' }>, then: (frames: number) => void): void {
    this.look(shot.at);
    this.sound('cannon');
    let longest = 0;
    for (const tile of shot.tiles) {
      const impact: TileAnimation = this.pictures.impact('blackCannon', 'down');
      this.board.effects.play(impact, tile);
      longest = Math.max(longest, lengthOf(impact.steps));
    }
    this.board.flash(FLASH_FRAMES);
    this.board.shake(CANNON_SHAKE.frames, CANNON_SHAKE.amplitude);
    this.pop(shot.hits);
    then(longest + AFTER_BLAST);
  }

  /**
   * Von Bolt's bolt (`gExMachinaBoltScript`): two flashes as it gathers, then it strikes with a
   * flash and a shake, blends in, holds, plays its impact and blends out; the units are hit last.
   */
  private bolt(shot: Extract<Shot, { kind: 'bolt' | 'meteor' }>, then: (frames: number) => void): void {
    this.look(shot.at);
    this.sound('bolt:charge');
    this.board.flash(FLASH_FRAMES);
    this.board.cues.at(BOLT_SECOND_FLASH, () => this.board.flash(FLASH_FRAMES));
    this.board.cues.at(BOLT_STRIKE, () => {
      const strike = this.strikes.boltStrike();
      if (!strike) return this.blast(shot, then);
      this.sound('bolt');
      this.board.flash(BOLT_FLASH);
      this.board.shake(BOLT_SHAKE.frames, BOLT_SHAKE.amplitude);
      this.board.effects.play(strike, shot.at);
      this.board.effects.play(this.strikes.boltImpact(), shot.at, BOLT_FADE_IN + BOLT_HOLD);
      this.board.cues.at(lengthOf(strike.steps), () => {
        this.pop(shot.hits);
        then(0);
      });
    });
  }

  /** Sturm's meteor (AW2 `sub_0806AA80`): it flies onto the tile, the map shakes under it, then the units are hit. */
  private meteor(shot: Extract<Shot, { kind: 'meteor' }>, then: (frames: number) => void): void {
    this.look(shot.at);
    const c = this.camera;
    const fromMiddle = ((shot.at[0] + 0.5) * c.tile + c.x - c.viewW / 2) * (TILE / c.tile);
    const fall = this.strikes.meteorFall(meteorStartX(fromMiddle));
    if (!fall) return this.blast(shot, then);
    this.board.effects.play(fall, shot.at);
    this.board.cues.at(METEOR_FRAMES, () => this.board.shake(METEOR_STAY, METEOR_SHAKE_AMPLITUDE));
    this.board.cues.at(METEOR_FRAMES + METEOR_STAY, () => {
      this.pop(shot.hits);
      then(AFTER_BLAST);
    });
  }

  /** A strike without the ROM that draws it: our explosion on the tile, a flash and a shake. */
  private blast(shot: Extract<Shot, { kind: 'bolt' | 'meteor' }>, then: (frames: number) => void): void {
    this.look(shot.at);
    const blast = this.strikes.boltImpact();
    this.board.effects.play(blast, shot.at);
    this.board.flash(FLASH_FRAMES);
    this.board.shake(MISSILE_SHAKE.frames, MISSILE_SHAKE.amplitude);
    this.sound('missile:hit');
    this.pop(shot.hits);
    then(lengthOf(blast.steps) + AFTER_BLAST);
  }
}
