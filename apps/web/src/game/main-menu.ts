import { canUsePower, canUseTagPower } from '@awm/engine';
import type { MenuItem } from './controller.js';
import type { Session } from './session.js';

/**
 * The game menu of the player whose turn it is: End, the CO's powers and swap, Undo, the
 * map's rules, the settings, Restart, Resign and Quit. Undo and Restart carry a help line
 * (`note`): what they do, or why Undo is not offered now.
 */
export function mainMenuItems(session: Session): MenuItem[] {
  const s = session.state;
  const rules = session.rules;
  const p = s.players[s.current];
  const block = session.undoBlock();
  const items: MenuItem[] = [{ id: 'endTurn', enabled: true }, { id: 'undo', enabled: !block, note: block ? `menu.undoBlocked.${block}` : 'menu.undoHelp' }];
  if (p?.co && rules.general.powers) {
    if (p.co.powerStars) items.push({ id: 'power', enabled: canUsePower(s, rules, s.current, 'power') });
    if (p.co.superStars) items.push({ id: 'superPower', enabled: canUsePower(s, rules, s.current, 'superPower') });
    if (p.tag) items.push({ id: 'tagPower', enabled: canUseTagPower(s, rules, s.current) });
  }
  // Dual Strike: swap the COs (ends the turn), or hand over to the partner in a tag power.
  if (p?.tag && p.tagHalf !== 'back') items.splice(1, 0, { id: p.tagHalf === 'front' ? 'tagSwap' : 'swap', enabled: true });
  items.push(
    { id: 'rules', enabled: true },
    { id: 'settings', enabled: true },
    { id: 'restart', enabled: true, note: 'menu.restartHelp' },
    { id: 'resign', enabled: true },
    { id: 'quit', enabled: true },
  );
  return items;
}

/** Entries that ask again before they act, and the entry that confirms each. */
const CONFIRMS = new Map<string, MenuItem>([
  ['resign', { id: 'resignYes', enabled: true }],
  ['restart', { id: 'restartYes', enabled: true, note: 'menu.restartLost' }],
]);

/** The menu that asks again for `id` (Resign, Restart): its confirmation and Cancel; null for an entry that does not ask. */
export function confirmItems(id: string): MenuItem[] | null {
  const yes = CONFIRMS.get(id);
  return yes ? [{ ...yes }, { id: 'cancel', enabled: true }] : null;
}
