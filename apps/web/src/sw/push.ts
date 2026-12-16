import type { Messages } from '../i18n/en.js';

/**
 * The service worker's battle notices (docs/MATCHES.md § 7): a push message from the server (a small
 * JSON, packages/online/src/push/payload.ts) becomes a notification in the player's language; a tap
 * on it opens that battle. Compiled on its own into the `sw.js` the build writes (vite.config.ts),
 * with the texts of every language taken from `i18n/` at build time: the worker cannot read the
 * settings, so the language comes with the message. Nothing here is imported at run time.
 */

/** Every language's notice texts (`notify.push` of each language file). */
export type NoticeTexts = Record<string, Messages['notify']['push']>;

export type NoticeKind = keyof Messages['notify']['push'];

/** A notice as the server sends it: kind, battle id (empty for a test), map name, who played, language. */
export interface Notice {
  k: NoticeKind;
  m: string;
  map: string;
  by: string | null;
  lang: string;
}

/** What the page is told: a notice came for a battle (it reads it again at once), or the player tapped one. */
export type WorkerMessage = { type: 'awm-push'; match: string } | { type: 'awm-open'; match: string };

/** What a notice shows besides its title (`renotify`: a notice replacing another of its battle still rings). */
export interface NoticeOptions {
  body: string;
  tag: string;
  renotify: boolean;
  icon: string;
  data: { match: string };
}

/** The parts of the worker's global scope used here (the DOM library this package compiles with does not name them). */
export interface WorkerScope {
  registration: { scope: string; showNotification(title: string, options: NoticeOptions): Promise<void> };
  clients: { matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<WindowClientLike[]>; openWindow(url: string): Promise<unknown> };
  navigator: { setAppBadge?: () => Promise<void> };
  addEventListener(type: 'push', listener: (e: PushEventLike) => void): void;
  addEventListener(type: 'notificationclick', listener: (e: ClickEventLike) => void): void;
}

export interface WindowClientLike {
  url: string;
  focus(): Promise<unknown>;
  postMessage(message: WorkerMessage): void;
}

export interface PushEventLike {
  data: { json(): unknown } | null;
  waitUntil(work: Promise<unknown>): void;
}

export interface ClickEventLike {
  notification: { data: unknown; close(): void };
  waitUntil(work: Promise<unknown>): void;
}

const KINDS: readonly NoticeKind[] = ['turn', 'ended', 'joined', 'reminder', 'test'];
const BATTLE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isKind = (v: unknown): v is NoticeKind => typeof v === 'string' && (KINDS as readonly string[]).includes(v);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The notice a message carries, or null for anything else (a message is never trusted to be well formed). */
export function readNotice(data: unknown): Notice | null {
  if (!isRecord(data)) return null;
  const d = data;
  if (!isKind(d.k) || typeof d.m !== 'string' || typeof d.map !== 'string' || typeof d.lang !== 'string') return null;
  if (d.k === 'test' ? d.m !== '' : !BATTLE_ID.test(d.m)) return null;
  const by = typeof d.by === 'string' && d.by ? d.by : null;
  return { k: d.k, m: d.m, map: d.map, by, lang: d.lang };
}

/** A notice's title and text in its language (English when the language is unknown). */
export function noticeText(n: Notice, texts: NoticeTexts): { title: string; body: string } {
  const text = (texts[n.lang] ?? texts.en)?.[n.k];
  if (!text) return { title: 'Endless Wars', body: n.map };
  const named = 'anon' in text && !n.by ? text.anon : text.body;
  return { title: text.title, body: named.replace(/\{map\}/g, n.map).replace(/\{by\}/g, n.by ?? '') };
}

/**
 * The page a tap opens: the battle (`?match=`, followed by app/deep-links.ts) or, for a test, the
 * game. Until version 0.2.0 battles are shown only with `?dev=matches`.
 */
export function battleUrl(scope: string, match: string): string {
  return match ? `${scope}?match=${encodeURIComponent(match)}&dev=matches` : scope;
}

async function shown(scope: WorkerScope, n: Notice, texts: NoticeTexts): Promise<void> {
  const { title, body } = noticeText(n, texts);
  // One notification per battle (`tag`): a newer one replaces it.
  await scope.registration.showNotification(title, { body, tag: n.m || n.k, renotify: true, icon: './icon-192.png', data: { match: n.m } });
  if (n.k === 'turn' || n.k === 'reminder') await scope.navigator.setAppBadge?.().catch(() => {});
  if (!n.m) return;
  for (const c of await scope.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'awm-push', match: n.m });
}

async function opened(scope: WorkerScope, match: string): Promise<void> {
  const windows = await scope.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const open = windows.find((c) => c.url.startsWith(scope.registration.scope));
  if (!open) {
    await scope.clients.openWindow(battleUrl(scope.registration.scope, match));
    return;
  }
  await open.focus();
  if (match) open.postMessage({ type: 'awm-open', match });
}

/** Installs the `push` and `notificationclick` handlers on the worker. */
export function installPush(scope: WorkerScope, texts: NoticeTexts): void {
  scope.addEventListener('push', (e) => {
    let data: unknown = null;
    try {
      data = e.data?.json() ?? null;
    } catch {
      // Not JSON: not one of the server's notices.
    }
    const n = readNotice(data);
    if (n) e.waitUntil(shown(scope, n, texts));
  });
  scope.addEventListener('notificationclick', (e) => {
    e.notification.close();
    const data = e.notification.data;
    const match = isRecord(data) && typeof data.match === 'string' ? data.match : '';
    e.waitUntil(opened(scope, match));
  });
}
