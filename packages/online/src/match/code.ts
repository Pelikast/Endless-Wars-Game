/**
 * Invitation codes (docs/MATCHES.md § 5): what a creator sends their opponents, and what an opponent
 * types under Join. The installed web app (iPhone home screen) cannot open links, so an invitation is
 * 8 symbols read aloud or sent in a message. Pure, shared by the `match` function, `LocalMatches` and
 * the client, so that all three read a typed code the same way.
 */

/** 32 symbols, without 0, O, 1 and I (they read alike): 40 random bits in 8 symbols. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const LENGTH = 8;
const CODE = new RegExp(`^[${ALPHABET}]{${LENGTH}}$`);
/** The invitation of a battle made while invitations were links: 128 random bits in base64url, without padding. */
const LEGACY_TOKEN = /^[A-Za-z0-9_-]{22}$/;

const secureRandom = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));

/** A new code. Unbiased: 256 is a multiple of 32, so each byte's low five bits are uniform over the alphabet. */
export function drawCode(random: (n: number) => Uint8Array = secureRandom): string {
  return Array.from(random(LENGTH), (b) => ALPHABET.charAt(b & 31)).join('');
}

/** What a player may type (any case, with or without the dash, spaces around): the code, upper case and bare. */
const normalise = (typed: string): string => typed.toUpperCase().replace(/[\s-]/g, '');

/**
 * What an invitation is looked up by: the code as normalised (its hash is what the server keeps), or
 * a legacy token as it is (case matters in base64url). null when the text is neither.
 */
export function inviteKey(typed: string): string | null {
  const text = typed.trim();
  if (LEGACY_TOKEN.test(text)) return text;
  const code = normalise(text);
  return CODE.test(code) ? code : null;
}

/** A code as shown: ABCD-EFGH. Anything else (a legacy token) stays as it is. */
export function formatCode(code: string): string {
  return CODE.test(code) ? `${code.slice(0, LENGTH / 2)}-${code.slice(LENGTH / 2)}` : code;
}
