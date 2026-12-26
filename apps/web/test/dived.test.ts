import { describe, expect, it } from 'vitest';
import { tileIndex, unitById, type MapDef } from '@awm/engine';
import { Controller } from '../src/game/controller.js';
import { Session } from '../src/game/session.js';

/** Open sea in clear weather: a Cruiser with a B-Copter at the west end of a row, a dived enemy Sub three tiles east of it. */
function strait() {
  const map: MapDef = {
    formatVersion: 1,
    name: 'strait',
    width: 6,
    height: 2,
    tiles: Array.from({ length: 12 }, () => ({ terrain: 'sea' as const })),
    units: [
      { type: 'cruiser', owner: 0, x: 0, y: 0, cargo: [{ type: 'bCopter' }] },
      { type: 'sub', owner: 1, x: 3, y: 0 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base: 'aw2' },
  };
  const session = new Session({ mapId: 'strait', map, base: 'aw2', cos: [null, null], seed: 1 });
  const sub = session.state.units.find((u) => u.type === 'sub')!;
  sub.dived = true;
  const ctrl = new Controller(session);
  ctrl.tap(0, 0); // the "day 1" screen
  const cruiser = session.state.units.find((u) => u.type === 'cruiser')!;
  return { session, ctrl, cruiser, copter: cruiser.cargo[0]! };
}

/** The Cruiser is selected and sent to (x, 0): its order menu opens. */
function sail(ctrl: Controller, x: number) {
  ctrl.tap(0, 0);
  ctrl.tap(x, 0);
}

describe('a dived Sub in clear weather, on screen', () => {
  it('does not cut the move range, and traps the unit that walks into it', () => {
    const { session, ctrl, cruiser } = strait();
    ctrl.tap(0, 0);
    expect(ctrl.mode).toMatchObject({ kind: 'selected' });
    const reach = ctrl.mode.kind === 'selected' ? ctrl.mode.reach : new Map();
    expect([3, 4].map((x) => reach.has(tileIndex(session.state, x, 0)))).toEqual([true, true]);
    ctrl.tap(4, 0);
    ctrl.choose('wait');
    expect(cruiser).toMatchObject({ x: 2, y: 0, done: true });
    expect(session.undoBlock()).toBe('revealed');
  });

  it('keeps aboard a unit dropped onto it, without an error', () => {
    const { session, ctrl, cruiser, copter } = strait();
    sail(ctrl, 2);
    ctrl.choose(`unload:${copter}`);
    ctrl.tap(3, 0);
    ctrl.choose('wait');
    expect(unitById(session.state, copter)!.carriedBy).toBe(cruiser.id);
    expect(cruiser).toMatchObject({ x: 2, done: true });
    expect(session.log).toHaveLength(1);
  });

  it('cannot be taken back once a move showed it', () => {
    const { session, ctrl, cruiser } = strait();
    sail(ctrl, 2); // next to the Sub, which is seen from there
    ctrl.choose('wait');
    expect(cruiser.x).toBe(2);
    expect(session.undoBlock()).toBe('revealed');
  });
});
