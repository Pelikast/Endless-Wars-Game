import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, RepeatWrapping, type Texture } from 'three';
import type { Landscape } from '@awm/engine';
import { battleAir, type BattleKit } from '@awm/rom';
import { backgroundShift, paintBackboard, paintCloudFloor } from '../../battle/background.js';
import { HORIZON } from '../../battle/screen.js';
import type { BattleSideSpec } from '../../battle/spec.js';
import { sharpTexture } from '../pictures.js';
import { BASE_Y } from '../terrain.js';
import { BACKBOARD_HEIGHT, type BattleLayout } from './layout.js';

/**
 * The battle screen's backgrounds as a diorama's painted boards: each side's picture above the
 * horizon (its backdrop over its sky; a flying side's sea of clouds) on a board standing on its
 * plinth's back edge, as wide as the plinth, cut square at about the plinth's depth, with a
 * board's thickness behind it; the gap between the plinths runs between the boards too. Each
 * shows the columns of its half of the battle screen next to the middle, as the battle screen
 * does; a flying side's clouds pass by, and run on from its board over its floor: the game shows
 * no land under aircraft, so the side's block is a painted one, not a plinth of its tile. Each
 * side's boards are one group (`sides`, in the block's own tiles), which slides and shakes whole.
 */

/** Tiles per board pixel: the picture's rows fill the board's height. */
const PX = BACKBOARD_HEIGHT / HORIZON;
/** The board's thickness behind its picture (tiles), and how far its picture stands behind the plinth's back edge (no flicker against the ground). */
const THICKNESS = 0.14;
const BEHIND = 0.01;
/** How far the picture's foot goes below the ground at the back edge (the water's surface lies a little lower). */
const SINK = 0.1;

interface Board {
  picture: Mesh<PlaneGeometry, MeshBasicMaterial>;
  texture: Texture;
  /** Where its columns start (a share of the picture's width) and how they scroll with the battle's frame. */
  start: number;
  scroll: (t: number) => number;
}

export class Backdrop {
  /** Each side's block: its boards, and its plinth once set in it. */
  readonly sides: [Group, Group] = [new Group(), new Group()];
  /** The sides that fly over a painted floor of clouds (`paintCloudFloor`): they take no plinth. */
  readonly clouds: [boolean, boolean] = [false, false];
  private readonly boards: Board[] = [];
  private readonly wood = new MeshLambertMaterial({ color: 0x5c4532 });
  private readonly blocks: Mesh<BoxGeometry, MeshLambertMaterial>[] = [];

  constructor(kit: BattleKit, landscape: Landscape | undefined, sides: readonly [BattleSideSpec, BattleSideSpec], layout: BattleLayout) {
    sides.forEach((spec, at) => {
      const i = at as 0 | 1;
      const c = document.createElement('canvas');
      paintBackboard(c, kit, landscape, spec);
      const width = layout.widths[i];
      const tall = BACKBOARD_HEIGHT + SINK;
      const board = this.strip(c, spec, i, width);
      // The picture's bottom rows (the horizon) at the ground; its sunk foot repeats them under it.
      board.texture.repeat.y = tall / BACKBOARD_HEIGHT;
      board.texture.offset.y = -SINK / BACKBOARD_HEIGHT;
      board.picture.scale.set(width, tall, 1);
      board.picture.position.set(width / 2, -SINK + tall / 2, -BEHIND);
      this.block(i, width, BACKBOARD_HEIGHT - BASE_Y, THICKNESS).position.set(width / 2, (BACKBOARD_HEIGHT + BASE_Y) / 2, -BEHIND - THICKNESS / 2 - 0.001);
      const under = document.createElement('canvas');
      if (!paintCloudFloor(under, kit, landscape, spec)) return;
      this.clouds[i] = true;
      // Laid flat from the board's foot to the block's front, over a block of the boards' wood.
      const floor = this.strip(under, spec, i, width);
      floor.picture.rotation.x = -Math.PI / 2;
      floor.picture.scale.set(width, layout.depth, 1);
      floor.picture.position.set(width / 2, 0, layout.depth / 2);
      this.block(i, width, -BASE_Y - BEHIND, layout.depth).position.set(width / 2, (BASE_Y - BEHIND) / 2, layout.depth / 2);
    });
  }

  /**
   * A picture of side `i`'s (256 columns of the battle screen) on a board `width` tiles wide, set
   * in its block: the left side's ends at the middle of the battle screen (its column 128), the
   * right one's starts there.
   */
  private strip(c: HTMLCanvasElement, spec: BattleSideSpec, i: 0 | 1, width: number): Board {
    const texture = sharpTexture(c);
    texture.wrapS = RepeatWrapping;
    const columns = width / PX;
    texture.repeat.set(columns / c.width, 1);
    const start = i === 0 ? 0.5 - columns / c.width : 0.5;
    texture.offset.x = start;
    const picture = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: texture }));
    this.sides[i].add(picture);
    const flies = battleAir(spec.type);
    const board = { picture, texture, start, scroll: (t: number) => (flies ? (backgroundShift(spec, t) * (i === 0 ? 1 : -1)) / c.width : 0) };
    this.boards.push(board);
    return board;
  }

  /** A wooden block of side `i`'s: a board's back, the body under a painted floor. */
  private block(i: 0 | 1, width: number, height: number, depth: number): Mesh<BoxGeometry, MeshLambertMaterial> {
    const block = new Mesh(new BoxGeometry(width, height, depth), this.wood);
    this.sides[i].add(block);
    this.blocks.push(block);
    return block;
  }

  /** Scrolls a flying side's clouds to the battle's frame `t`. */
  step(t: number): void {
    for (const b of this.boards) b.texture.offset.x = b.start + b.scroll(t);
  }

  dispose(): void {
    for (const b of this.boards) {
      b.picture.geometry.dispose();
      b.picture.material.dispose();
      b.texture.dispose();
    }
    for (const m of this.blocks) m.geometry.dispose();
    this.wood.dispose();
  }
}
