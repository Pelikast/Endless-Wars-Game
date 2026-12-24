import { t } from '../i18n/index.js';
import { esc } from './dom.js';

/** What a key does on the current screen, shown in the hints line at the bottom. */
export type Hint = 'move' | 'steer' | 'change' | 'turn' | 'ok' | 'back' | 'tabs' | 'scroll';

/** True when a gamepad is connected: hints name its buttons rather than keys. */
const padConnected = () => typeof navigator !== 'undefined' && !!navigator.getGamepads?.().some(Boolean);

/**
 * The hints line: each key as a small plate, then what it does. Gamepad
 * buttons when a pad is connected, keyboard keys otherwise; left and right
 * are our pixel arrows (the font has no arrow to the side).
 */
export function hintsHtml(hints: Hint[]): string {
  const pad = padConnected();
  const pages = pad ? '<kbd>L</kbd><kbd>R</kbd>' : `<kbd>${esc(t('mainMenu.keys.page'))}<i class="ew-arr u"></i><i class="ew-arr d"></i></kbd>`;
  const keys: Record<Hint, string> = {
    move: '<kbd><i class="ew-arr u"></i><i class="ew-arr d"></i></kbd>',
    // Both axes move the cursor: said as "move".
    steer: '<kbd><i class="ew-arr u"></i><i class="ew-arr d"></i><i class="ew-arr l"></i><i class="ew-arr"></i></kbd>',
    change: '<kbd><i class="ew-arr l"></i><i class="ew-arr"></i></kbd>',
    // ← → turning the tabs, where L / R have another use (the Credits).
    turn: '<kbd><i class="ew-arr l"></i><i class="ew-arr"></i></kbd>',
    ok: `<kbd>${pad ? 'A' : esc(t('mainMenu.keys.enter'))}</kbd>`,
    back: `<kbd>${pad ? 'B' : esc(t('mainMenu.keys.escape'))}</kbd>`,
    tabs: pages,
    scroll: pages,
  };
  return hints.map((h) => `<span>${keys[h]} ${esc(t(`mainMenu.hints.${h === 'steer' ? 'move' : h === 'turn' ? 'tabs' : h}`))}</span>`).join('');
}
