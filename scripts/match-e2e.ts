/**
 * Plays online battles end to end against the Supabase project (docs/MATCHES.md § 10, lot 2): two
 * throw-away accounts play a fog battle on a demo map, the computer choosing each order from the
 * seat's own view through `SupabaseMatches` (the client's code); the checks a client can make on the
 * server's guards; the round-trip times; then both accounts are deleted through `delete-account`,
 * which resigns the running battle first.
 *
 * Usage: SUPABASE_SERVICE_ROLE_KEY=… NODE_USE_ENV_PROXY=1 npx vite-node scripts/match-e2e.ts [orders]
 * The service role key makes the accounts and their sign-in codes with the auth server's admin API
 * (no e-mail is sent); it stays in that machine's environment, never in the repository or the chat.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Action, MapDef } from '@awm/engine';
import { nextAiAction } from '@awm/ai';
import { applyViewDiff, canonicalJson, OnlineError, rulesFor, SupabaseMatches, SupabaseService, type MatchView } from '@awm/online';
import river from '../apps/web/src/maps/river.json';

const root = fileURLToPath(new URL('../', import.meta.url));
const env = Object.fromEntries(
  readFileSync(`${root}apps/web/.env.production`, 'utf8')
    .split('\n')
    .flatMap((l) => (/^[A-Z_]+=/.test(l) ? [l.split('=', 2) as [string, string]] : [])),
);
const url = env.VITE_SUPABASE_URL;
const anonKey = env.VITE_SUPABASE_ANON_KEY;
const admin = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !anonKey || !admin) throw new Error('Needs apps/web/.env.production and SUPABASE_SERVICE_ROLE_KEY.');
const adminHeaders = { apikey: admin, Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' };
const orders = Number(process.argv[2] ?? 60);

let failures = 0;
function check(ok: boolean, what: string) {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
}

async function jsonOf(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

/** A confirmed account and a signed-in client for it (its sign-in code made by the auth server's admin API). */
async function player(label: string) {
  const email = `ew-match-e2e-${label}-${Date.now().toString(36)}@example.com`;
  await jsonOf(await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ email, email_confirm: true }) }));
  const link = (await jsonOf(await fetch(`${url}/auth/v1/admin/generate_link`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ type: 'magiclink', email }) }))) as { email_otp?: string; properties?: { email_otp?: string } };
  const code = link.email_otp ?? link.properties?.email_otp;
  if (!code) throw new Error('no sign-in code');
  const online = new SupabaseService({ url: url!, anonKey: anonKey! });
  await online.verifyCode(email, code);
  await online.rename(`E2E ${label}`);
  return { online, matches: new SupabaseMatches(online) };
}

const reasonOf = (e: unknown) => (e instanceof OnlineError ? `${e.code}:${e.reason ?? ''}` : String(e));
async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'accepted';
  } catch (e) {
    return reasonOf(e);
  }
}

const percentile = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] ?? NaN;
const ms = (t0: number) => Math.round(performance.now() - t0);
function timed<T>(times: number[], p: Promise<T>): Promise<T> {
  const t0 = performance.now();
  return p.finally(() => times.push(ms(t0)));
}

const [ann, bob] = [await player('ann'), await player('bob')];
const map = river as MapDef;
const rules = rulesFor(map, map.rules.base).rules;
const times = { create: [] as number[], join: [] as number[], act: [] as number[], view: [] as number[], list: [] as number[] };

const made = await timed(times.create, ann.matches.create({ map, settings: { fog: true, funds: 1000, turnHours: 24 }, co: null }));
const { code } = made;
check(made.match.status === 'open' && /^[23456789A-HJ-NP-Z]{8}$/.test(code), 'created, with an 8-symbol invitation code');
check((await refusal(bob.matches.join('ZZZZ-ZZZZ', null))) === 'notFound:', 'an unknown invitation is refused');
const seen = await bob.matches.peek(`${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase());
check(seen.mapName === map.name && seen.creator === 'E2E ann' && seen.taken === 1 && seen.seats === 2, 'the code shows the battle before it is taken, typed in lower case with a dash');
const joined = await timed(times.join, bob.matches.join(code, 'aw2:max'));
check(joined.status === 'active' && joined.seats.map((s) => s.name).join() === 'E2E ann,E2E bob', 'joined: the battle starts, players named');
check((await refusal(bob.matches.join(code, null))) === 'invalid:started', 'a started battle takes nobody else');
check((await refusal(bob.matches.peek(code))) === 'invalid:started', 'and shows nothing of itself');
const id = made.match.id;

// What each player may read through PostgREST: their battle, their own view, nothing else.
const mine = (await ann.online.request<{ seat: number }[]>('GET', `/rest/v1/match_views?match_id=eq.${id}&select=seat`)).map((v) => v.seat);
check(mine.join() === '0', 'a player reads their own view only');
check((await refusal(ann.online.request('GET', `/rest/v1/match_private?match_id=eq.${id}`))).startsWith('notOwner'), 'nobody reads the game itself');
check((await refusal(ann.online.request('GET', `/rest/v1/matches?id=eq.${id}&select=invite_hash`))).startsWith('notOwner'), 'nobody reads the invitation\'s hash');
check((await refusal(ann.online.request('PATCH', `/rest/v1/matches?id=eq.${id}`, { seq: 99 }))).startsWith('notOwner'), 'nobody writes a battle through PostgREST');
check((await refusal(ann.online.request('PATCH', `/rest/v1/match_views?match_id=eq.${id}`, { seq: 99 }))).startsWith('notOwner'), 'nobody writes a view through PostgREST');
const visitor = await fetch(`${url}/rest/v1/match_views?select=seat`, { headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` } });
check(!visitor.ok, `a visitor reads no view (${visitor.status})`);

// The battle: each order chosen by the computer from the seat's own view, kept up to date by its steps.
const seats = [ann, bob];
const known = new Map<number, MatchView>();
let current = joined.current ?? 0;
let refused = 0;
let last: { seat: number; seq: number; action: Action; reply: string } | null = null;
for (let n = 0; n < orders; n++) {
  const p = seats[current]!;
  const before = known.get(current);
  const { view, steps } = await timed(times.view, p.matches.view(id, before?.seq));
  if (before && steps.length) {
    const rebuilt = steps.reduce<MatchView | null>((v, s) => v && applyViewDiff(v, s.diff), before);
    // By content: jsonb reorders an object's keys (§ 8d), so the bytes differ.
    if (canonicalJson(rebuilt) !== canonicalJson(view)) check(false, `seat ${current}: the steps lead to the head view at ${view.seq}`);
  }
  if (view.ended) break;
  let action = nextAiAction(view.state, rules, 'normal');
  let step;
  try {
    step = await timed(times.act, p.matches.act(id, view.seq, action));
  } catch (e) {
    // The view hides what the full game holds: an order that runs into it may be refused; the turn then ends.
    if (!(e instanceof OnlineError && e.reason === 'action')) throw e;
    refused++;
    action = { type: 'endTurn' };
    step = await timed(times.act, p.matches.act(id, view.seq, action));
  }
  last = { seat: current, seq: view.seq, action, reply: canonicalJson(step) };
  const head = applyViewDiff(view, step.diff);
  if (!head) throw new Error('a step does not follow its view');
  known.set(current, head);
  if (head.ended) break;
  current = head.state.current;
}
check(refused <= orders / 10, `orders played (${refused} refused by a fact hidden from the view)`);

// Guards: a retry gets the same answer, a stale or out-of-turn order is refused.
if (last) {
  const again = await seats[last.seat]!.matches.act(id, last.seq, last.action);
  check(canonicalJson(again) === last.reply, 'a retried order gets the same answer, played once');
}
const head = (await seats[current]!.matches.view(id)).view;
if (!head.ended) {
  check((await refusal(seats[current]!.matches.act(id, head.seq - 1, { type: 'endTurn' }))) === 'invalid:stale', 'a stale order is refused');
  check((await refusal(seats[1 - current]!.matches.act(id, head.seq, { type: 'endTurn' }))) === 'invalid:notYourTurn', 'an order out of turn is refused');
}
const [listed] = await timed(times.list, bob.matches.list());
check(listed?.id === id && listed.day >= 1, `listed on day ${listed?.day} at seq ${listed?.seq}`);

// Ann deletes her account: her running battle is resigned first, her seat stays with no player.
await ann.online.deleteAccount();
const [after] = await bob.matches.list();
check(after?.status === 'ended' && after.ended?.winnerTeam === 1 && after.seats[0]!.name === null, 'a deleted player\'s battle is resigned, the seat kept unnamed');
await bob.online.deleteAccount();

const stats = (xs: number[]) => (xs.length ? `n=${xs.length} first=${xs[0]} p50=${percentile(xs.slice(1), 50)} p95=${percentile(xs.slice(1), 95)} max=${Math.max(...xs)} ms` : 'none');
for (const [k, xs] of Object.entries(times)) console.log(`${k.padEnd(6)} ${stats(xs)}`);
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
