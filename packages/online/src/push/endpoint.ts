import { isObject, type Checked } from '../validate.js';
import { fromBase64Url } from './base64url.js';

/**
 * A browser's push subscription as the `push` function receives it (`PushSubscription.toJSON()`).
 * The server posts to the endpoint, so it must be a known push service's (docs/MATCHES.md § 6):
 * never an address a player chose (no request forgery towards anything else).
 */

/** The push services of the browsers: Chrome and Edge on Android (FCM), Firefox, Safari. */
const PUSH_HOSTS: ReadonlySet<string> = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);
/** Windows' push service gives a host per region under this domain. */
const WINDOWS_PUSH = '.notify.windows.com';
const MAX_ENDPOINT = 1024;
const P256_PUBLIC_BYTES = 65;
const AUTH_BYTES = 16;

export interface CheckedSubscription {
  endpoint: string;
  /** base64url, as sent (checked by length once decoded). */
  p256dh: string;
  auth: string;
}

/** Whether the server may post to this address: https on the default port, a push service's host, no credentials. */
export function isPushEndpoint(endpoint: string): boolean {
  if (endpoint.length > MAX_ENDPOINT) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    // Not an absolute URL: not an endpoint.
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  return PUSH_HOSTS.has(url.hostname) || (url.hostname.endsWith(WINDOWS_PUSH) && url.hostname.length > WINDOWS_PUSH.length);
}

/** A subscription to keep: an allowed endpoint, an uncompressed P-256 key and a 16-byte secret. */
export function checkPushSubscription(raw: unknown): Checked<CheckedSubscription> {
  if (!isObject(raw) || typeof raw.endpoint !== 'string' || !isPushEndpoint(raw.endpoint)) return { ok: false, reason: 'endpoint' };
  const keys = raw.keys;
  if (!isObject(keys) || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return { ok: false, reason: 'keys' };
  const p256dh = keys.p256dh.length <= 100 ? fromBase64Url(keys.p256dh) : null;
  const auth = keys.auth.length <= 30 ? fromBase64Url(keys.auth) : null;
  if (p256dh?.length !== P256_PUBLIC_BYTES || p256dh[0] !== 4 || auth?.length !== AUTH_BYTES) return { ok: false, reason: 'keys' };
  return { ok: true, value: { endpoint: raw.endpoint, p256dh: keys.p256dh, auth: keys.auth } };
}
