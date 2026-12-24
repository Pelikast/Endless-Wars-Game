import { canonicalJson } from '../../canonical.js';
import type { Checked } from '../../validate.js';
import { seatsOf } from '../lobby.js';
import { MISSED_TURNS_LIMIT } from '../turn.js';
import type { MatchNotice, MatchRequest, Seat } from '../types.js';
import { forcePass, inPlay, walkChunk } from './walk.js';
import type { DeviceEntry, DeviceProgress, DeviceRecord, DeviceUpdate, ForcedAction } from './types.js';

/**
 * Playing a battle between devices (docs/MATCHES.md § 13.3): a chunk sent by the human whose turn
 * it is (`submitDevicesTurn`), a resignation (`resignDevices`) and the clock (`timeoutDevices`).
 * No engine run: the server follows the turn order only. Each change adds one to `seq` and yields
 * one log entry; who to tell is decided here too.
 */

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

/** Who to tell after a change: every human seat when it ended, else the human who must send the next chunk, unless `held` by the caller. */
function noticesFor(r: DeviceRecord, before: DeviceProgress, after: DeviceProgress, held: readonly Seat[]): MatchNotice[] {
  if (after.ended) return r.setup.plan.flatMap((s, seat) => (s.by === 'human' ? [{ seat, kind: 'ended' as const }] : []));
  const handed = after.current !== before.current || after.day !== before.day;
  return handed && after.current !== null && !held.includes(after.current) ? [{ seat: after.current, kind: 'turn' }] : [];
}

/** The record after `entry` is written with `progress`: `seq` + 1, the entry kept for a retry. */
function commit(r: DeviceRecord, entry: DeviceEntry, progress: DeviceProgress, seats: DeviceRecord['seats'], notify: MatchNotice[], answers: boolean): Checked<DeviceUpdate> {
  return { ok: true, value: { record: { ...r, seats, seq: entry.seq, progress, last: entry }, entry, notify, reply: answers ? { seq: entry.seq, progress } : null } };
}

/** Whether `req` is the chunk the log's last entry already holds, sent again by the same player after a lost answer (compared by content: the stored entry comes back from jsonb with its keys reordered). */
function isRetry(r: DeviceRecord, held: readonly Seat[], req: Extract<MatchRequest, { op: 'turn' }>): boolean {
  const last = r.last;
  return !!last && last.kind === 'turn' && held.includes(last.seat) && last.seq === req.seq + 1 && canonicalJson({ turns: last.turns, ended: last.ended }) === canonicalJson({ turns: req.turns, ended: req.ended });
}

/**
 * A chunk from the player whose turn it is, checked in this order, each with its reason:
 * `notParticipant`, a retry of the last chunk (same sender and content: the same answer again,
 * nothing written twice; checked first because the chunk may have ended the turn or the battle),
 * `notStarted`, `ended`, `notYourTurn` (the sender does not hold `current`), `stale` (`seq` is not
 * the battle's), then `walkChunk`'s reasons. A chunk from the sender resets their missed turns.
 */
export function submitDevicesTurn(r: DeviceRecord, user: string, req: Extract<MatchRequest, { op: 'turn' }>): Checked<DeviceUpdate> {
  const held = seatsOf(r, user);
  if (!held.length) return fail('notParticipant');
  const p = r.progress;
  if (isRetry(r, held, req) && p) return { ok: true, value: { record: r, entry: null, notify: [], reply: { seq: r.seq, progress: p } } };
  if (!p) return fail('notStarted');
  if (p.ended) return fail('ended');
  const sender = p.current;
  if (sender === null || !held.includes(sender)) return fail('notYourTurn');
  if (req.seq !== r.seq) return fail('stale');
  const walked = walkChunk(r.setup.plan, p, sender, req.turns, req.ended);
  if (!walked.ok) return walked;
  const entry: DeviceEntry = { seq: r.seq + 1, seat: sender, kind: 'turn', turns: req.turns, ended: req.ended };
  const seats = r.seats.map((s, i) => (s && i === sender && s.missed ? { ...s, missed: 0 } : s));
  return commit(r, entry, walked.value, seats, noticesFor(r, p, walked.value, held), true);
}

/**
 * A resignation, in turn or out of turn: a `resign` is queued for the army, which the next chunk
 * plays as its lone action. Reasons: `notParticipant`, `notStarted`, `ended`, `defeated` (every
 * seat they hold is out or already resigned). The battle ends at once when `forcePass` says so.
 */
export function resignDevices(r: DeviceRecord, user: string): Checked<DeviceUpdate> {
  const held = seatsOf(r, user);
  const p = r.progress;
  if (!held.length) return fail('notParticipant');
  if (!p) return fail('notStarted');
  if (p.ended) return fail('ended');
  const seat = held.find((s) => s === p.current) ?? held.find((s) => inPlay(p, s));
  if (seat === undefined) return fail('defeated');
  const progress = forcePass(r.setup.plan, p, seat, 'resign');
  const seats = r.seats.map((s, i) => (s && i === seat ? { ...s, resigned: true } : s));
  return commit(r, { seq: r.seq + 1, seat, kind: 'resign' }, progress, seats, noticesFor(r, p, progress, held), true);
}

/**
 * The turn clock ran out (the server's tick calls this once the deadline passed): the army's turn
 * is forced to end, and after `MISSED_TURNS_LIMIT` such turns in a row it resigns; the next human
 * in turn order sends the next chunk. Reasons: `notStarted`, `ended`, `noLimit`.
 */
export function timeoutDevices(r: DeviceRecord): Checked<DeviceUpdate> {
  const p = r.progress;
  if (!p) return fail('notStarted');
  if (p.ended || p.current === null) return fail('ended');
  if (r.setup.settings.turnHours === null) return fail('noLimit');
  const seat = p.current;
  const missed = (r.seats[seat]?.missed ?? 0) + 1;
  const action: ForcedAction = missed >= MISSED_TURNS_LIMIT ? 'resign' : 'endTurn';
  const progress = forcePass(r.setup.plan, p, seat, action);
  const seats = r.seats.map((s, i) => (s && i === seat ? { ...s, missed, resigned: s.resigned || action === 'resign' } : s));
  return commit(r, { seq: r.seq + 1, seat, kind: 'timeout', action }, progress, seats, noticesFor(r, p, progress, []), false);
}
