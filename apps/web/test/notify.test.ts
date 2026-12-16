import { describe, expect, it } from 'vitest';
import { noticePayload, type PushNotice } from '@awm/online';
import { LANGUAGES, setLanguage } from '../src/i18n/index.js';
import { battleUrl, installPush, noticeText, readNotice, type NoticeOptions, type NoticeTexts, type WorkerMessage, type WorkerScope } from '../src/sw/push.js';
import { notifyAbout, notifyStatus, notifyValueLabel, offerOf, type NotifyFacts } from '../src/ui/notify-ask.js';

/** Battle notifications (docs/MATCHES.md § 7): when they can be had and are asked, and the service worker's handlers. */

setLanguage('en');

const texts: NoticeTexts = Object.fromEntries(Object.entries(LANGUAGES).map(([lang, { messages }]) => [lang, messages.notify.push]));
const id = '00000000-0000-4000-8000-000000000001';

describe('whether notifications can be had, and the one question', () => {
  const ready: NotifyFacts = { ios: false, standalone: false, push: true, permission: 'default', answer: null };

  it('reads the device and the answer', () => {
    expect(notifyStatus(ready)).toBe('off');
    expect(notifyStatus({ ...ready, permission: 'granted', answer: 'yes' })).toBe('on');
    // Allowed for the site but turned off in the game, or the other way round: off.
    expect(notifyStatus({ ...ready, permission: 'granted', answer: 'no' })).toBe('off');
    expect(notifyStatus({ ...ready, permission: 'default', answer: 'yes' })).toBe('off');
    expect(notifyStatus({ ...ready, permission: 'denied' })).toBe('blocked');
    expect(notifyStatus({ ...ready, push: false })).toBe('unsupported');
    expect(notifyStatus({ ...ready, permission: null })).toBe('unsupported');
    expect(notifyStatus({ ...ready, ios: true })).toBe('install');
    expect(notifyStatus({ ...ready, ios: true, standalone: true })).toBe('off');
  });

  it('asks once, and on an iPhone in a tab tells how to install first', () => {
    expect(offerOf(ready)).toBe('ask');
    expect(offerOf({ ...ready, answer: 'no' })).toBeNull();
    expect(offerOf({ ...ready, answer: 'install' })).toBeNull();
    expect(offerOf({ ...ready, ios: true })).toBe('install');
    expect(offerOf({ ...ready, permission: 'denied' })).toBeNull();
    expect(offerOf({ ...ready, push: false })).toBeNull();
  });

  // The question's window needs the console's drawings (a canvas): the e2e scenario shows it.
  it('words the Options line', () => {
    expect(notifyValueLabel('on')).toBe('On');
    expect(notifyValueLabel('install')).toBe('Not available');
    expect(notifyAbout('blocked')).toContain('browser');
  });
});

describe("the service worker's notices", () => {
  const notice = (over: Partial<PushNotice> = {}): PushNotice => ({ k: 'turn', m: id, map: 'River', by: 'Ann', lang: 'fr', ...over });
  /** As the server sends it: the payload bytes, read back. */
  const sent = (n: PushNotice) => JSON.parse(new TextDecoder().decode(noticePayload(n)));

  it('reads only the notices the server sends', () => {
    expect(readNotice(sent(notice()))).toEqual(notice());
    expect(readNotice(sent(notice({ k: 'test', m: '', map: '', by: null })))).toEqual({ k: 'test', m: '', map: '', by: null, lang: 'fr' });
    for (const bad of [null, [], 'x', { ...notice(), k: 'spam' }, { ...notice(), m: 'javascript:alert(1)' }, { ...notice(), k: 'test' }, { ...notice(), map: 3 }]) expect(readNotice(bad)).toBeNull();
  });

  it('words a notice in its language', () => {
    expect(noticeText(notice(), texts)).toEqual({ title: 'À toi de jouer', body: 'Ann a joué sur River : à toi.' });
    expect(noticeText(notice({ by: null }), texts).body).toBe('À toi de jouer sur River.');
    expect(noticeText(notice({ k: 'reminder', by: null, lang: 'de' }), texts).title).toBe('Deine Zugzeit läuft ab');
    expect(noticeText(notice({ lang: 'xx' }), texts).title).toBe('Your turn');
    expect(noticeText(notice({ k: 'joined', by: null, lang: 'en' }), texts).body).toBe('A player joined the battle on River.');
  });

  it('has every notice in every language, with its names', () => {
    for (const [lang, t] of Object.entries(texts)) {
      for (const [kind, text] of Object.entries(t)) {
        expect(text.title, `${lang} ${kind}`).toBeTruthy();
        if (kind !== 'test') expect(text.body, `${lang} ${kind}`).toContain('{map}');
        if ('anon' in text) expect(text.body, `${lang} ${kind}`).toContain('{by}');
      }
    }
  });

  it('opens the battle (behind the flag until 0.2.0)', () => {
    expect(battleUrl('https://e.example/game/', id)).toBe(`https://e.example/game/?match=${id}&dev=matches`);
    expect(battleUrl('https://e.example/game/', '')).toBe('https://e.example/game/');
  });

  /** A worker scope that records what the handlers do. */
  function fakeScope(windows: string[]) {
    const shown: [string, NoticeOptions][] = [];
    const messages: [string, WorkerMessage][] = [];
    const opened: string[] = [];
    const focused: string[] = [];
    let badges = 0;
    const handlers: Record<string, (e: never) => void> = {};
    const scope: WorkerScope = {
      registration: { scope: 'https://e.example/', showNotification: async (title, options) => void shown.push([title, options]) },
      clients: {
        matchAll: async () => windows.map((url) => ({ url, focus: async () => focused.push(url), postMessage: (m: WorkerMessage) => messages.push([url, m]) })),
        openWindow: async (url) => opened.push(url),
      },
      navigator: { setAppBadge: async () => void badges++ },
      addEventListener: (type: string, listener: (e: never) => void) => (handlers[type] = listener),
    };
    installPush(scope, texts);
    const run = async (type: string, event: object) => {
      const work: Promise<unknown>[] = [];
      handlers[type]?.({ ...event, waitUntil: (p: Promise<unknown>) => work.push(p) } as never);
      await Promise.all(work);
    };
    return { shown, messages, opened, focused, badges: () => badges, run };
  }

  it('shows a notice, tells the open pages, and marks the icon', async () => {
    const sw = fakeScope(['https://e.example/?dev=matches']);
    await sw.run('push', { data: { json: () => sent(notice()) } });
    expect(sw.shown).toEqual([['À toi de jouer', { body: 'Ann a joué sur River : à toi.', tag: id, renotify: true, icon: './icon-192.png', data: { match: id } }]]);
    expect(sw.messages).toEqual([['https://e.example/?dev=matches', { type: 'awm-push', match: id }]]);
    expect(sw.badges()).toBe(1);
    await sw.run('push', { data: { json: () => sent(notice({ k: 'ended', by: null })) } });
    expect(sw.badges()).toBe(1);
    await sw.run('push', { data: { json: () => JSON.parse('{"k": "spam"}') } });
    await sw.run('push', { data: { json: () => JSON.parse('not json') } });
    expect(sw.shown).toHaveLength(2);
  });

  it('a tap opens the battle: in the open page, or a new one', async () => {
    const open = fakeScope(['https://e.example/?dev=matches']);
    await open.run('notificationclick', { notification: { data: { match: id }, close: () => {} } });
    expect(open.focused).toEqual(['https://e.example/?dev=matches']);
    expect(open.messages).toEqual([['https://e.example/?dev=matches', { type: 'awm-open', match: id }]]);
    const closed = fakeScope(['https://other.example/']);
    await closed.run('notificationclick', { notification: { data: { match: id }, close: () => {} } });
    expect(closed.opened).toEqual([`https://e.example/?match=${id}&dev=matches`]);
  });
});
