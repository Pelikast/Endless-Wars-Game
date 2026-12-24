/**
 * What the main menu tells the player besides its entries: the welcome line
 * after the first import (the cursor on the campaigns), and the banner over
 * it (a new version is ready; the hint to add the game to the home screen,
 * which keeps the imported games: Safari may clear a site's data after some
 * weeks without a visit unless it is installed).
 */
import { language } from '../i18n/index.js';
import { localJson } from '../storage.js';
import { changesQuestion } from '../ui/changes-window.js';
import { isIos, isStandalone } from '../ui/import-screen.js';
import { bannerFor, bannerHtml } from '../ui/menu-banner.js';
import { APP_VERSION } from '../ui/title-screen.js';
import { app, dom } from './context.js';
import { fetchChanges } from './updates.js';

/** Set once the player closed the install hint (a new key: ENGINEERING § 2). */
const installHint = localJson<'dismissed'>('awm-install-hint');

let welcome = false;
let updateReady = false;
/** The banner on screen, if any. */
let banner: HTMLElement | null = null;
/** While the main menu is on screen: whether a game of the player's is on the device; null elsewhere. */
let onMenu: { imported: boolean } | null = null;

/** The first import is done: the next main menu welcomes the player. */
export function welcomeNext(): void {
  welcome = true;
}

/** True until the player picks an entry of the main menu, once, after the first import. */
export const welcoming = () => welcome;

/** The player chose an entry: the welcome has served. */
export function welcomed(): void {
  welcome = false;
}

const touchScreen = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

function onClick(e: MouseEvent): void {
  const cmd = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]')?.dataset.cmd;
  if (cmd === 'reload') location.reload();
  else if (cmd === 'changes') void showChanges();
  else if (cmd === 'dismissBanner') {
    installHint.save('dismissed');
    removeBanner();
  }
}

/** The window of the new version's changes, in place of the banner, which comes back once it is closed. */
async function showChanges(): Promise<void> {
  const menu = app.screens.menu;
  if (!menu) return;
  removeBanner();
  const releases = await fetchChanges(APP_VERSION, language());
  // Another screen opened meanwhile: the next main menu shows the banner again.
  if (app.screens.menu !== menu) return;
  menu.ask(changesQuestion(releases, language()), (id) => {
    if (id === 'reload') location.reload();
    else if (onMenu) showMenuBanner(onMenu.imported);
  });
}

function removeBanner(): void {
  banner?.remove();
  banner = null;
}

/** The main menu is on screen: the banner due over it, if any (`imported`: a game of the player's is on the device). */
export function showMenuBanner(imported: boolean): void {
  onMenu = { imported };
  removeBanner();
  const due = bannerFor({ updateReady, imported, touch: touchScreen(), standalone: isStandalone(), installDismissed: installHint.load() === 'dismissed' });
  if (!due) return;
  const holder = document.createElement('div');
  holder.innerHTML = bannerHtml(due, isIos());
  const el = holder.firstElementChild;
  if (!(el instanceof HTMLElement)) return;
  el.addEventListener('click', onClick);
  dom.app.appendChild(el);
  banner = el;
}

/** Off the main menu: the banner goes (it never covers a game). */
export function hideMenuBanner(): void {
  onMenu = null;
  removeBanner();
}

/** A new version took over the page: said on the main menu, at once if it is on screen. */
export function newVersionReady(): void {
  updateReady = true;
  if (onMenu) showMenuBanner(onMenu.imported);
}
