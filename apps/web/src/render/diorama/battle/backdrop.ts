import { BoxGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, RepeatWrapping, type Texture } from 'three';
import type { Landscape } from '@awm/engine';
import { battleAir, type BattleKit } from '@awm/rom';
import { backgroundShift, paintBackboard } from '../../battle/background.js';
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
 * does; a flying side's clouds pass by. Each board is set in its plinth's group (`sides`, in the
 * plinth's own tiles): it slides and shakes with it, one block.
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
  /** Each side's board, to set in its plinth's group. */
  readonly sides: [Group, Group] = [new Group(), new Group()];
  private readonly boards: Board[] = [];
  private readonly wood = new MeshLambertMaterial({ color: 0x5c4532 });
  private readonly backs: Mesh<BoxGeometry, MeshLambertMaterial>[] = [];

  constructor(kit: BattleKit, landscape: Landscape | undefined, sides: readonly [BattleSideSpec, BattleSideSpec], layout: BattleLayout) {
    sides.forEach((spec, i) => {
      const c = document.createElement('canvas');
      paintBackboard(c, kit, landscape, spec);
      this.board(c, spec, i as 0 | 1, layout);
    });
  }

  /** Board `i`: the picture standing on its plinth's back edge, its wooden back from the block's foot to its top. */
  private board(c: HTMLCanvasElement, spec: BattleSideSpec, i: 0 | 1, layout: BattleLayout): void {
    const width = layout.widths[i];
    const x = width / 2;
    const texture = sharpTexture(c);
    texture.wrapS = RepeatWrapping;
    const columns = width / PX;
    texture.repeat.set(columns / c.width, 1);
    // The left board ends at the middle of the battle screen (its column 128), the right one starts there.
    const start = i === 0 ? 0.5 - columns / c.width : 0.5;
    texture.offset.x = start;
    const tall = BACKBOARD_HEIGHT + SINK;
    const picture = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: texture }));
    // The picture's bottom rows (the horizon) at the ground; its sunk foot repeats them under it.
    texture.repeat.y = tall / BACKBOARD_HEIGHT;
    texture.offset.y = -SINK / BACKBOARD_HEIGHT;
    picture.scale.set(width, tall, 1);
    picture.position.set(x, -SINK + tall / 2, -BEHIND);
    const back = new Mesh(new BoxGeometry(width, BACKBOARD_HEIGHT - BASE_Y, THICKNESS), this.wood);
    back.position.set(x, (BACKBOARD_HEIGHT + BASE_Y) / 2, -BEHIND - THICKNESS / 2 - 0.001);
    back.receiveShadow = true;
    this.sides[i].add(picture, back);
    this.backs.push(back);
    const flies = battleAir(spec.type);
    this.boards.push({ picture, texture, start, scroll: (t) => (flies ? (backgroundShift(spec, t) * (i === 0 ? 1 : -1)) / c.width : 0) });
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
    for (const m of this.backs) m.geometry.dispose();
    this.wood.dispose();
  }
}
