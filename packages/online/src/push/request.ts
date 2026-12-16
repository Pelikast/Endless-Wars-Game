import { isObject, type Checked } from '../validate.js';
import { checkPushSubscription, isPushEndpoint, type CheckedSubscription } from './endpoint.js';

/**
 * What a player asks of the `push` edge function (docs/MATCHES.md § 6), checked field by field by
 * the function and, before sending, by the client: keep this browser's subscription, drop it, or
 * send it a test notice.
 */

/** The languages a notice is worded in (the interface's six; the service worker cannot read the settings). */
const NOTICE_LANGS = ['fr', 'en', 'es', 'de', 'it', 'pt'] as const;
export type NoticeLang = (typeof NOTICE_LANGS)[number];

export const isNoticeLang = (v: unknown): v is NoticeLang => typeof v === 'string' && (NOTICE_LANGS as readonly string[]).includes(v);

export type PushCommand =
  | { op: 'subscribe'; subscription: CheckedSubscription; lang: NoticeLang }
  | { op: 'unsubscribe'; endpoint: string }
  | { op: 'test'; endpoint: string; lang: NoticeLang };

/**
 * A request to the `push` function, or why not. A test goes to the caller's own subscription named
 * by its endpoint (the browser that asked), never to an address of the request's choosing: the
 * function looks it up among the caller's rows.
 */
export function checkPushCommand(body: unknown): Checked<PushCommand> {
  if (!isObject(body)) return { ok: false, reason: 'request' };
  switch (body.op) {
    case 'subscribe': {
      const sub = checkPushSubscription(body.subscription);
      if (!sub.ok) return sub;
      return isNoticeLang(body.lang) ? { ok: true, value: { op: 'subscribe', subscription: sub.value, lang: body.lang } } : { ok: false, reason: 'lang' };
    }
    case 'unsubscribe':
    case 'test': {
      if (typeof body.endpoint !== 'string' || !isPushEndpoint(body.endpoint)) return { ok: false, reason: 'endpoint' };
      if (body.op === 'unsubscribe') return { ok: true, value: { op: 'unsubscribe', endpoint: body.endpoint } };
      return isNoticeLang(body.lang) ? { ok: true, value: { op: 'test', endpoint: body.endpoint, lang: body.lang } } : { ok: false, reason: 'lang' };
    }
    default:
      return { ok: false, reason: 'op' };
  }
}
