import { unitById } from '@awm/engine';
import type { Tile } from '@awm/ai';
import type { Controller } from '../game/controller.js';
import { ghostOf, previewPath } from '../game/modes.js';

/** A tile coloured on the board: a unit's move range or fire range, a structure's zones, the targets of an action. */
export interface TileMark {
  /** Index of the tile (y * width + x). */
  tile: number;
  color: number;
  alpha: number;
  /** A target: its tile is also outlined. */
  outlined?: boolean;
}

/** The tiles the controller's mode colours, in drawing order (the flat board and the HD-2D diorama draw the same). */
export function tileMarks(ctrl: Controller): TileMark[] {
  const s = ctrl.session.state;
  const m = ctrl.mode;
  const out: TileMark[] = [];
  const mark = (tile: number, color: number, alpha: number) => out.push({ tile, color, alpha });
  if (m.kind === 'selected' || m.kind === 'inspect') {
    const own = m.kind === 'selected';
    for (const i of m.ends) mark(i, own ? 0x2f6bff : 0xb050ff, 0.38);
  } else if (m.kind === 'range') {
    for (const i of m.fire) mark(i, 0xff3b30, 0.38);
  } else if (m.kind === 'structure') {
    for (const i of m.fire) mark(i, 0xff3b30, 0.38);
    for (const i of m.heal) mark(i, 0x34c759, 0.35);
  } else if (m.kind === 'target') {
    const color = m.purpose === 'attack' || m.purpose === 'launch' ? 0xff3b30 : 0xffcc00;
    if (m.purpose === 'launch') {
      const [cx, cy] = ctrl.cursor;
      for (let y = cy - 2; y <= cy + 2; y++) {
        for (let x = cx - 2; x <= cx + 2; x++) {
          if (Math.abs(x - cx) + Math.abs(y - cy) <= 2 && x >= 0 && y >= 0 && x < s.width && y < s.height) mark(y * s.width + x, color, 0.4);
        }
      }
    } else {
      for (const [x, y] of m.tiles) out.push({ tile: y * s.width + x, color, alpha: 0.45, outlined: true });
    }
  }
  return out;
}

/** The path the selected unit (or the one about to act) would walk, from its tile; null when none shows. */
export function markedPath(ctrl: Controller): Tile[] | null {
  const s = ctrl.session.state;
  const m = ctrl.mode;
  const path = previewPath(s, m, ctrl.cursor);
  const sel = m.kind === 'selected' ? unitById(s, m.unit) : ghostOf(s, m)?.unit;
  return path && path.length && sel ? [[sel.x, sel.y], ...path] : null;
}
