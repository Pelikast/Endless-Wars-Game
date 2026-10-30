import { Sprite, Texture } from 'pixi.js';

/**
 * HD: the soft shadow each unit and building casts on the ground. The light comes from the top
 * left (the pixel-art rule of the project), so the shadow is a blurred ellipse a little right of
 * and below the drawing's foot. One small gradient texture, shared by every shadow.
 */

/** Darkness at the shadow's centre (a cool dark blue, never pure black). */
const ALPHA = 0.42;
const COLOUR = '24, 24, 56';
/** Width of a shadow in tiles, its height for its width, and its centre in the tile (light from the top left). */
const WIDTH = 0.78;
const FLAT = 0.34;
const CENTRE: readonly [number, number] = [0.56, 0.9];

let picture: Texture | null = null;

/** The ellipse's gradient, drawn once (a 64x32 canvas, filtered when scaled). */
function shadowPicture(): Texture {
  if (picture) return picture;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 32;
  const g = canvas.getContext('2d')!;
  g.scale(1, 0.5);
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgba(${COLOUR}, 1)`);
  grad.addColorStop(0.55, `rgba(${COLOUR}, 0.7)`);
  grad.addColorStop(1, `rgba(${COLOUR}, 0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  picture = Texture.from(canvas);
  return picture;
}

/**
 * A soft shadow for a drawing standing on the tile whose box is (0, 0)-(size, size); `width` in
 * tiles (a building's is wider than a unit's), `lift` in tiles for a drawing above the ground
 * (aircraft: the shadow falls farther away, smaller and lighter).
 */
export function softShadow(size: number, width = WIDTH, lift = 0): Sprite {
  const sp = new Sprite(shadowPicture());
  sp.anchor.set(0.5);
  const w = size * width * (1 - lift * 0.3);
  sp.width = w;
  sp.height = w * FLAT;
  sp.position.set(size * (CENTRE[0] + lift * 0.25), size * (CENTRE[1] + lift * 0.2));
  sp.alpha = ALPHA * (1 - lift * 0.4);
  return sp;
}
