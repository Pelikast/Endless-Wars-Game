import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import { actionMoments } from '../src/game/dialogues.js';
import { orderStep } from '../src/game/orders.js';
import { Session, type GameSetup } from '../src/game/session.js';
import { mapShots } from '../src/game/shots.js';
import { chargePercent, laserFiresNow, timeLimitOf, TurnClock } from '../src/game/time-limit.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { objectiveLines } from '../src/ui/objectives.js';

/** The island with a silo at (3, 4), next to Orange Star's infantry, and Blue Moon's battle satellite (2 HP, one minute of charge). */
function satelliteMap(): MapDef {
  const base = DEMO_MAPS.island!;
  const tiles = base.tiles.map((t, i) => (i === 4 * base.width + 3 ? { terrain: 'silo' as const } : t));
  return { ...base, tiles, satellite: { owner: 1, hp: 2, charge: 60 }, objectives: [{ type: 'timeLimit', player: 1, timed: 0, seconds: 600 }] };
}
const setup = (map: MapDef): GameSetup => ({ mapId: 'island', map, base: 'awds', cos: [null, null], seed: 7, ai: [false, true] });
const infantry = (session: Session) => session.state.units.find((u) => u.owner === 0 && u.type === 'infantry')!;

describe('the battle satellite in the client', () => {
  it('launches a silo at once on its map (no tile to pick), and picks a tile elsewhere', () => {
    const session = new Session(setup(satelliteMap()));
    const u = infantry(session);
    const p = { unit: u.id, x: 3, y: 4, path: [[3, 4]] as [number, number][], drops: [] };
    expect(orderStep(session, 'launch', p)).toEqual({ type: 'launch', x: 3, y: 4 });
    const plain = new Session(setup(DEMO_MAPS.island!));
    expect(orderStep(plain, 'launch', p)).toMatchObject({ kind: 'target', purpose: 'launch' });
  });

  it('shows the missile flying up, and the hit cannot be taken back (the charge it dispersed is the client\'s)', () => {
    const session = new Session(setup(satelliteMap()));
    const u = infantry(session);
    const before = new Map(session.state.units.map((x) => [x.id, { ...x }]));
    const { events, action } = session.apply({ type: 'move', unit: u.id, path: [[3, 4]], then: { type: 'launch', x: 3, y: 4 } });
    expect(events).toContainEqual({ type: 'satellite', what: 'hit', player: 0 });
    const all = { team: session.state.players[0]!.team, vis: session.state.tiles.map(() => true) };
    expect(mapShots(action, events, session.state, before, all)).toEqual([{ kind: 'silo', from: [3, 4], to: null, hits: [] }]);
    expect(session.undoBlock()).toBe('satellite');
  });

  it('shows the laser falling on its site, and brings the satellite\'s fall and capture as scene moments', () => {
    const session = new Session(setup(satelliteMap()));
    const s = session.state;
    const before = new Map(s.units.map((x) => [x.id, { ...x }]));
    const target = s.units.find((x) => x.owner === 0)!;
    const all = { team: s.players[0]!.team, vis: s.tiles.map(() => true) };
    const laser = { type: 'laser' as const, at: { x: target.x, y: target.y }, hits: [{ unit: target.id, hp: 20 }] };
    expect(mapShots(undefined, [laser], s, before, all)).toEqual([{ kind: 'silo', from: null, to: [target.x, target.y], hits: [{ tile: [target.x, target.y], hp: 20 }] }]);
    expect(mapShots(undefined, [{ type: 'laser', at: null, hits: [] }], s, before, all)).toEqual([]);
    const seized = actionMoments(session, [{ type: 'satellite', what: 'seized', player: 1 }, { type: 'gameOver', winnerTeam: 1 }]);
    expect(seized.slice(0, 2)).toEqual([{ type: 'satellite', is: 'seized', day: 1, player: 0 }, { type: 'end', winnerTeam: 1 }]);
    expect(actionMoments(session, [{ type: 'satellite', what: 'down', player: 0 }])[0]).toEqual({ type: 'satellite', is: 'down', day: 1, player: 0 });
    expect(actionMoments(session, [{ type: 'satellite', what: 'hit', player: 0 }]).some((m) => m.type === 'satellite')).toBe(false);
  });

  it('counts the charge in whole percent, fires on the other teams\' turns only, and its fall clears the limit', () => {
    expect(chargePercent(new TurnClock(600, 539_999))).toBe(89);
    expect(chargePercent(new TurnClock(600, 540_000))).toBe(90);
    const session = new Session(setup(satelliteMap()));
    expect(laserFiresNow(session.state)).toBe(true);
    session.apply({ type: 'endTurn' });
    expect(laserFiresNow(session.state)).toBe(false);
    const s = new Session(setup({ ...satelliteMap(), satellite: { owner: 1, hp: 1, charge: 60 } }));
    expect(timeLimitOf(s.state)).not.toBeNull();
    s.apply({ type: 'move', unit: infantry(s).id, path: [[3, 4]], then: { type: 'launch', x: 3, y: 4 } });
    expect(timeLimitOf(s.state)).toBeNull();
    expect(laserFiresNow(s.state)).toBe(false);
  });

  it('reads the satellite in the objectives, from both sides', () => {
    const map = satelliteMap();
    expect(objectiveLines(map, 1)).toContain(
      'Blue Moon’s battle satellite (2 HP) fires its laser after 1 minutes of play (8 HP within two tiles). Each missile launched from a silo takes 1 HP and disperses its charge; once it falls, the time limit no longer counts. If Blue Moon launches a silo, it wins.',
    );
    expect(objectiveLines(map, 2)).toContain('Your battle satellite (2 HP) fires its laser after 1 minutes of play. Launching a silo wins the game.');
  });
});
