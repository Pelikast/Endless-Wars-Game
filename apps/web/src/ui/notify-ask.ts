/**
 * Battle notifications as the player sees them (docs/MATCHES.md § 7), pure: whether this device can
 * have them and whether it does, the one question asked after a battle's first End turn (or, on an
 * iPhone outside the Home Screen, how to install the game first), and their line in Options.
 */
import { t } from '../i18n/index.js';
import { consoleStyle } from './console.js';
import { esc } from './dom.js';

/** What the player answered, once: notified, not now, or told to install the game first (iOS). */
export type NotifyAnswer = 'yes' | 'no' | 'install';

/** This device's notifications: on, off, blocked in the browser, impossible here, or only once installed (iOS). */
export type NotifyStatus = 'on' | 'off' | 'blocked' | 'unsupported' | 'install';

export interface NotifyFacts {
  /** An iPhone or iPad, which delivers web push only to a game added to the Home Screen. */
  ios: boolean;
  standalone: boolean;
  /** The browser has push (a service worker, the Push API, the server's key) and the player is signed in to the server. */
  push: boolean;
  /** The browser's permission for this site; null without the Notifications API. */
  permission: 'default' | 'granted' | 'denied' | null;
  answer: NotifyAnswer | null;
}

export function notifyStatus(f: NotifyFacts): NotifyStatus {
  if (f.ios && !f.standalone) return 'install';
  if (!f.push || f.permission === null) return 'unsupported';
  if (f.permission === 'denied') return 'blocked';
  return f.answer === 'yes' && f.permission === 'granted' ? 'on' : 'off';
}

/** What a battle's first End turn offers: the question, the install tip, or nothing (asked once, ever). */
export function offerOf(f: NotifyFacts): 'ask' | 'install' | null {
  if (f.answer !== null) return null;
  const s = notifyStatus(f);
  return s === 'install' ? 'install' : s === 'off' ? 'ask' : null;
}

/**
 * The small window over the game (the main menu's banner style): the question (`notifyYes`,
 * `notifyNo`), the install tip (`notifyOk`), or why turning them on failed (`notifyOk`).
 */
export function notifyAskHtml(kind: 'ask' | 'install' | 'failed'): string {
  const button = (cmd: string, key: string, primary: boolean) => `<button class="ew-btn${primary ? ' primary' : ''}" data-cmd="${cmd}">${esc(t(key))}</button>`;
  const body =
    kind === 'ask'
      ? `<p class="ew-lead">${esc(t('notify.ask'))}</p><div class="ew-bannerrow"><p>${esc(t('notify.askHint'))}</p></div><div class="ew-bannerrow ew-notifybtns">${button('notifyNo', 'notify.no', false)}${button('notifyYes', 'notify.yes', true)}</div>`
      : `<div class="ew-bannerrow"><p>${esc(t(kind === 'install' ? 'notify.install' : 'notify.failed'))}</p>${button('notifyOk', 'notify.ok', true)}</div>`;
  return `<div class="ew ew-banner ew-notify" style="${consoleStyle()}"><section class="ew-win" role="dialog" aria-label="${esc(t('notify.setting'))}">${body}</section></div>`;
}

/** The value Options shows on the notifications' line. */
export function notifyValueLabel(s: NotifyStatus): string {
  return t(s === 'on' ? 'notify.on' : s === 'off' ? 'notify.off' : s === 'blocked' ? 'notify.blocked' : 'notify.unsupported');
}

/** What the line's preview says: what they do, and why they cannot be had when so. */
export function notifyAbout(s: NotifyStatus): string {
  const why = s === 'blocked' ? 'notify.blockedHint' : s === 'unsupported' ? 'notify.unsupportedHint' : s === 'install' ? 'notify.install' : null;
  return why ? `${t('notify.settingHint')} ${t(why)}` : t('notify.settingHint');
}
