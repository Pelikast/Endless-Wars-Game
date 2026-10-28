import { t } from '../i18n/index.js';
import { esc, focusNav } from './dom.js';
import { consoleStyle } from './console.js';
import { pageHtml } from './page.js';
import { APP_VERSION } from './title-screen.js';

/** The original games, named here only (the rest of the interface says AW1, AW2, DS). */
const GAMES = ['Advance Wars (Game Boy Advance, 2001)', 'Advance Wars 2: Black Hole Rising (Game Boy Advance, 2003)', 'Advance Wars: Dual Strike (Nintendo DS, 2005)'];

/** Work of others this game stands on, with its licence. */
const THANKS: [string, string][] = [
  ['Tiny5', 'The Tiny5 Project Authors · SIL Open Font License 1.1'],
  ['sturmds', 'advance-wars-dual-strike-decomp · CC0'],
  ['aw2bhr', 'npiriou · décompilation AW2'],
  ['PixiJS', 'MIT'],
];

/**
 * Credits: the one screen that names the original games, their makers and
 * the notice that this is an unofficial fan game.
 */
export class CreditsScreen {
  private el: HTMLElement;

  constructor(
    root: HTMLElement,
    private back: () => void,
  ) {
    root.innerHTML = '';
    this.el = document.createElement('div');
    this.el.className = 'ew ew-page ew-credits';
    this.el.setAttribute('style', consoleStyle());
    const thanks = THANKS.map(([a, b]) => `<li><b>${esc(a)}</b> <span class="ew-dim">${esc(b)}</span></li>`).join('');
    this.el.innerHTML = pageHtml(
      t('mainMenu.entries.credits'),
      `<p class="ew-intro">Endless Wars v${esc(APP_VERSION)}</p>
      <p class="ew-notice">${esc(t('credits.notice'))}</p>
      <h2>${esc(t('credits.games'))}</h2><ul>${GAMES.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
      <p class="ew-dim">${esc(t('credits.trademarks'))}</p>
      <h2>${esc(t('credits.thanks'))}</h2><ul>${thanks}</ul>
      <p class="ew-dim">${esc(t('credits.made'))}</p>`,
      ['back'],
    );
    root.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-cmd="back"]')) this.back();
    });
    this.el.querySelector<HTMLElement>('.ew-back')?.focus();
  }

  key(key: string): boolean {
    return focusNav(this.el, key, this.back) || true;
  }

  destroy(): void {
    this.el.remove();
  }
}
