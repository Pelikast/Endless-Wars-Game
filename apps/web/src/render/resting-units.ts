import type { Container } from 'pixi.js';
import { shownHp, type Unit } from '@awm/engine';
import { looksRight } from './army-sides.js';
import type { BoardTheme } from './theme.js';

/**
 * The units of a map at rest, outside a game (the editor, the title's map):
 * full colours, their HP, each army looking to its side (`armySides`), drawn by the theme and
 * placed on their tiles, from the top row down so the lower ones come in front.
 * Carried units stay inside their transport.
 */
export function restingUnits(theme: BoardTheme, units: readonly Unit[], armies: readonly string[], sides: readonly boolean[], size: number): Container[] {
  return units
    .filter((u) => u.carriedBy === null)
    .sort((a, b) => a.y - b.y)
    .map((u) => {
      const c = theme.unit(u, { army: armies[u.owner] ?? '', shownHp: shownHp(u.hp), hpHidden: false, done: false, dived: false, capturing: false, loaded: u.cargo.length > 0, faceRight: looksRight(sides, u.owner), supply: null }, size);
      c.position.set(u.x * size, u.y * size);
      return c;
    });
}
