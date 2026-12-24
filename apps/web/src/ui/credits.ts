import type { SceneSource } from '../brand/title-scene.js';
import { t } from '../i18n/index.js';
import { esc } from './dom.js';
import type { Hint } from './page.js';
import { PickScreen, type ScreenHooks } from './setup/pick-screen.js';
import { APP_BUILD, APP_VERSION } from './title-screen.js';
import type { ListRow } from './widgets/list.js';

/** The original games, named here only (the rest of the interface says AW1, AW2, DS). */
const GAMES = ['Advance Wars (Game Boy Advance, 2001)', 'Advance Wars 2: Black Hole Rising (Game Boy Advance, 2003)', 'Advance Wars: Dual Strike (Nintendo DS, 2005)'];

/** Work of others this game stands on, with its licence. */
const THANKS: [string, string][] = [
  ['Chakra Petch', 'The Chakra Petch Project Authors · SIL Open Font License 1.1'],
  ['Tiny5', 'The Tiny5 Project Authors · SIL Open Font License 1.1'],
  ['sturmds', 'advance-wars-dual-strike-decomp · CC0'],
  ['aw2bhr', 'npiriou · décompilation AW2'],
  ['PixiJS', 'MIT'],
];

/** The public repository: the code, its licence, the bug tracker and the contributing guide. */
const SOURCE_URL = 'https://github.com/pelikast/endless-wars-game';

type Section = 'about' | 'games' | 'thanks' | 'source' | 'privacy';
const SECTIONS: Section[] = ['about', 'games', 'thanks', 'source', 'privacy'];
/** The rows A opens: the repository in the browser, the privacy and rules page. */
const OPENS: ReadonlySet<Section> = new Set(['source', 'privacy']);

interface CreditsHooks extends ScreenHooks {
  /** Opens the privacy and rules page. */
  privacy(): void;
}

const list = (items: string[]) => `<ul class="ew-plist">${items.join('')}</ul>`;

/**
 * Credits: the one screen that names the original games, their makers and
 * the notice that this is an unofficial fan game. Five rows (this game, the
 * original games, thanks, the source code and privacy and rules; A opens the
 * last two), the text of the chosen one in the preview, which L / R scroll
 * when it is long.
 */
export class CreditsScreen extends PickScreen {
  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private credits: CreditsHooks,
  ) {
    super(root, platform, source, 'ew-credits', credits);
    this.refresh(0);
    this.begin();
  }

  protected tabs() {
    return { tabs: [{ id: 'credits', label: t('mainMenu.entries.credits') }], current: 'credits' };
  }

  protected pickTab(): void {}

  protected title(): string {
    return esc(t('mainMenu.entries.credits'));
  }

  protected rows(): ListRow[] {
    const label: Record<Section, string> = {
      about: `Endless Wars v${APP_VERSION} · ${APP_BUILD}`,
      games: t('credits.games'),
      thanks: t('credits.thanks'),
      source: t('credits.source'),
      privacy: t('privacy.title'),
    };
    return SECTIONS.map((s) => ({ html: `<span class="ew-name${OPENS.has(s) ? ' ew-action' : ''}">${esc(label[s])}</span>`, ...(OPENS.has(s) ? { cmd: s } : {}) }));
  }

  protected preview(i: number): string {
    switch (SECTIONS[i]) {
      case 'games':
        return `${list(GAMES.map((g) => `<li>${esc(g)}</li>`))}<p class="ew-ptext ew-dim">${esc(t('credits.trademarks'))}</p>`;
      case 'thanks': {
        // Translated here, not in `THANKS`: the language can change after the module loads.
        const entries: [string, string][] = [['Fidel (FidelWars)', t('credits.fidel')], ...THANKS];
        return list(entries.map(([a, b]) => `<li><b>${esc(a)}</b> <span class="ew-dim">${esc(b)}</span></li>`));
      }
      case 'source':
        return `<p class="ew-ptext">${esc(t('credits.open'))}</p><p class="ew-ptext"><a class="ew-link" href="${SOURCE_URL}" target="_blank" rel="noopener">${esc(SOURCE_URL.replace('https://', ''))}</a></p>`;
      case 'privacy':
        return `<p class="ew-ptext">${esc(t('privacy.hint'))}</p>`;
      default:
        return `<p class="ew-ptext">${esc(t('credits.notice'))}</p><p class="ew-ptext ew-dim">${esc(t('credits.made'))}</p>`;
    }
  }

  protected hints(): Hint[] {
    return ['move', 'ok', 'back', 'scroll'];
  }

  protected open(i: number): void {
    const section = SECTIONS[i];
    if (!section || !OPENS.has(section)) return;
    this.credits.sound('ui:confirm');
    if (section === 'privacy') this.credits.privacy();
    else window.open(SOURCE_URL, '_blank', 'noopener');
  }

  protected back(): void {
    this.credits.back();
  }
}
