/** The scale of the game's windows over the board (top plate, menus, dialogue window). */
import { consoleStyle } from '../console.js';

/**
 * Logical pixels of the game's windows: 2 CSS pixels each, 3 on very large screens. Smaller than
 * the menus' scale on a laptop: the board needs the room, and the top plate must hold on one row.
 */
export const gameScale = () => (innerWidth >= 1600 && innerHeight >= 1000 ? 3 : 2);

/** The console screens' CSS variables at the game's scale. */
export const gameStyle = () => `${consoleStyle()};--s:${gameScale()}`;
