import { canUsePower, canUseTagPower } from '@awm/engine';
import type { MenuItem } from './modes.js';
import { isOnlineBattle } from './online-battle.js';
import type { GameSession } from './session.js';

/**
 * The game menu of the player whose turn it is, kept short for a phone: End, the CO's powers
 * and swap, the COs' sheets (when an army has one), Undo, Options, Restart and Quit (which opens Resign and Back to menu). Undo and
 * Restart carry a help line (`note`): what it does, or why Undo is not offered now. An online
 * battle has no Restart: the server holds the game, and it goes on without this device. The
 * map's rules are on the info sheet (`ui/game/sheets.ts`).
 */
export function mainMenuItems(session: GameSession, watching = false): MenuItem[] {
  const s = session.state;
  // COs are public: every seat may read them.
  const cos: MenuItem[] = s.players.some((p) => p.co) ? [{ id: 'cos', enabled: true }] : [];
  // An online battle's other seats play: nothing of the turn is the player's, only the COs, Options and Quit.
  if (watching) return [...cos, { id: 'settings', enabled: true }, { id: 'exit', enabled: true }];
  const rules = session.rules;
  const p = s.players[s.current];
  const block = session.undoBlock();
  const items: MenuItem[] = [{ id: 'endTurn', enabled: true }];
  if (p?.co && rules.general.powers) {
    if (p.co.powerStars) items.push({ id: 'power', enabled: canUsePower(s, rules, s.current, 'power') });
    if (p.co.superStars) items.push({ id: 'superPower', enabled: canUsePower(s, rules, s.current, 'superPower') });
    if (p.tag) items.push({ id: 'tagPower', enabled: canUseTagPower(s, rules, s.current) });
  }
  // Dual Strike: swap the COs (ends the turn), or hand over to the partner in a tag power.
  if (p?.tag && p.tagHalf !== 'back') items.push({ id: p.tagHalf === 'front' ? 'tagSwap' : 'swap', enabled: true });
  items.push(
    ...cos,
    { id: 'undo', enabled: !block, note: block ? `menu.undoBlocked.${block}` : 'menu.undoHelp' },
    { id: 'settings', enabled: true },
  );
  if (!isOnlineBattle(session)) items.push({ id: 'restart', enabled: true, note: 'menu.restartHelp' });
  items.push({ id: 'exit', enabled: true });
  return items;
}

/**
 * Entries that open a second menu in place of the game menu, and what it holds: Quit's choices,
 * and the confirmation of the entries that ask again before they act (Resign, Restart).
 */
const SUBMENUS = new Map<string, MenuItem[]>([
  [
    'exit',
    [
      { id: 'resign', enabled: true },
      { id: 'quit', enabled: true },
    ],
  ],
  ['resign', [{ id: 'resignYes', enabled: true }]],
  ['restart', [{ id: 'restartYes', enabled: true, note: 'menu.restartLost' }]],
]);

/** The menu `id` opens (Quit's choices, a confirmation), ending with Cancel; null for an entry that acts at once. */
export function confirmItems(id: string): MenuItem[] | null {
  const items = SUBMENUS.get(id);
  return items ? [...items.map((it) => ({ ...it })), { id: 'cancel', enabled: true }] : null;
}

/** The message key of a game menu's title: the entry that opened it, or the game menu's own. */
export function mainMenuTitle(items: readonly MenuItem[]): string {
  const first = items[0]?.id;
  for (const [id, sub] of SUBMENUS) if (sub.some((it) => it.id === first)) return `menu.${id}`;
  return 'menu.title';
}
