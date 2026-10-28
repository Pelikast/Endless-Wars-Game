import { t } from '../i18n/index.js';
import { esc } from './dom.js';

/** What a key does on the current screen, shown in the hints line at the bottom. */
export type Hint = 'move' | 'change' | 'ok' | 'back' | 'tabs';

/** True when a gamepad is connected: hints name its buttons rather than keys. */
const padConnected = () => typeof navigator !== 'undefined' && !!navigator.getGamepads?.().some(Boolean);

/**
 * The hints line: each key as a small plate, then what it does. Gamepad
 * buttons when a pad is connected, keyboard keys otherwise; left and right
 * are our pixel arrows (the font has no arrow to the side).
 */
export function hintsHtml(hints: Hint[]): string {
  const pad = padConnected();
  const keys: Record<Hint, string> = {
    move: '<kbd><i class="ew-arr u"></i><i class="ew-arr d"></i></kbd>',
    change: '<kbd><i class="ew-arr l"></i><i class="ew-arr"></i></kbd>',
    ok: `<kbd>${pad ? 'A' : esc(t('mainMenu.keys.enter'))}</kbd>`,
    back: `<kbd>${pad ? 'B' : esc(t('mainMenu.keys.escape'))}</kbd>`,
    tabs: pad ? '<kbd>L</kbd><kbd>R</kbd>' : `<kbd>${esc(t('mainMenu.keys.page'))}<i class="ew-arr u"></i><i class="ew-arr d"></i></kbd>`,
  };
  return hints.map((h) => `<span>${keys[h]} ${esc(t(`mainMenu.hints.${h}`))}</span>`).join('');
}

/**
 * A page opened from the main menu, in the console style: a title plate with
 * the back button, the content in a window, the hints line at the bottom.
 */
export function pageHtml(title: string, body: string, hints: Hint[], cls = ''): string {
  return `<div class="ew-page-top"><button class="ew-back" data-cmd="back" aria-label="${esc(t('mainMenu.back'))}"><i class="ew-arr l"></i></button><h1>${esc(title)}</h1></div>
    <div class="ew-page-body ${cls}">${body}</div>
    <p class="ew-hints" aria-hidden="true">${hintsHtml(hints)}</p>`;
}
