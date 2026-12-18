import type { Action, MapDef } from '@awm/engine';
import { nextAiAction } from '@awm/ai';
import { LocalMatches, type MatchService, type Profile, type SeatPlan } from '@awm/online';
import { DeviceSession } from '../src/game/device-session.js';
import { DEMO_MAPS } from '../src/maps/index.js';

/** Battles between devices for the tests: `LocalMatches` as the server, several users, a small map with a computer army. */

export const ann: Profile = { id: 'u-ann', name: 'Ann' };
export const bob: Profile = { id: 'u-bob', name: 'Bob' };
/** The computer plays army 0 and the humans 1 (Ann) and 2 (Bob): the computer's turn comes first, and after each human's but Ann's. */
export const PLAN: SeatPlan = [
  { by: 'computer', team: 0, co: null, tagCo: null },
  { by: 'human', team: 1 },
  { by: 'human', team: 2 },
];

/** The island with a third army (a base, an HQ and two units) in its north. */
export function threeArmies(): MapDef {
  const map = structuredClone(DEMO_MAPS.island);
  const at = (x: number, y: number) => y * map.width + x;
  map.players = ['orangeStar', 'blueMoon', 'greenEarth'].map((army) => ({ army }));
  map.tiles[at(3, 1)] = { terrain: 'base', owner: 2 };
  map.tiles[at(4, 1)] = { terrain: 'hq', owner: 2 };
  map.units.push({ type: 'infantry', owner: 2, x: 5, y: 1 }, { type: 'tank', owner: 2, x: 4, y: 2 });
  return map;
}

export function server() {
  let user: Profile = ann;
  const clock = { now: Date.parse('2026-12-18T12:00:00Z') };
  const matches = new LocalMatches({ user: () => user, get: async () => null }, { seed: () => 9, now: () => clock.now });
  /** The service as one player's device sees it: every call is theirs. */
  const as = (p: Profile): MatchService =>
    new Proxy(matches, {
      get(target, key) {
        const f: unknown = Reflect.get(target, key);
        return typeof f === 'function'
          ? (...args: unknown[]) => {
              user = p;
              return Reflect.apply(f, target, args);
            }
          : f;
      },
    });
  return { as, clock };
}

/** A battle between devices of Ann (army 1) and Bob (army 2) against the computer, started, on `map`. */
export async function startBattle(fog: boolean, map: MapDef = threeArmies()) {
  const { as, clock } = server();
  const created = await as(ann).createDevices({ source: { map }, plan: PLAN, seat: 1, settings: { fog, funds: 1000, turnHours: 24 }, base: 'aw2', co: null });
  await as(bob).join(created.code, null);
  return { as, clock, map, id: created.match.id };
}

/** A user's device on the battle, opened on its log (`service` is what it asks, which a test may wrap). */
export async function openDevice(service: MatchService, id: string, map: MapDef, seat: number, kept?: ConstructorParameters<typeof DeviceSession>[5]) {
  const log = await service.devicesLog(id, kept?.seq);
  return new DeviceSession(id, log, map, seat, service, kept);
}

/** Presents everything that waits, one step at a time; the steps are what the screen would be shown. */
export async function present(session: DeviceSession) {
  const steps = [];
  for (let step = await session.next(); step; step = await session.next()) steps.push(step);
  return steps;
}

/** `moves` actions of the computer's choice on the seat's turn (always legal), the turn left open. */
export function playMoves(session: DeviceSession, moves: number): Action[] {
  const played: Action[] = [];
  for (let n = 0; n < moves; n++) {
    const a = nextAiAction(structuredClone(session.state), session.rules, 'normal');
    if (a.type === 'endTurn') break;
    session.apply(a);
    played.push(a);
  }
  return played;
}

/** The seat's whole turn: `moves` actions, then End. */
export function playTurn(session: DeviceSession, moves: number): Action[] {
  const played = playMoves(session, moves);
  session.apply({ type: 'endTurn' });
  return [...played, { type: 'endTurn' }];
}
