import { Group, Mesh, MeshBasicMaterial, PlaneGeometry, RepeatWrapping, type Texture } from 'three';
import type { Landscape } from '@awm/engine';
import type { BattleKit } from '@awm/rom';
import { paintBackdrop } from '../../battle/background.js';
import type { BattleSideSpec } from '../../battle/spec.js';
import { sharpTexture } from '../pictures.js';
import { BASE_Y } from '../terrain.js';
import type { BattleLayout } from './layout.js';

/**
 * The battle screen's backdrops behind the plinths, as the painted flats of a model theatre: each
 * side's horizon (the hills, woods, city or sea) on a flat standing on the table just behind its
 * plinth, the left half running out to the left, the right half to the right, as on the battle
 * screen; nearer than the sky (`sky.ts`), they slide across it as the camera moves. With the
 * plinths staggered (upright screen), the right one's flat stands behind it, beside the left
 * plinth. A flying side has none (only its sky, the sea of clouds below it).
 */

/** How far behind the plinths' back edge the flats stand (tiles): close enough that the plinths hide their foot, seen from the low camera of a wide screen or the higher one of an upright screen. */
const BACKDROP_Z = -2;
const UPRIGHT_BACKDROP_Z = -0.7;
/** Tiles per backdrop pixel (the ground's 16 per tile). */
const BACKDROP_PX = 1 / 16;
/** How far the flats run beyond the set's sides (tiles). */
const RUN = 14;

export class Backdrop {
  readonly group = new Group();
  private readonly flats: { mesh: Mesh<PlaneGeometry, MeshBasicMaterial>; texture: Texture }[] = [];

  constructor(kit: BattleKit, landscape: Landscape | undefined, sides: readonly [BattleSideSpec, BattleSideSpec], layout: BattleLayout) {
    sides.forEach((spec, i) => {
      const c = document.createElement('canvas');
      if (paintBackdrop(c, kit, landscape, spec)) this.flat(c, i as 0 | 1, layout);
    });
  }

  private flat(c: HTMLCanvasElement, i: 0 | 1, layout: BattleLayout): void {
    const texture = sharpTexture(c);
    texture.wrapS = RepeatWrapping;
    // Upright, the right flat starts beside the left plinth and stands behind its own.
    const seam = layout.upright ? layout.widths[0] : layout.middle;
    const x0 = i === 0 ? -RUN : seam;
    const x1 = i === 0 ? seam : layout.width + RUN;
    const width = x1 - x0;
    const tall = c.height * BACKDROP_PX;
    texture.repeat.set(width / BACKDROP_PX / c.width, 1);
    // The left half's pattern ends at the middle, as the battle screen's left half does.
    if (i === 0) texture.offset.x = Math.ceil(texture.repeat.x) - texture.repeat.x;
    const material = new MeshBasicMaterial({ map: texture, alphaTest: 0.5, fog: false });
    const mesh = new Mesh(new PlaneGeometry(1, 1), material);
    mesh.scale.set(width, tall, 1);
    mesh.position.set((x0 + x1) / 2, BASE_Y + tall / 2, layout.origins[i][1] + (layout.upright ? UPRIGHT_BACKDROP_Z : BACKDROP_Z));
    this.group.add(mesh);
    this.flats.push({ mesh, texture });
  }

  dispose(): void {
    for (const f of this.flats) {
      f.mesh.geometry.dispose();
      f.mesh.material.dispose();
      f.texture.dispose();
    }
  }
}
