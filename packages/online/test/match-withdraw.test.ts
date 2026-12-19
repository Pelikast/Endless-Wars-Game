import { describe, expect, it } from 'vitest';
import { LocalMatches, planWithdrawal, type LocalMatchData, type MatchSeat, type MatchService, type Profile } from '../src/index.js';
import { FINGERPRINT, SETTINGS, planOf } from './devices-games.js';
import { islandWith } from './devices-replay-games.js';

/** Cancelling a battle that has not started and leaving it (docs/MATCHES.md § 13.7), for both kinds, through `LocalMatches` and the pure plan. */

const ann: Profile = { id: 'u-ann', name: 'Ann' };
const bob: Profile = { id: 'u-bob', name: 'Bob' };
const cat: Profile = { id: 'u-cat', name: 'Cat' };
const dan: Profile = { id: 'u-dan', name: 'Dan' };
const ARMIES = ['orangeStar', 'blueMoon', 'greenEarth'];

function service() {
  let user: Profile = ann;
  let saved: LocalMatchData | null = null;
  let n = 0;
  const matches = new LocalMatches(
    { user: () => user, get: async () => null },
    { seed: () => 42, random: (k) => new Uint8Array(k).fill(++n), storage: { load: () => saved, save: (d) => (saved = structuredClone(d)) } },
  );
  // A new service over what the first one saved: a device that was closed and opened again.
  const reopened = () => new LocalMatches({ user: () => user, get: async () => null }, { storage: { load: () => saved, save: () => undefined } });
  return { matches, as: (p: Profile) => (user = p), reopened };
}

/** The two kinds of battle, each three armies with two humans to find after the creator: server-refereed, then between devices (a ROM map, a computer army first). */
const KINDS = [
  { name: 'a server-refereed battle', make: (m: MatchService) => m.create({ map: islandWith(3), settings: SETTINGS, co: null }), join: (m: MatchService, code: string) => m.join(code, null) },
  {
    name: 'a battle between devices',
    make: (m: MatchService) => m.createDevices({ source: { rom: FINGERPRINT }, plan: planOf('H0', 'H1', 'H2'), seat: 0, settings: SETTINGS, base: 'aw2', armies: ARMIES, co: null }),
    join: (m: MatchService, code: string) => m.join(code, null, undefined, FINGERPRINT),
  },
];

describe.each(KINDS)('cancelling and leaving $name', ({ make, join }) => {
  it('lets its creator cancel it: gone for everyone who joined, its code refused, nobody can join', async () => {
    const { matches, as, reopened } = service();
    const { match, code } = await make(matches);
    as(bob);
    await join(matches, code);
    expect((await matches.list()).map((m) => m.id)).toEqual([match.id]);
    as(ann);
    await matches.cancel(match.id);
    expect(await matches.list()).toEqual([]);
    as(bob);
    expect(await matches.list()).toEqual([]);
    for (const p of [bob, cat]) {
      as(p);
      await expect(matches.peek(code)).rejects.toMatchObject({ code: 'invalid', reason: 'cancelled' });
      await expect(join(matches, code)).rejects.toMatchObject({ code: 'invalid', reason: 'cancelled' });
    }
    // Nothing else reaches it: no resignation, no rematch.
    as(ann);
    await expect(matches.resign(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'cancelled' });
    await expect(matches.rematch(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'cancelled' });
    // It stays cancelled on a device opened again (the flag is kept with the battle).
    expect(await reopened().list()).toEqual([]);
    await expect(reopened().peek(code)).rejects.toMatchObject({ reason: 'cancelled' });
  });

  it('answers a second cancel as the first, and refuses what only the creator may do or what is not theirs', async () => {
    const { matches, as } = service();
    const { match, code } = await make(matches);
    as(bob);
    await join(matches, code);
    await expect(matches.cancel(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'notCreator' });
    as(cat);
    await expect(matches.cancel(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'notParticipant' });
    await expect(matches.leave(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'notParticipant' });
    await expect(matches.cancel('00000000-0000-4000-8000-0000000000ff')).rejects.toMatchObject({ code: 'notFound' });
    as(ann);
    await expect(matches.leave(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'creator' });
    await matches.cancel(match.id);
    await matches.cancel(match.id);
    as(bob);
    // A player who joined has nothing to do with a battle already cancelled, whichever they ask.
    await matches.leave(match.id);
    await expect(matches.cancel(match.id)).rejects.toMatchObject({ reason: 'notCreator' });
  });

  it('lets a player who joined leave: the seat is free for another, the battle leaves their list only', async () => {
    const { matches, as } = service();
    const { match, code } = await make(matches);
    as(bob);
    expect((await join(matches, code)).seats.filter((s) => s.you)).toHaveLength(1);
    // The list tells the creator from the player who joined (who may only leave).
    expect((await matches.list())[0]!.youCreated).toBeUndefined();
    as(ann);
    expect((await matches.list())[0]!.youCreated).toBe(true);
    as(bob);
    await matches.leave(match.id);
    expect(await matches.list()).toEqual([]);
    as(ann);
    const [mine] = await matches.list();
    expect(mine).toMatchObject({ id: match.id, status: 'open' });
    expect(mine!.seats.filter((s) => s.name !== null && !s.computer).map((s) => s.name)).toEqual(['Ann']);
    // The code still works: Bob (again) and Cat take the two free seats, and the battle starts.
    as(cat);
    expect((await join(matches, code)).status).toBe('open');
    as(dan);
    expect((await join(matches, code)).status).toBe('active');
    expect((await matches.list())[0]!.seats.map((s) => s.name)).toEqual(['Ann', 'Cat', 'Dan']);
    as(bob);
    expect(await matches.list()).toEqual([]);
    await expect(matches.leave(match.id)).rejects.toMatchObject({ reason: 'notParticipant' });
  });

  it('refuses to cancel or leave once the battle started: only Resign remains', async () => {
    const { matches, as } = service();
    const { match, code } = await make(matches);
    as(bob);
    await join(matches, code);
    as(cat);
    expect((await join(matches, code)).status).toBe('active');
    await expect(matches.leave(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'started' });
    as(ann);
    await expect(matches.cancel(match.id)).rejects.toMatchObject({ code: 'invalid', reason: 'started' });
    expect((await matches.list())[0]).toMatchObject({ id: match.id, status: 'active' });
  });
});

describe('planWithdrawal', () => {
  const seat = (user: string): MatchSeat => ({ user, co: null, tagCo: null, missed: 0, resigned: false });
  const seats = [seat('a'), seat('b'), null];
  const open = { creator: 'a', started: false, cancelled: false };

  it('frees the seats a joined player holds, and nothing when cancelling', () => {
    expect(planWithdrawal('leave', { seats }, open, 'b')).toEqual({ ok: true, value: { seats: [1], done: false } });
    expect(planWithdrawal('cancel', { seats }, open, 'a')).toEqual({ ok: true, value: { seats: [], done: false } });
  });

  it('says what refuses, in a fixed order: not in it, role, then the battle\'s state', () => {
    expect(planWithdrawal('cancel', { seats }, open, 'z')).toEqual({ ok: false, reason: 'notParticipant' });
    expect(planWithdrawal('cancel', { seats }, open, 'b')).toEqual({ ok: false, reason: 'notCreator' });
    expect(planWithdrawal('leave', { seats }, open, 'a')).toEqual({ ok: false, reason: 'creator' });
    expect(planWithdrawal('leave', { seats }, { ...open, started: true }, 'b')).toEqual({ ok: false, reason: 'started' });
    expect(planWithdrawal('cancel', { seats }, { ...open, creator: null }, 'a')).toEqual({ ok: false, reason: 'notCreator' });
  });

  it('has nothing left to do for a battle cancelled already', () => {
    expect(planWithdrawal('cancel', { seats }, { ...open, cancelled: true }, 'a')).toEqual({ ok: true, value: { seats: [], done: true } });
    expect(planWithdrawal('leave', { seats }, { ...open, cancelled: true }, 'b')).toEqual({ ok: true, value: { seats: [], done: true } });
  });
});
