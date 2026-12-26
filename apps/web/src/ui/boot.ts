import type { GameId } from '@awm/engine';
import type { BoardDisplay } from '../settings.js';

/**
 * The game's screens: import (no game on the device yet), title, menu (the
 * main menu), then the screens opened from the menu: the pages (campaigns,
 * maps for the editor, options, credits) and the game, the editor and the
 * community maps (`online`). `howto` is the import screen's page on getting a game's file.
 */
export type Screen = 'import' | 'howto' | 'title' | 'menu' | 'daily' | 'campaign' | 'maps' | 'options' | 'credits' | 'game' | 'editor' | 'online' | 'battles' | 'privacy';

/** Where going back (browser button, Escape / B) leads from each screen; null: out of the game. */
export const SCREEN_PARENT: Record<Screen, Screen | null> = {
  import: null,
  howto: 'import',
  title: null,
  menu: 'title',
  daily: 'menu',
  campaign: 'menu',
  maps: 'menu',
  options: 'menu',
  credits: 'menu',
  game: 'menu',
  editor: 'menu',
  online: 'menu',
  // The player's online battles: an entry of the main menu (owner's decision, 19/12/2026).
  battles: 'menu',
  // Also opened from the Account tab of Options (`ALSO_OPENED_FROM`).
  privacy: 'credits',
};

/** A screen with a second way in: it is one level below that screen too, when opened from there. */
const ALSO_OPENED_FROM: Partial<Record<Screen, Screen>> = { privacy: 'options' };

const opensFrom = (screen: Screen, from: Screen): boolean => SCREEN_PARENT[screen] === from || ALSO_OPENED_FROM[screen] === from;

/**
 * The main menu's entries, in order: the challenge of the day first (owner's request, 26/12/2026), then
 * (owner's decision, 04/11/2026) the games' campaigns, the community maps, the editor, options, credits; no
 * free battle, the campaigns give enough freedom; the online battles below the
 * community maps since the players' feedback of 18/12/2026); `continue` comes first,
 * only when a game is saved (it also resumes a ranked game).
 */
export type MenuEntry = 'continue' | 'daily' | 'campaign' | 'online' | 'battles' | 'editor' | 'options' | 'credits';

export function menuEntries(hasSave: boolean): MenuEntry[] {
  return [...(hasSave ? (['continue'] as const) : []), 'daily', 'campaign', 'online', 'battles', 'editor', 'options', 'credits'];
}

/**
 * How the browser history follows a move between screens: one level deeper
 * adds an entry (`push`), back to the parent goes back one entry (`back`, so
 * the browser's forward button stays coherent), anything else replaces the
 * current entry (`replace`: import → title, game ↔ editor, online ↔ game…).
 */
export function historyStep(from: Screen | null, to: Screen): 'push' | 'replace' | 'back' | 'none' {
  if (from === to) return 'none';
  if (from && opensFrom(to, from)) return 'push';
  if (from && opensFrom(from, to)) return 'back';
  return 'replace';
}

/** The screen a history entry asks for (`history.state`), or null for an entry that is not ours. */
export function screenOfState(state: unknown): Screen | null {
  const s = (state as { screen?: unknown } | null)?.screen;
  return typeof s === 'string' && s in SCREEN_PARENT ? (s as Screen) : null;
}

/**
 * Which screen the game opens on. The game needs the player's own copy of at
 * least one game: without any ROM kept (or kits extracted by an older version)
 * only the import screen exists; otherwise the title. `bypass` is for tests
 * and development (`?dev=norom`, straight to the menu), never shown to players.
 */
export type BootScreen = 'import' | 'title' | 'menu';

export interface BootState {
  /** Games whose ROM file is kept on this device. */
  roms: GameId[];
  /** Games with kits extracted on this device (older versions kept no ROM file). */
  extracted: GameId[];
  bypass: boolean;
}

export const bootScreen = (s: BootState): BootScreen => (s.bypass ? 'menu' : s.roms.length || s.extracted.length ? 'title' : 'import');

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
  return new URLSearchParams(search).getAll('dev').includes('norom');
}

/**
 * Test switch: `?dev=classic` or `?dev=hd2d` (alone or with `&dev=norom`) draws boards that way
 * for this visit, without changing the stored settings; null without either.
 */
export function devBoard(search: string): BoardDisplay | null {
  const dev = new URLSearchParams(search).getAll('dev');
  return dev.includes('classic') ? 'classic' : dev.includes('hd2d') ? 'hd2d' : null;
}

/**
 * A link into an online battle: `?join=<code>` (an invitation link shared before invitations were
 * codes: the Join window opens with it filled in) or `?match=<id>` (a battle to open, from a notification).
 */
export type DeepLink = { kind: 'join'; code: string } | { kind: 'match'; id: string };

/** The battle link of a page's address, or null (the server checks the code and the id). */
export function deepLinkOf(search: string): DeepLink | null {
  const q = new URLSearchParams(search);
  const code = q.get('join');
  const id = q.get('match');
  if (code) return { kind: 'join', code };
  return id ? { kind: 'match', id } : null;
}
