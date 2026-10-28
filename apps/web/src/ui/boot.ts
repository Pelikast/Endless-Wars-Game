import type { GameId } from '@awm/engine';

/**
 * Which screen the game opens on. The game needs the player's own copy of at
 * least one game: without any ROM kept (or kits extracted by an older version)
 * only the import screen exists. `bypass` is for tests and development
 * (`?dev=norom`), never shown to players.
 */
export type BootScreen = 'import' | 'home';

export interface BootState {
  /** Games whose ROM file is kept on this device. */
  roms: GameId[];
  /** Games with kits extracted on this device (older versions kept no ROM file). */
  extracted: GameId[];
  bypass: boolean;
}

export const bootScreen = (s: BootState): BootScreen => (s.bypass || s.roms.length || s.extracted.length ? 'home' : 'import');

/** Games with kits but no ROM file: the player is invited, discreetly, to import the ROM again. */
export const legacyGames = (s: BootState): GameId[] => s.extracted.filter((g) => !s.roms.includes(g));

/**
 * The ROM that dresses the title and the menus: the player's choice when that
 * ROM is still there, else the first imported (then the first with kits).
 */
export function mainRomGame(roms: { game: GameId; addedAt: number }[], extracted: GameId[], chosen: GameId | null): GameId | null {
  const order = [...roms].sort((a, b) => a.addedAt - b.addedAt).map((r) => r.game);
  const all = [...order, ...extracted.filter((g) => !order.includes(g))];
  return chosen && all.includes(chosen) ? chosen : (all[0] ?? null);
}

/** Test and development switch: `?dev=norom` opens the game without any ROM. */
export function devBypass(search: string): boolean {
  return new URLSearchParams(search).get('dev') === 'norom';
}
