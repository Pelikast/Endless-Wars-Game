/**
 * Which way the units look as the camera goes round the board, pure. The games draw every unit
 * looking left and mirror those that look right (`render/heading.ts`): on the flat board, and in
 * the diorama seen from the south, a unit looks along the world's -x or +x. Its panel always
 * faces the camera, so once the camera has gone round to the north the screen's right is the
 * world's -x and every unit would turn its back on the ones it looked at: then all of them
 * mirror, in a quick card-like turn (their width through 0), so each looks the right way again.
 * The turn happens past the quarter turn either way, a little beyond it so a camera resting there
 * does not make them flicker.
 */

/** How far past the quarter turn the camera must go (as the cosine of its turn) before the units turn round. */
const MARGIN = 0.2;
/** Milliseconds a unit takes to turn round, and the most one waits after another (in a ripple across the board). */
export const TURN_MS = 150;
const RIPPLE_MS = 36;

export class Facing {
  /** 1 while the camera looks from the south side (units as on the flat board), -1 from the north side. */
  private side = 1;
  /** When the units last turned round (ms), and whether the side was ever set. */
  private turnedAt = -Infinity;
  private started = false;

  /** Follows the camera turned by `yaw` (radians) at `clock` ms. */
  update(yaw: number, clock: number): void {
    const c = Math.cos(yaw);
    const side = c < -MARGIN ? -1 : c > MARGIN ? 1 : this.side;
    if (!this.started) {
      // The first view takes its side at once: nothing turns round as the board opens.
      this.started = true;
      this.side = c < 0 ? -1 : 1;
    } else if (side !== this.side) {
      this.side = side;
      this.turnedAt = clock;
    }
  }

  /**
   * The factor of the width of a unit standing on tile (x, z) at `clock` ms: the side, or during a
   * turn the previous side through 0 to the new one (a card's turn seen edge-on at the middle).
   * The units do not all turn at once but in a quick ripple, each one's delay fixed by its tile.
   */
  width(x: number, z: number, clock: number): number {
    const ripple = ((((Math.floor(x) * 3 + Math.floor(z) * 5) % 4) + 4) % 4) * (RIPPLE_MS / 3);
    const t = (clock - this.turnedAt - ripple) / TURN_MS;
    if (t >= 1) return this.side;
    if (t <= 0) return -this.side;
    return -this.side * Math.cos(Math.PI * t);
  }
}
