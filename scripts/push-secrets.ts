/**
 * Puts the server's secrets for battle notifications in Supabase Vault (docs/MATCHES.md § 6),
 * through the management API, and never prints them: the VAPID key pair that signs push messages
 * (made here with WebCrypto) and the secret the cron job sends `match-tick`. A secret Vault already
 * holds is kept (new VAPID keys would orphan every browser's subscription). The VAPID public key,
 * public by nature, is written to apps/web/.env.production for the client's build.
 *
 * Usage: SUPABASE_ACCESS_TOKEN=… NODE_USE_ENV_PROXY=1 npx vite-node scripts/push-secrets.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { toBase64Url } from '@awm/online';

const PROJECT = 'zzaqfkwehwphuzzwtbhy';
const ENV_FILE = new URL('../apps/web/.env.production', import.meta.url);
const ENV_KEY = 'VITE_VAPID_PUBLIC_KEY';
const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) throw new Error('Needs SUPABASE_ACCESS_TOKEN.');

/** One SQL query on the project (its rows). The secrets travel only in this request's body. */
async function sql<T>(query: string): Promise<T[]> {
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  // The answer to a query holding a secret is never shown: only its status.
  if (!res.ok) throw new Error(`query refused: ${res.status}`);
  return (await res.json()) as T[];
}

/** A secret's value as SQL text: base64url only, checked, so it needs no escaping. */
function literal(value: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('not base64url');
  return `'${value}'`;
}

const storeSecret = (name: string, value: string) => sql(`select vault.create_secret(${literal(value)}, '${name}')`);

async function vapidPair(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
  if (!d) throw new Error('no private scalar');
  return { publicKey, privateKey: d };
}

function writePublicKey(publicKey: string): void {
  const text = readFileSync(ENV_FILE, 'utf8');
  const line = `${ENV_KEY}=${publicKey}`;
  const next = text.includes(`${ENV_KEY}=`)
    ? text.replace(new RegExp(`^${ENV_KEY}=.*$`, 'm'), line)
    : `${text.trimEnd()}\n# The server's VAPID public key (battle notifications): browsers subscribe with it.\n${line}\n`;
  writeFileSync(ENV_FILE, next);
}

const held = new Set((await sql<{ name: string }>(`select name from vault.secrets where name in ('vapid_public_key', 'vapid_private_key', 'match_tick_secret')`)).map((r) => r.name));

if (!held.has('vapid_public_key') || !held.has('vapid_private_key')) {
  if (held.has('vapid_public_key') || held.has('vapid_private_key')) throw new Error('Vault holds half a VAPID key pair: remove it by hand first.');
  const keys = await vapidPair();
  await storeSecret('vapid_private_key', keys.privateKey);
  await storeSecret('vapid_public_key', keys.publicKey);
  console.log('VAPID key pair made and kept in Vault.');
} else console.log('VAPID key pair already in Vault: kept.');

// The public key is public (every browser receives it): read back to write the client's setting.
const [pub] = await sql<{ decrypted_secret: string }>(`select decrypted_secret from vault.decrypted_secrets where name = 'vapid_public_key'`);
if (!pub) throw new Error('VAPID public key not found in Vault.');
writePublicKey(pub.decrypted_secret);
console.log(`${ENV_KEY} written to apps/web/.env.production.`);

if (!held.has('match_tick_secret')) {
  await storeSecret('match_tick_secret', toBase64Url(crypto.getRandomValues(new Uint8Array(32))));
  console.log('Cron secret made and kept in Vault.');
} else console.log('Cron secret already in Vault: kept.');
