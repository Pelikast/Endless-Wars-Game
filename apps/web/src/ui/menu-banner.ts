/**
 * The small window over the main menu that says something once in a while:
 * a new version is ready (reload), or, in a browser tab on a touch screen,
 * how to add the game to the home screen. Pure: what to show and its HTML.
 */
import { t } from '../i18n/index.js';
import { consoleStyle } from './console.js';
import { esc } from './dom.js';

export type Banner = 'update' | 'install';

export interface BannerState {
  /** A new version of the game took over this page while it was open. */
  updateReady: boolean;
  /** At least one game was imported (the hint comes after the first import). */
  imported: boolean;
  /** A touch screen: phones and tablets, where browsers clear the data of sites not installed. */
  touch: boolean;
  /** Opened from the home screen (`display-mode: standalone`): installed already. */
  standalone: boolean;
  /** The player closed the install hint once: it never comes back. */
  installDismissed: boolean;
}

/** What the menu shows: the new version first, else the install hint when it is due, else nothing. */
export function bannerFor(s: BannerState): Banner | null {
  if (s.updateReady) return 'update';
  return s.imported && s.touch && !s.standalone && !s.installDismissed ? 'install' : null;
}

/** The banner's window (`data-cmd`: reload, dismissBanner); `ios`: Safari's steps rather than other browsers'. */
export function bannerHtml(banner: Banner, ios: boolean): string {
  // The button beside the last lines: the window stays a few lines high over the menu.
  const row = (text: string, cmd: string, key: string, primary: boolean) =>
    `<div class="ew-bannerrow"><p>${esc(text)}</p><button class="ew-btn${primary ? ' primary' : ''}" data-cmd="${cmd}">${esc(t(key))}</button></div>`;
  const body =
    banner === 'update'
      ? row(t('update.ready'), 'reload', 'update.reload', true)
      : `<p class="ew-lead">${esc(t('welcome.install'))}</p>${row(t(ios ? 'welcome.ios' : 'welcome.other'), 'dismissBanner', 'welcome.dismiss', false)}`;
  return `<div class="ew ew-banner" style="${consoleStyle()}"><section class="ew-win" role="status">${body}</section></div>`;
}
