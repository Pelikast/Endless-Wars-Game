import { describe, expect, it } from 'vitest';
import { Container } from 'pixi.js';
import { facesRight, headingOf, restingHeading } from '../src/render/heading.js';
import { pathPoint, UnitWalks, walkMs } from '../src/render/unit-walks.js';
import { effectKinds } from '../src/audio/effects.js';
import { impactDelay } from '../src/render/battle/timing.js';
import type { GameEvent } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { drops } from '../src/game/unloads.js';

describe('unit facing and walking', () => {
  it('turns round the units of the first and third players, as the games do', () => {
    expect([0, 1, 2, 3, 4].map(facesRight)).toEqual([true, false, true, false, false]);
    expect(restingHeading(0)).toBe('right');
    expect(restingHeading(1)).toBe('left');
  });

  it('takes the heading of each step', () => {
    expect(headingOf(-1, 0)).toBe('left');
    expect(headingOf(1, 0)).toBe('right');
    expect(headingOf(0, 1)).toBe('down');
    expect(headingOf(0, -1)).toBe('up');
  });

  it('follows the path tile by tile, with the heading of the step it is on', () => {
    const path: [number, number][] = [[2, 2], [3, 2], [3, 1]];
    expect(pathPoint(path, 0)).toEqual({ x: 2, y: 2, heading: 'right', done: false });
    expect(pathPoint(path, 35)).toEqual({ x: 2.5, y: 2, heading: 'right', done: false });
    expect(pathPoint(path, 105)).toEqual({ x: 3, y: 1.5, heading: 'up', done: false });
    expect(pathPoint(path, 1000)).toEqual({ x: 3, y: 1, heading: 'up', done: true });
  });
});

describe('battle screen: shot to hit', () => {
  it("waits as long as Dual Strike's HP drain profiles", () => {
    expect(impactDelay('tank', 1, false)).toBe(50);
    expect(impactDelay('infantry', 2, false)).toBe(50);
    expect(impactDelay('artillery', 3, false)).toBe(160);
    expect(impactDelay('mech', 1, true)).toBe(120);
    expect(impactDelay('sub', 1, true)).toBe(120);
  });
});

describe('units dropped by a transport', () => {
  it('step out from the transport once it has moved', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const s = session.state;
    const [apc, inf] = s.units;
    const before = new Map(s.units.map((u) => [u.id, { ...u }]));
    before.set(inf!.id, { ...inf!, carriedBy: apc!.id });
    const moved: GameEvent = { type: 'moved', unit: apc!.id, path: [[apc!.x, apc!.y + 1], [apc!.x, apc!.y]], trapped: false };
    expect(drops([moved], s, before)).toEqual([{ unit: inf!.id, path: [[apc!.x, apc!.y], [inf!.x, inf!.y]], wait: 2 }]);
    // Still aboard, or never aboard: nothing.
    expect(drops([moved], s, new Map(s.units.map((u) => [u.id, { ...u }])))).toEqual([]);
  });
});

describe('move sounds', () => {
  it('last as long as the walk on the board: the engine and tread sounds loop until the game stops them', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const path: [number, number][] = [[1, 0], [2, 0], [3, 0], [3, 1]];
    const moved: GameEvent = { type: 'moved', unit: 7, path, trapped: false };
    const battle: GameEvent = { type: 'battle', attacker: 7, defender: 8, attackerHp: 100, defenderHp: 40, countered: false };
    const kinds = effectKinds([moved, battle], session.rules, new Map([[7, 'tank']]));
    expect(kinds.get('move:treads')).toBe(280);
    // The walk is over exactly then.
    expect(pathPoint([[0, 0], ...path], walkMs(path.length)).done).toBe(true);
    expect(pathPoint([[0, 0], ...path], walkMs(path.length) - 1).done).toBe(false);
    // Other effects play to their end.
    expect(kinds.get('attack')).toBe(Infinity);
  });
});

describe('passers (units with no place on the board once moved)', () => {
  const unit = { ...new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 }).state.units[0]! };

  it('walk with their own drawing, which goes when the walk ends', () => {
    const drawn: (number | null)[] = [];
    const walks = new UnitWalks((_id, _heading, _size, passer) => {
      drawn.push(passer?.id ?? null);
      return null;
    });
    const view = new Container();
    walks.start(unit.id, [[2, 2], [3, 2], [4, 2]], 0, { unit, view });
    walks.step(walkMs(1), 16, new Map(), null);
    // No walking drawing in this theme: its own view slides along the path.
    expect(drawn).toEqual([unit.id]);
    expect(view.destroyed).toBe(false);
    expect(view.position.x).toBe(48);
    walks.step(walkMs(2), 16, new Map(), null);
    expect(view.destroyed).toBe(true);
    expect(walks.busy).toBe(false);
  });

  it('go at once when their walk is stopped (the order was refused) or cleared', () => {
    const walks = new UnitWalks(() => null);
    const a = new Container();
    const b = new Container();
    walks.start(unit.id, [[0, 0], [3, 0]], 0, { unit, view: a });
    walks.stop(unit.id);
    expect(a.destroyed).toBe(true);
    walks.start(unit.id, [[0, 0], [3, 0]], 0, { unit, view: b });
    walks.clear();
    expect(b.destroyed).toBe(true);
    expect(walks.busy).toBe(false);
  });
});

describe('walks under way', () => {
  it('tell how long they have left (a cargo steps out when its transport arrives)', () => {
    const walks = new UnitWalks(() => null);
    walks.start(4, [[0, 0], [1, 0], [2, 0], [3, 0]]);
    expect(walks.left(4)).toBe(3);
    walks.step(walkMs(1), 16, new Map(), null);
    expect(walks.left(4)).toBe(2);
    expect(walks.left(5)).toBe(0);
  });
});
