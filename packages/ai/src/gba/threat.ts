import { attackRange, inBounds, tileIndex, type Unit } from '@awm/engine';
import { usableMovement } from '../ds/context.js';
import { fillMoves, ringAround } from '../ds/range.js';
import { bestBaseDamage } from '../ds/score.js';
import { visibleEnemies, type Actor, type Turn } from './context.js';

/**
 * The threat bitmap (sub_08062474 / sub_08062560; AW1 0x08068E18): every
 * tile some enemy the army sees could hit this turn, for the enemies that can
 * damage the acting unit's type. Presence only, no damage values
 * (attack.md § 5). Each enemy's tiles are worked out once per decision.
 */

/** The tiles one enemy can hit: its reach (stopped by our units) and the ring around it, or its fire range from where it stands. */
function hitTiles(t: Turn, e: Unit): Uint8Array {
  let out = t.enemyReach.get(e.id);
  if (out) return out;
  const { s } = t;
  out = new Uint8Array(s.width * s.height);
  const [minR, maxR] = attackRange(s, t.rules, e);
  if (maxR > 0) {
    if (minR > 1) {
      for (let y = e.y - maxR; y <= e.y + maxR; y++) {
        for (let x = e.x - maxR; x <= e.x + maxR; x++) {
          const d = Math.abs(x - e.x) + Math.abs(y - e.y);
          if (d >= minR && d <= maxR && inBounds(s, x, y)) out[tileIndex(s, x, y)] = 1;
        }
      }
    } else {
      const reach = fillMoves(t, e, tileIndex(s, e.x, e.y), usableMovement(s, t.rules, e), true);
      const inside: number[] = [];
      reach.forEach((c, i) => {
        if (c >= 0) inside.push(i);
      });
      for (const i of inside) out[i] = 1;
      for (const i of ringAround(t, inside)) out[i] = 1;
    }
  }
  t.enemyReach.set(e.id, out);
  return out;
}

/**
 * The acting unit's threat bitmap: tiles an enemy that can damage it (type
 * table +0x1C & +0x1D; AW1 +0x16 & +0x17, 0x08068F64) could hit; none at a
 * fearless level (level-options.ts). The masks go by type, so a dived Sub is
 * as exposed as a surfaced one.
 *
 * AW2 skips a carried enemy (bit 0x08 of its flag byte, 0x080625C4). AW1 only
 * skips a byte equal to 8 (0x08068F6E), and a unit loaded in play reads 0x0B
 * for as long as it rides, so its phantom threatens from the boarding tile
 * (visibleEnemies) unless the game asks for its bugs fixed.
 */
export function threatOf(a: Actor): Uint8Array {
  if (a.threat) return a.threat;
  const out = new Uint8Array(a.t.s.width * a.t.s.height);
  a.threat = out;
  if (a.t.options.fearless) return out;
  for (const e of visibleEnemies(a.t, a.t.game === 'aw1' && !a.t.s.fixBugs)) {
    if (bestBaseDamage(a.t.rules, e.type, { type: a.u.type, dived: false }) <= 0) continue;
    const tiles = hitTiles(a.t, e);
    for (let i = 0; i < out.length; i++) if (tiles[i]) out[i] = 1;
  }
  return out;
}

export const threatened = (a: Actor, idx: number) => threatOf(a)[idx] === 1;
