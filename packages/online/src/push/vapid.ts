import { fromBase64Url, toBase64Url } from './base64url.js';

/**
 * VAPID (RFC 8292): the server signs a short-lived claim (ES256 JWT) so that push services know
 * who sends and a leaked subscription is useless to anyone else. WebCrypto only.
 */

/** RFC 8292 § 2: a token lives at most 24 hours; ours live 12, renewed for each sending. */
const TOKEN_LIFETIME_S = 12 * 3600;

/** The server's VAPID key pair: the uncompressed P-256 public key (65 bytes) and the private scalar (32 bytes), base64url. */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

const json64 = (v: unknown) => toBase64Url(new TextEncoder().encode(JSON.stringify(v)));

/** The ECDSA signing key of a VAPID key pair (a P-256 JWK names the public point's halves). */
async function signingKey(keys: VapidKeys) {
  const pub = fromBase64Url(keys.publicKey);
  const d = fromBase64Url(keys.privateKey);
  if (!pub || pub.length !== 65 || pub[0] !== 4 || !d || d.length !== 32) throw new Error('malformed VAPID keys');
  const jwk = { kty: 'EC', crv: 'P-256', x: toBase64Url(pub.slice(1, 33)), y: toBase64Url(pub.slice(33)), d: keys.privateKey };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

/**
 * The `Authorization` header for a message to `endpoint` (RFC 8292 § 3: `vapid t=<JWT>, k=<public key>`).
 * `subject`: how the push service may reach the sender (the site's address); `nowSeconds`: the clock.
 */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, nowSeconds: number): Promise<string> {
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(nowSeconds) + TOKEN_LIFETIME_S, sub: subject };
  const unsigned = `${json64({ typ: 'JWT', alg: 'ES256' })}.${json64(claims)}`;
  // WebCrypto signs ECDSA as r || s (IEEE P1363), the form JWS ES256 wants (RFC 7518 § 3.4).
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await signingKey(keys), new TextEncoder().encode(unsigned));
  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${keys.publicKey}`;
}
