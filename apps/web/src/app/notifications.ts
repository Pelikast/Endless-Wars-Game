/**
 * Battle notifications on this device (docs/MATCHES.md § 7): the browser's permission, asked only
 * after a gesture of the player (never at load), its push subscription kept on the server (the
 * `push` function), the test notice of Options, the app icon's count (Badging API) and the service
 * worker's messages (a notice came; a notice was tapped). The answer is kept under `awm-match-notify`.
 */
import { fromBase64Url, isNoticeLang, PushClient, SupabaseService, type NoticeLang } from '@awm/online';
import { language } from '../i18n/index.js';
import { online } from '../online/client.js';
import { localJson } from '../storage.js';
import { isIos, isStandalone } from '../ui/import-screen.js';
import { notifyAskHtml, notifyStatus, offerOf, type NotifyAnswer, type NotifyFacts, type NotifyStatus } from '../ui/notify-ask.js';
import type { NotifyHooks } from '../ui/options-screen.js';
import type { WorkerMessage } from '../sw/push.js';
import { dom } from './context.js';
import { workerAvailable } from './updates.js';

/** The answer, and the subscription the server was last given for this browser (its endpoint and language). */
interface Kept {
  answer: NotifyAnswer;
  endpoint?: string;
  lang?: string;
}

const kept = localJson<Kept>('awm-match-notify');

const vapidKey = () => (import.meta.env as Record<string, string | undefined>).VITE_VAPID_PUBLIC_KEY ?? '';

/** The `push` function of the server, for a signed-in player; null without a server. */
function client(): PushClient | null {
  const o = online();
  return o instanceof SupabaseService && o.user() ? new PushClient(o) : null;
}

const noticeLang = (): NoticeLang => {
  const l = language();
  return isNoticeLang(l) ? l : 'en';
};

function facts(): NotifyFacts {
  const has = typeof Notification !== 'undefined';
  const k = kept.load();
  return {
    ios: isIos(),
    standalone: isStandalone(),
    push: has && workerAvailable() && 'PushManager' in window && !!vapidKey() && client() !== null,
    permission: has ? Notification.permission : null,
    answer: k?.answer ?? null,
  };
}

/** This device's notifications now (Options' line). */
const currentNotifyStatus = (): NotifyStatus => notifyStatus(facts());

/** The browser's subscription with the server's key, made if needed (the service worker is registered by app/updates.ts). */
async function subscription(): Promise<PushSubscription> {
  const reg = await navigator.serviceWorker.ready;
  const key = fromBase64Url(vapidKey());
  if (!key) throw new Error('malformed VAPID key');
  return (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(key) }));
}

/** Gives the server this browser's subscription, unless it already has it in this language. */
async function register(force: boolean): Promise<void> {
  const server = client();
  if (!server) throw new Error('signed out');
  const sub = await subscription();
  const lang = noticeLang();
  const k = kept.load();
  if (!force && k?.endpoint === sub.endpoint && k.lang === lang) return;
  await server.subscribe(sub.toJSON(), lang);
  kept.save({ answer: 'yes', endpoint: sub.endpoint, lang });
}

/**
 * Turns notifications on: the browser's prompt first, called before anything is awaited so that it
 * is still within the player's gesture. Returns the status reached.
 */
async function enableNotify(): Promise<NotifyStatus> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    kept.save({ answer: 'no' });
    return currentNotifyStatus();
  }
  await register(true);
  return currentNotifyStatus();
}

/** Turns them off on this device: the server forgets this browser, which drops its subscription. */
async function disableNotify(): Promise<void> {
  kept.save({ answer: 'no' });
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return;
  try {
    await client()?.unsubscribe(sub.endpoint);
  } finally {
    await sub.unsubscribe();
  }
}

/** Asks the server for a test notice to this browser; true once its push service took it. */
async function testNotify(): Promise<boolean> {
  const server = client();
  if (!server) return false;
  await register(false);
  const sub = await subscription();
  return server.test(sub.endpoint, noticeLang());
}

/** Options' line of the notifications. */
export const notifyOptions: NotifyHooks = {
  status: currentNotifyStatus,
  set: (on) => (on ? enableNotify() : disableNotify().then(currentNotifyStatus)),
  test: testNotify,
};

/**
 * At each start (signed in): a browser that renewed its subscription, or a language changed since,
 * gives the server the new one. Offline or the server away: the next start tries again.
 */
export function renewNotify(): void {
  if (currentNotifyStatus() !== 'on') return;
  register(false).catch(() => {});
}

/** The window on screen over the game, if any. */
let card: HTMLElement | null = null;

function closeCard(): void {
  card?.remove();
  card = null;
}

function showCard(kind: 'ask' | 'install' | 'failed'): void {
  closeCard();
  const holder = document.createElement('div');
  holder.innerHTML = notifyAskHtml(kind);
  const el = holder.firstElementChild;
  if (!(el instanceof HTMLElement)) return;
  el.addEventListener('click', (e) => {
    const cmd = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]')?.dataset.cmd;
    if (cmd === 'notifyYes') {
      closeCard();
      enableNotify().catch(() => showCard('failed'));
    } else if (cmd === 'notifyNo' || cmd === 'notifyOk') {
      if (cmd === 'notifyNo') kept.save({ answer: 'no' });
      closeCard();
    }
  });
  dom.app.appendChild(el);
  card = el;
  el.querySelector<HTMLElement>('.primary')?.focus({ preventScroll: true });
}

/** A battle's End turn was played: the question comes once, ever (on an iPhone in a tab, how to install first). */
export function offerNotify(): void {
  const offer = offerOf(facts());
  if (offer === 'install') kept.save({ answer: 'install' });
  if (offer) showCard(offer);
}

/** Leaving the game: the question goes with it, unanswered (asked again after a later End turn). */
export const closeNotifyCard = closeCard;

/** The app icon's number: the battles waiting for the player (none: no number). */
export function setBattleBadge(n: number): void {
  const nav: { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> } = navigator;
  (n > 0 ? nav.setAppBadge?.(n) : nav.clearAppBadge?.())?.catch(() => {});
}

const isWorkerMessage = (v: unknown): v is WorkerMessage =>
  !!v && typeof v === 'object' && 'type' in v && (v.type === 'awm-push' || v.type === 'awm-open') && 'match' in v && typeof v.match === 'string';

/** Calls `listener` with each message of the service worker; returns what stops listening. */
export function onWorkerMessage(listener: (m: WorkerMessage) => void): () => void {
  if (!workerAvailable()) return () => {};
  const handler = (e: MessageEvent) => {
    if (isWorkerMessage(e.data)) listener(e.data);
  };
  navigator.serviceWorker.addEventListener('message', handler);
  return () => navigator.serviceWorker.removeEventListener('message', handler);
}
