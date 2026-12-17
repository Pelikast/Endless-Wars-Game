/**
 * Privacy and rules: in plain words, what the game keeps about a player and
 * where, for how long, how to delete it, whom to write to, the rules for
 * published maps and the fan-game notice. Opened from the Credits, the
 * online screen's Account tab and its sign-in window; laid out as the
 * Credits (a row per section, its text in the preview, L / R scroll it).
 */
import type { SceneSource } from '../brand/title-scene.js';
import { t } from '../i18n/index.js';
import { esc } from './dom.js';
import type { Hint } from './page.js';
import { PickScreen, type ScreenHooks } from './setup/pick-screen.js';
import type { ListRow } from './widgets/list.js';

/** The project's own address, for questions about one's data (docs/RELEASE.md § 3: the owner validates the page). */
const CONTACT_EMAIL = 'endlesswars.thegame@gmail.com';

const SECTIONS = ['stored', 'battles', 'device', 'nothing', 'duration', 'delete', 'contact', 'maps', 'fan'] as const;
type Section = (typeof SECTIONS)[number];

/** The paragraphs of each section (i18n keys); the fan-game notice is the Credits' own. */
const PARAGRAPHS: Record<Section, string[]> = {
  stored: ['privacy.stored', 'privacy.storedWhere'],
  battles: ['privacy.battles', 'privacy.battlesNotify', 'privacy.battlesDevice'],
  device: ['privacy.device', 'privacy.deviceToo'],
  nothing: ['privacy.nothing', 'privacy.problemReport'],
  duration: ['privacy.duration'],
  delete: ['privacy.delete', 'privacy.deleteBattles', 'privacy.deleteDevice'],
  contact: ['privacy.contact'],
  maps: ['privacy.maps', 'privacy.mapsReport'],
  fan: ['credits.notice', 'credits.trademarks'],
};

/** A section's text (html): its paragraphs, and the address to write to under "contact". */
export function privacySectionHtml(section: Section): string {
  // Where the button is, named as the menus name it.
  const path = [t('mainMenu.entries.online'), t('online.tabs.account'), t('account.delete')].join(' → ');
  const text = PARAGRAPHS[section].map((key) => `<p class="ew-ptext">${esc(t(key, { path }))}</p>`).join('');
  return section === 'contact' ? `${text}<p class="ew-ptext"><a class="ew-mail" href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></p>` : text;
}

export class PrivacyScreen extends PickScreen {
  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private privacy: ScreenHooks,
  ) {
    super(root, platform, source, 'ew-privacy', privacy);
    this.refresh(0);
    this.begin();
  }

  protected tabs() {
    return { tabs: [{ id: 'privacy', label: t('privacy.title') }], current: 'privacy' };
  }

  protected pickTab(): void {}

  protected title(): string {
    return esc(t('privacy.title'));
  }

  protected rows(): ListRow[] {
    return SECTIONS.map((s) => ({ html: `<span class="ew-name">${esc(t(`privacy.rows.${s}`))}</span>` }));
  }

  protected preview(i: number): string {
    return privacySectionHtml(SECTIONS[i] ?? 'stored');
  }

  protected hints(): Hint[] {
    return ['move', 'back', 'scroll'];
  }

  protected open(): void {}

  protected back(): void {
    this.privacy.back();
  }
}
