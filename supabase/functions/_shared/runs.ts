// What the two functions that finish a ranked game (submit-run, submit-mission-run) read, write and answer alike.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { CHECK_VIOLATION, fail } from './http.ts';
import { checkClaim, isCoList, MAX_ACTIONS, refusal, RULES_REVISION } from './awm.js';

/**
 * CPU the replay of one call may take, out of the roughly 2 s an edge function gets; past it the replay
 * stops with a checkpoint. The deadline is taken just before the replay: waiting for the database costs no
 * CPU, and counting it used to cut short games into resumed replays for nothing.
 */
export const BUDGET_MS = 1200;

type RunTable = 'runs' | 'mission_runs';

/** The answer refusing a request's rules revision (`rules`), or null; asked before anything is written. */
export function rulesRefusal(rules: unknown): Response | null {
  if (rules === undefined || rules === null) return null;
  if (!Number.isInteger(rules) || (rules as number) < 0 || (rules as number) > 32767) return fail('invalid', 'rules');
  // A client newer than this server (during a deployment): the run stays as it is, the device sends it again later.
  return (rules as number) > RULES_REVISION ? fail('invalid', 'serverOlder') : null;
}

/**
 * The fields of the first call that are kept with the run, or the answer refusing them. The lists are bounded
 * here as they are stored before the replay checks them. `tagCos`: the request's partners, null for none.
 */
export function readGame(body: Record<string, unknown>, tagCos: unknown): { fields: Record<string, unknown> } | { refused: Response } {
  const actions = Array.isArray(body.actions) ? body.actions : null;
  if (!actions || actions.length > MAX_ACTIONS || !isCoList(body.cos) || (tagCos !== null && !isCoList(tagCos))) return { refused: fail('invalid', 'actions') };
  const given = body.claim ?? null;
  const claim = given === null ? null : checkClaim(given);
  if (given !== null && !claim) return { refused: fail('invalid', 'claim') };
  const timeMs = Math.max(0, Math.min(2 ** 31 - 1, Math.round(Number(body.timeMs) || 0)));
  return { fields: { status: 'pending', actions, cos: body.cos, tag_cos: tagCos, time_ms: timeMs, rules: body.rules ?? null, claim } };
}

/**
 * Attaches the game to a "started" run and moves it to "pending" in one conditional write, so a parallel call
 * cannot attach other actions, and a call the platform stops still leaves a game that can be finished.
 * The answer refusing it, or null once attached.
 */
export async function attachGame(db: SupabaseClient, table: RunTable, runId: string, fields: Record<string, unknown>): Promise<Response | null> {
  const { data, error } = await db.from(table).update(fields).eq('id', runId).eq('status', 'started').select('id');
  if (error?.code === CHECK_VIOLATION) return fail('invalid', 'actions');
  if (error) throw error;
  return data?.length ? null : fail('invalid', 'submitted');
}

/** Writes to a run while it is still pending (a parallel call may have finished it). */
export async function writePending(db: SupabaseClient, table: RunTable, runId: string, fields: Record<string, unknown>): Promise<void> {
  const { error } = await db.from(table).update(fields).eq('id', runId).eq('status', 'pending');
  if (error) throw error;
}

/** What the device says it found, as `checkClaim` kept it. */
export interface Claim {
  days: number;
  unitsLost: number;
  score?: number;
  rank?: string;
}

/**
 * What a refused replay leaves: the columns to write and the answer's reason. A game started under older
 * rules is not the player's fault (`refusal` of packages/online decides): it is kept as 'unverified', a win
 * with the figures of its claim, which `claimed` turns into the table's columns.
 */
export function refusedRun(run: { rules?: number | null; claim?: Claim | null }, reason: string, claimed: (c: Claim) => Record<string, unknown>): { fields: Record<string, unknown>; reason: string } {
  const claim = run.claim ?? null;
  const short = reason.slice(0, 64);
  if (claim && refusal(reason, run.rules, claim) === 'unverified') {
    return { fields: { status: 'unverified', reason: short, won: true, ...claimed(claim) }, reason: 'unverified' };
  }
  return { fields: { status: 'rejected', reason: short }, reason };
}
