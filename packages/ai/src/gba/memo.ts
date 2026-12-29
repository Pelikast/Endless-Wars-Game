import { playerAt, type Action, type GbaAiMemo } from '@awm/engine';
import type { Claims, Turn } from './context.js';
import { turnStartOf } from './modes.js';

/**
 * The AW1 computer's memory between two decisions (engine gbaai.ts
 * `GbaAiMemo`). The cartridge's computer is a state machine that keeps its
 * queue and counters; this one is asked for one action at a time, so each
 * action carries what the decision added and the next one starts from the
 * sum. A first decision of a turn (or a game saved mid-turn before this) has
 * none, and the turn is replayed from the table's start (turn.ts `reclaim`).
 */

/** Where the walk of the phase table stands: a position, and the units of that phase's queue left (absent: not started). */
export interface Cursor {
  at: number;
  queue?: number[];
}

export interface Memory {
  /** Absent on the first decision of a turn. */
  resume: Cursor | null;
  /** The action with what this decision added to the turn's memory, to resume at `cursor`. */
  remember: (action: Action, cursor: Cursor) => Action;
}

const COUNTERS = ['foot', 'indirect', 'direct'] as const;

/** The tiles claimed since `before`, once per claim, in tile order. */
function newClaims(now: Int16Array, before: Int16Array): number[] {
  const out: number[] = [];
  now.forEach((n, idx) => {
    for (let k = before[idx]!; k < n; k++) out.push(idx);
  });
  return out;
}

/** The escort counts since `before` (all of them once phase 7 cleared the earlier ones), in unit order. */
function newEscorts(claims: Claims, before: Map<number, number>): number[] {
  const out: number[] = [];
  for (const [id, n] of [...claims.escort].sort((x, y) => x[0] - y[0])) {
    for (let k = claims.escortsCleared ? 0 : before.get(id) ?? 0; k < n; k++) out.push(id);
  }
  return out;
}

/** The requests that differ from the ones the units carry. */
function changedRides(t: Turn): [number, number][] {
  const out: [number, number][] = [];
  for (const u of t.s.units) {
    const ride = t.requests.get(u.id) ?? 0;
    if (u.owner === t.me && ride !== (u.aiRide ?? 0)) out.push([u.id, ride]);
  }
  return out;
}

/** The counts of places that differ from the ones the units carry. */
function changedPlaces(t: Turn): [number, number][] {
  const out: [number, number][] = [];
  for (const u of t.s.units) {
    const places = t.reserved.get(u.id);
    if (places !== undefined && places !== (u.aiReserved ?? u.cargo.length)) out.push([u.id, places]);
  }
  return out;
}

/** Loads the turn's memory into `t`: claims, escorts, the units' requests, the purchases left and what the turn's start worked out. */
export function recall(t: Turn): Memory {
  const stored = playerAt(t.s, t.me).gbaAiMemory;
  for (const key of COUNTERS) for (const idx of stored?.[key] ?? []) t.claims[key][idx]!++;
  for (const id of stored?.escort ?? []) t.claims.escort.set(id, (t.claims.escort.get(id) ?? 0) + 1);
  for (const u of t.s.units) if (u.owner === t.me && u.aiRide) t.requests.set(u.id, u.aiRide);
  t.buysLeft = stored?.buysLeft ?? null;
  const turnStart = stored?.turnStart ?? turnStartOf(t);
  t.turnStart = turnStart;
  const before = { foot: t.claims.foot.slice(), indirect: t.claims.indirect.slice(), direct: t.claims.direct.slice(), escort: new Map(t.claims.escort) };
  return {
    resume: stored ? { at: stored.at, ...(stored.queue ? { queue: stored.queue } : {}) } : null,
    remember(action, cursor) {
      const memo: GbaAiMemo = { at: cursor.at };
      if (cursor.queue) memo.queue = cursor.queue;
      for (const key of COUNTERS) {
        const claims = newClaims(t.claims[key], before[key]);
        if (claims.length) memo[key] = claims;
      }
      const escort = newEscorts(t.claims, before.escort);
      if (escort.length) memo.escort = escort;
      if (t.claims.escortsCleared) memo.clearEscorts = true;
      const rides = changedRides(t);
      if (rides.length) memo.rides = rides;
      const reserved = changedPlaces(t);
      if (reserved.length) memo.reserved = reserved;
      if (t.served.size) memo.served = [...t.served].sort((x, y) => x - y);
      if (t.buysLeft !== null) memo.buysLeft = t.buysLeft;
      if (!stored?.turnStart) memo.turnStart = turnStart;
      return { ...action, memo };
    },
  };
}
