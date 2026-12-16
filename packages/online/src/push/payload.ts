import { fromBase64Url } from './base64url.js';
import { encryptPush } from './encrypt.js';
import { vapidAuthorization, type VapidKeys } from './vapid.js';
import type { CheckedSubscription } from './endpoint.js';

/**
 * What a battle notice says and how it is sent (docs/MATCHES.md § 6, § 7): a small JSON the
 * service worker turns into text in the player's language, encrypted for the subscription and
 * signed with VAPID. The `match` function and `match-tick` post the request this builds.
 */

/** A payload stays small: push services take 4 KB, but a notice needs no more than this. */
export const MAX_PAYLOAD_BYTES = 200;
/** A notice waits a day for an offline phone. */
const TTL_SECONDS = 86_400;

/** `test`: the notice Options sends to check the device (no battle: `m` and `map` are empty). */
export type NoticeKind = 'turn' | 'ended' | 'joined' | 'reminder' | 'test';

/** k: kind, m: battle id, map: map name, by: the opponent's name (none for a reminder), lang: the player's language. */
export interface PushNotice {
  k: NoticeKind;
  m: string;
  map: string;
  by: string | null;
  lang: string;
}

const utf8 = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

/** The notice as bytes, its names shortened (by characters, the longer first) until it fits `MAX_PAYLOAD_BYTES`. */
export function noticePayload(notice: PushNotice): Uint8Array {
  let n = { ...notice, map: [...notice.map], by: notice.by === null ? null : [...notice.by] };
  const encode = () => utf8({ ...n, map: n.map.join(''), by: n.by?.join('') ?? null });
  let bytes = encode();
  while (bytes.length > MAX_PAYLOAD_BYTES && (n.map.length || n.by?.length)) {
    const by = n.by;
    n = by && by.length > n.map.length ? { ...n, by: by.slice(0, -1) } : { ...n, map: n.map.slice(0, -1) };
    bytes = encode();
  }
  return bytes;
}

/** A push request ready to post: the endpoint, its headers and the encrypted body. */
export interface PushRequest {
  endpoint: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

/**
 * The request delivering `notice` to a checked subscription. `Topic` (the battle id without its
 * dashes: 32 characters of the base64url alphabet, RFC 8030 § 5.4; a test's kind) lets a newer
 * notice of a battle replace one still waiting.
 */
export async function pushRequest(sub: CheckedSubscription, notice: PushNotice, vapid: VapidKeys, subject: string, nowSeconds: number): Promise<PushRequest> {
  const p256dh = fromBase64Url(sub.p256dh);
  const auth = fromBase64Url(sub.auth);
  if (!p256dh || !auth) throw new Error('unchecked subscription');
  return {
    endpoint: sub.endpoint,
    headers: {
      Authorization: await vapidAuthorization(sub.endpoint, vapid, subject, nowSeconds),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(TTL_SECONDS),
      Urgency: 'normal',
      Topic: (notice.m || notice.k).replace(/-/g, '').slice(0, 32),
    },
    body: await encryptPush(noticePayload(notice), { p256dh, auth }),
  };
}
