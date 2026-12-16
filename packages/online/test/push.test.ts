import { describe, expect, it } from 'vitest';
import {
  checkPushCommand,
  checkPushSubscription,
  encryptPush,
  fromBase64Url,
  isPushEndpoint,
  MAX_PAYLOAD_BYTES,
  noticePayload,
  PushClient,
  pushRequest,
  toBase64Url,
  vapidAuthorization,
  type KeyPair,
  type PushNotice,
} from '../src/index.js';

/** Web Push (docs/MATCHES.md § 6): encryption checked against RFC 8291 Appendix A, VAPID (RFC 8292), endpoints, notices. */

const b64 = (s: string) => {
  const bytes = fromBase64Url(s);
  if (!bytes) throw new Error(`not base64url: ${s}`);
  return bytes;
};

/** RFC 8291, Appendix A "Intermediate Values for Encryption". */
const RFC8291 = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

/** The application server's key pair of the RFC, as WebCrypto keys (a P-256 JWK takes the point's halves). */
async function rfcServerKeys(): Promise<KeyPair> {
  const pub = b64(RFC8291.asPublic);
  const jwk = { kty: 'EC', crv: 'P-256', x: toBase64Url(pub.slice(1, 33)), y: toBase64Url(pub.slice(33, 65)) };
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' };
  return {
    publicKey: await crypto.subtle.importKey('jwk', jwk, ecdh, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: RFC8291.asPrivate }, ecdh, true, ['deriveBits']),
  };
}

describe('push message encryption (RFC 8291)', () => {
  it('gives the body of RFC 8291 Appendix A, byte for byte', async () => {
    const body = await encryptPush(new TextEncoder().encode(RFC8291.plaintext), { p256dh: b64(RFC8291.uaPublic), auth: b64(RFC8291.auth) }, { salt: b64(RFC8291.salt), serverKeys: await rfcServerKeys() });
    expect(toBase64Url(body)).toBe(RFC8291.body);
  });

  it('draws a fresh salt and key pair for every message', async () => {
    const keys = { p256dh: b64(RFC8291.uaPublic), auth: b64(RFC8291.auth) };
    const payload = new TextEncoder().encode('{}');
    const [a, b] = await Promise.all([encryptPush(payload, keys), encryptPush(payload, keys)]);
    expect(toBase64Url(a.slice(0, 16))).not.toBe(toBase64Url(b.slice(0, 16)));
    expect(toBase64Url(a.slice(21, 86))).not.toBe(toBase64Url(b.slice(21, 86)));
    // Header (86 bytes), the payload and its delimiter, the 16-byte tag.
    expect(a.length).toBe(86 + payload.length + 1 + 16);
  });

  it('reads and writes base64url', () => {
    expect(toBase64Url(Uint8Array.of(0xfb, 0xff, 0xfe))).toBe('-__-');
    expect(fromBase64Url('-__-')).toEqual(Uint8Array.of(0xfb, 0xff, 0xfe));
    expect(fromBase64Url('AQ==')).toEqual(Uint8Array.of(1));
    expect(fromBase64Url('A')).toBeNull();
    expect(fromBase64Url('a+b/')).toBeNull();
  });
});

const raw = async (key: KeyPair['publicKey']) => new Uint8Array(await crypto.subtle.exportKey('raw', key));
const hkdf = async (ikm: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>, info: string | Uint8Array<ArrayBuffer>, bytes: number) => {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const infoBytes = typeof info === 'string' ? new TextEncoder().encode(info) : info;
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: infoBytes }, key, bytes * 8));
};

/** What the browser does with a push body (RFC 8291 § 3.4, written apart from the server's code). */
async function decryptAsBrowser(body: Uint8Array, agent: KeyPair, auth: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const salt = body.slice(0, 16);
  expect(new DataView(body.buffer, body.byteOffset).getUint32(16)).toBe(4096);
  const serverPublic = body.slice(21, 21 + body[20]!);
  const server = await crypto.subtle.importKey('raw', serverPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: server }, agent.privateKey, 256));
  const agentPublic = await raw(agent.publicKey);
  const info = new Uint8Array([...new TextEncoder().encode('WebPush: info\0'), ...agentPublic, ...serverPublic]);
  const ikm = await hkdf(shared, auth, info, 32);
  const cek = await crypto.subtle.importKey('raw', await hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12) }, cek, body.slice(21 + body[20]!)));
  expect(plain.at(-1)).toBe(2);
  return plain.slice(0, -1);
}

/** A VAPID key pair as the server keeps it (base64url public point and private scalar). */
async function vapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { pair, keys: { publicKey: toBase64Url(await raw(pair.publicKey)), privateKey: jwk.d! } };
}

describe('VAPID (RFC 8292)', () => {
  it('signs a claim for the push service origin that the public key verifies', async () => {
    const { pair, keys } = await vapidKeys();
    const header = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', keys, 'https://endless-wars.netlify.app', 1_000_000);
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
    expect(k).toBe(keys.publicKey);
    const [head, claims, signature] = token!.split('.');
    const decode = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)!));
    expect(decode(head!)).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(decode(claims!)).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_000_000 + 12 * 3600, sub: 'https://endless-wars.netlify.app' });
    const signed = new TextEncoder().encode(`${head}.${claims}`);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, fromBase64Url(signature!)!, signed)).toBe(true);
    await expect(vapidAuthorization('https://fcm.googleapis.com/x', { ...keys, privateKey: 'AAAA' }, 's', 0)).rejects.toThrow();
  });
});

describe('push subscriptions and notices', () => {
  const keys = { p256dh: RFC8291.uaPublic, auth: RFC8291.auth };
  it('posts only to the browsers push services', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/Q', 'https://wns2-par02p.notify.windows.com/w/?token=x'])
      expect(isPushEndpoint(ok), ok).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://notify.windows.com/x', 'https://u:p@fcm.googleapis.com/x', 'https://127.0.0.1/x', 'not a url', `https://fcm.googleapis.com/${'x'.repeat(1100)}`])
      expect(isPushEndpoint(bad), bad).toBe(false);
  });

  it('checks a subscription keys by their decoded length', () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/x';
    expect(checkPushSubscription({ endpoint, expirationTime: null, keys })).toEqual({ ok: true, value: { endpoint, ...keys } });
    expect(checkPushSubscription({ endpoint: 'https://evil.example/', keys })).toMatchObject({ reason: 'endpoint' });
    expect(checkPushSubscription({ endpoint, keys: { ...keys, auth: 'AAAA' } })).toMatchObject({ reason: 'keys' });
    expect(checkPushSubscription({ endpoint, keys: { ...keys, p256dh: RFC8291.auth } })).toMatchObject({ reason: 'keys' });
    expect(checkPushSubscription({ endpoint })).toMatchObject({ reason: 'keys' });
    expect(checkPushSubscription('x')).toMatchObject({ reason: 'endpoint' });
  });

  it('keeps a notice under its size by shortening the names', () => {
    const notice: PushNotice = { k: 'turn', m: '00000000-0000-4000-8000-000000000001', map: 'Island', by: 'Ann', lang: 'fr' };
    expect(JSON.parse(new TextDecoder().decode(noticePayload(notice)))).toEqual(notice);
    const long = noticePayload({ ...notice, map: 'Île '.repeat(80), by: '名前'.repeat(40) });
    expect(long.length).toBeLessThanOrEqual(MAX_PAYLOAD_BYTES);
    const read = JSON.parse(new TextDecoder().decode(long));
    expect(read.map.length).toBeGreaterThan(10);
    expect(read.by.length).toBeGreaterThan(10);
  });

  it('builds a request the browser reads', async () => {
    const agent = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const sub = { endpoint: 'https://web.push.apple.com/abc', p256dh: toBase64Url(await raw(agent.publicKey)), auth: toBase64Url(auth) };
    const notice: PushNotice = { k: 'ended', m: '00000000-0000-4000-8000-000000000001', map: 'River', by: null, lang: 'en' };
    const req = await pushRequest(sub, notice, (await vapidKeys()).keys, 'https://endless-wars.netlify.app', 1_000_000);
    expect(req.endpoint).toBe(sub.endpoint);
    expect(req.headers).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '86400', Urgency: 'normal', Topic: '00000000000040008000000000000001' });
    expect(req.headers.Authorization).toMatch(/^vapid t=/);
    expect(JSON.parse(new TextDecoder().decode(await decryptAsBrowser(req.body, agent, auth)))).toEqual(notice);
  });
});

describe('requests to the push function', () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/x';
  const subscription = { endpoint, expirationTime: null, keys: { p256dh: RFC8291.uaPublic, auth: RFC8291.auth } };

  it('checks every field', () => {
    expect(checkPushCommand({ op: 'subscribe', subscription, lang: 'fr' })).toEqual({
      ok: true,
      value: { op: 'subscribe', subscription: { endpoint, p256dh: RFC8291.uaPublic, auth: RFC8291.auth }, lang: 'fr' },
    });
    expect(checkPushCommand({ op: 'subscribe', subscription, lang: 'xx' })).toMatchObject({ reason: 'lang' });
    expect(checkPushCommand({ op: 'subscribe', subscription: { ...subscription, endpoint: 'https://evil.example/' }, lang: 'fr' })).toMatchObject({ reason: 'endpoint' });
    expect(checkPushCommand({ op: 'unsubscribe', endpoint })).toEqual({ ok: true, value: { op: 'unsubscribe', endpoint } });
    expect(checkPushCommand({ op: 'unsubscribe', endpoint: 'http://fcm.googleapis.com/x' })).toMatchObject({ reason: 'endpoint' });
    expect(checkPushCommand({ op: 'test', endpoint, lang: 'de' })).toEqual({ ok: true, value: { op: 'test', endpoint, lang: 'de' } });
    expect(checkPushCommand({ op: 'test', endpoint })).toMatchObject({ reason: 'lang' });
    expect(checkPushCommand({ op: 'send', endpoint })).toMatchObject({ reason: 'op' });
    expect(checkPushCommand([])).toMatchObject({ reason: 'request' });
  });

  it('sends only what the server accepts', async () => {
    const sent: unknown[] = [];
    const answer = (body: unknown) => (body && typeof body === 'object' && 'op' in body && body.op === 'test' ? { delivered: true } : { ok: true });
    const client = new PushClient({ request: async <T>(_m: string, path: string, body?: unknown) => (sent.push([path, body]), answer(body) as T) });
    await client.subscribe(subscription, 'en');
    expect(await client.test(endpoint, 'en')).toBe(true);
    await expect(client.unsubscribe('https://evil.example/')).rejects.toMatchObject({ code: 'invalid', reason: 'endpoint' });
    expect(sent).toEqual([
      ['/functions/v1/push', { op: 'subscribe', subscription, lang: 'en' }],
      ['/functions/v1/push', { op: 'test', endpoint, lang: 'en' }],
    ]);
  });

  it('gives a test notice its own topic', async () => {
    const agent = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const sub = { endpoint, p256dh: toBase64Url(await raw(agent.publicKey)), auth: toBase64Url(new Uint8Array(16)) };
    const req = await pushRequest(sub, { k: 'test', m: '', map: '', by: null, lang: 'en' }, (await vapidKeys()).keys, 'https://endless-wars.netlify.app', 1_000_000);
    expect(req.headers.Topic).toBe('test');
  });
});
