import type { Action } from '@awm/engine';
import type { DeviceRecord, DeviceTurn, DeviceUpdate, MapFingerprint, MatchSettings, SeatPlan } from '../src/index.js';
import { createDevicesMatch, joinDevicesMatch } from '../src/server.js';

/** Battles between devices for the tests: ROM-sourced records started from a plan, and the chunks that play them. */

export const DEVICE_MATCH = '00000000-0000-4000-8000-0000000000d1';
export const SETTINGS: MatchSettings = { fog: false, funds: 1000, turnHours: 24 };
export const FINGERPRINT: MapFingerprint = { game: 'aw2', mission: 'aw2:147:hard', reader: 3, hash: 'a'.repeat(64) };
export const END: Action = { type: 'endTurn' };
const ARMY_IDS = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet'];

/** `'H0'`, `'C1'`...: a human or computer seat and its team. */
export function planOf(...seats: string[]): SeatPlan {
  return seats.map((s) => ({ by: s.startsWith('H') ? 'human' : 'computer', team: Number(s.slice(1)) }));
}

/** A turn of `seat`: its actions (default: one `endTurn`) and the armies it defeated. */
export const turn = (seat: number, out: number[] = [], actions: Action[] = [END]): DeviceTurn => ({ seat, actions, out });

export function ok<T>(c: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!c.ok) throw new Error(c.reason);
  return c.value;
}
export const reason = (c: { ok: boolean; reason?: string }) => (c.ok ? 'ok' : c.reason);

/** The users of a battle, one per human seat in seat order: `u0`, `u1`... named after their seat. */
export const userAt = (seat: number) => `u${seat}`;

/** A battle on a ROM map, every human seat taken by `userAt(seat)`, started. */
export function startedDevices(plan: SeatPlan, settings: MatchSettings = SETTINGS): DeviceRecord {
  const humans = plan.flatMap((s, i) => (s.by === 'human' ? [i] : []));
  const first = humans[0]!;
  const source = { rom: FINGERPRINT };
  const draw = { id: DEVICE_MATCH, seed: 5, inviteHash: 'h' };
  let r = ok(createDevicesMatch(draw, userAt(first), source, plan, first, settings, 'aw2', ARMY_IDS.slice(0, plan.length), null, null));
  let update: DeviceUpdate | null = null;
  for (const seat of humans.slice(1)) {
    update = ok(joinDevicesMatch(r, userAt(seat), null, null, FINGERPRINT));
    r = update.record;
  }
  return r;
}
