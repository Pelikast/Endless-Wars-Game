/**
 * Web Push message encryption (RFC 8291, "aes128gcm" content coding of RFC 8188), with WebCrypto
 * only (Deno, browsers and Node have it): the push service relays a message it cannot read.
 * Checked byte for byte against RFC 8291 Appendix A (test/push.test.ts).
 */

/** One record holds the whole message (a notice is far below it). */
const RECORD_SIZE = 4096;
/** RFC 8188 § 2: the last record ends with this delimiter before any padding. */
const LAST_RECORD = 0x02;
const PUBLIC_KEY_BYTES = 65;

const text = (s: string) => new TextEncoder().encode(s);

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** HKDF-SHA-256 (extract with `salt`, then expand with `info`) to `bytes` bytes. */
async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', concat(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: concat(salt), info: concat(info) }, key, bytes * 8));
}

/** A subscription's keys, as the browser gives them (`PushSubscription.getKey`). */
export interface PushKeys {
  /** The user agent's P-256 public key, uncompressed (65 bytes). */
  p256dh: Uint8Array;
  /** Its authentication secret (16 bytes). */
  auth: Uint8Array;
}

/** A WebCrypto key (`CryptoKey`, which this package's type libraries do not name globally). */
export type WebKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** An ECDH or ECDSA P-256 key pair (WebCrypto's `CryptoKeyPair`). */
export interface KeyPair {
  publicKey: WebKey;
  privateKey: WebKey;
}

/** What a test fixes; the server leaves both to chance (a fresh key pair and salt per message). */
export interface EncryptOptions {
  salt?: Uint8Array;
  serverKeys?: KeyPair;
}

/**
 * The encrypted body of a push message: header (salt, record size, the sender's one-time public
 * key) then the AES-128-GCM record. Sent with `Content-Encoding: aes128gcm`.
 */
export async function encryptPush(payload: Uint8Array, keys: PushKeys, opts: EncryptOptions = {}): Promise<Uint8Array> {
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const server: KeyPair = opts.serverKeys ?? (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']));
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', server.publicKey));
  const agent = await crypto.subtle.importKey('raw', concat(keys.p256dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: agent }, server.privateKey, 256));
  // RFC 8291 § 3.4: the auth secret salts the shared secret, bound to both public keys.
  const ikm = await hkdf(shared, keys.auth, concat(text('WebPush: info\0'), keys.p256dh, serverPublic), 32);
  const cek = await hkdf(ikm, salt, text('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(ikm, salt, text('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const record = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(payload, Uint8Array.of(LAST_RECORD))));
  const header = new Uint8Array(16 + 4 + 1 + PUBLIC_KEY_BYTES);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = PUBLIC_KEY_BYTES;
  header.set(serverPublic, 21);
  return concat(header, record);
}
