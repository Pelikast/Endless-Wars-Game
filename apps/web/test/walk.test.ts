import { describe, expect, it } from 'vitest';
import { Container } from 'pixi.js';
import { facesRight, headingOf, lastHeading, restingHeading, sideAlong } from '../src/render/heading.js';
import { BoardView } from '../src/render/board.js';
import { Camera } from '../src/render/camera.js';
import type { BoardTheme } from '../src/render/theme.js';
import { Controller } from '../src/game/controller.js';
import { marchOf, pathPoint, UnitWalks, walkMs } from '../src/render/unit-walks.js';
import { effectKinds } from '../src/audio/effects.js';
import { impactDelay } from '../src/render/battle/timing.js';
import type { GameEvent } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { drops } from '../src/game/unloads.js';

describe('unit facing and walking', () => {
  it('keeps the games\' slot rule as the fallback: first and third players turned round', () => {
    expect([0, 1, 2, 3, 4].map(facesRight)).toEqual([true, false, true, false, false]);
    expect(restingHeading(true)).toBe('right');
    expect(restingHeading(false)).toBe('left');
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

describe('a walk that follows walking on the spot (the order of a moved AW unit)', () => {
  it('keeps the resting view hidden from its first frame', () => {
    const walks = new UnitWalks(() => new Container());
    const view = new Container();
    const views = new Map([[4, view]]);
    walks.step(16, 16, views, { id: 4, heading: 'up', at: [2, 0] });
    expect(view.visible).toBe(false);
    walks.start(4, [[0, 0], [1, 0], [2, 0]]);
    walks.step(16, 16, views, null);
    expect(view.visible).toBe(false);
    expect(walks.views.size).toBe(1);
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

describe('the side a unit without walking drawings looks to', () => {
  it('is that of the last horizontal step, a vertical one keeping it', () => {
    const path: [number, number][] = [[4, 4], [4, 3], [3, 3], [3, 4], [4, 4]];
    // Up first: nothing horizontal yet, the resting side.
    expect(sideAlong(path, 1, true)).toBe(true);
    expect(sideAlong(path, 1, false)).toBe(false);
    expect([2, 3, 4].map((n) => sideAlong(path, n, true))).toEqual([false, false, true]);
    expect(sideAlong(path, 0, true)).toBe(true);
  });

  /** A board of the island on a theme that records which side each view looks to, and has no walking drawings. */
  function board(walks?: BoardTheme['walks']) {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'aw1', cos: [null, null], seed: 1 });
    const ctrl = new Controller(session);
    ctrl.tap(0, 0); // dismisses the "day 1" screen
    const sides = new WeakMap<Container, boolean>();
    const theme: BoardTheme = {
      armyColor: () => 0,
      terrain: () => new Container(),
      unit: (_unit, look) => {
        const view = new Container();
        sides.set(view, look.faceRight);
        return view;
      },
      ...(walks ? { walks } : {}),
    };
    const { width, height } = session.state;
    const view = new BoardView(theme, new Camera(1, width, height), ctrl);
    view.frame(0);
    const id = session.state.units.find((u) => u.x === 4 && u.y === 3)!.id;
    const right = () => sides.get(view.scene.units.get(id)!);
    return { ctrl, view, id, right };
  }

  it('turns the armies to face each other when the first one starts on the right', () => {
    const island = DEMO_MAPS.island!;
    const { width } = island;
    const map = {
      ...island,
      tiles: island.tiles.map((_, i) => island.tiles[i - (i % width) + width - 1 - (i % width)]!),
      units: island.units.map((u) => ({ ...u, x: width - 1 - u.x })),
    };
    const ctrl = new Controller(new Session({ mapId: 'mirrored', map, base: 'aw1', cos: [null, null], seed: 1 }));
    ctrl.tap(0, 0); // dismisses the "day 1" screen
    const looks = new Set<string>();
    const theme: BoardTheme = {
      armyColor: () => 0,
      terrain: () => new Container(),
      unit: (unit, look) => (looks.add(`${unit.owner} ${look.faceRight}`), new Container()),
    };
    new BoardView(theme, new Camera(1, width, map.height), ctrl).frame(0);
    expect([...looks].sort()).toEqual(['0 false', '1 true']);
  });

  it('turns to the side it moved to while its menu is open, and back once the move is taken back', () => {
    const { ctrl, view, right } = board();
    expect(right()).toBe(true);
    ctrl.tap(4, 3);
    ctrl.tap(3, 3);
    view.frame(16);
    expect(ctrl.mode.kind).toBe('menu');
    expect(right()).toBe(false);
    ctrl.cancel();
    view.frame(16);
    expect(right()).toBe(true);
  });

  it('leaves a unit with walking drawings on its resting side (Dual Strike)', () => {
    const { ctrl, view, right } = board(() => true);
    ctrl.tap(4, 3);
    ctrl.tap(3, 3);
    view.frame(16);
    expect(right()).toBe(true);
  });

  it('looks where it goes during the walk, then rests', () => {
    const { view, id, right } = board();
    view.walkAhead(id, [[3, 3], [3, 2], [4, 2]]);
    view.frame(walkMs(0.5));
    expect(right()).toBe(false);
    view.frame(walkMs(1));
    expect(right()).toBe(false);
    view.frame(walkMs(1));
    expect(right()).toBe(true);
    view.walkAhead(id, [[3, 3]]);
    view.frame(walkMs(0.5));
    expect(right()).toBe(false);
    view.frame(walkMs(2));
    expect(right()).toBe(true);
  });
});

describe('a unit whose order is being chosen', () => {
  const unit = { ...new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'aw1', cos: [null, null], seed: 1 }).state.units[0]!, x: 4, y: 3 };
  const ghost = (path: [number, number][]) => ({ unit, path, x: path.at(-1)?.[0] ?? unit.x, y: path.at(-1)?.[1] ?? unit.y });

  it('takes the heading of the last step, vertical included', () => {
    expect(lastHeading([4, 3], [])).toBeNull();
    expect(lastHeading([4, 3], [[4, 2]])).toBe('up');
    expect(lastHeading([4, 3], [[4, 2], [3, 2]])).toBe('left');
    expect(lastHeading([4, 3], [[3, 3], [3, 4]])).toBe('down');
  });

  const sides = [true, false];

  it('walks on where it arrived when its drawings hold it, sideways if it did not move', () => {
    const holds = () => true;
    expect(marchOf(undefined, ghost([[4, 2]]), holds, sides)).toEqual({ id: unit.id, heading: 'up', at: [4, 2] });
    expect(marchOf(undefined, ghost([]), holds, sides)).toEqual({ id: unit.id, heading: 'right', at: [4, 3] });
    // Selected, not yet moved: sideways towards the resting side.
    expect(marchOf(unit, null, holds, sides)).toEqual({ id: unit.id, heading: 'right', at: [4, 3] });
  });

  it('stands still in its resting drawing on other themes (Dual Strike)', () => {
    expect(marchOf(undefined, ghost([[4, 2]]), () => false, sides)).toBeNull();
    expect(marchOf(undefined, null, () => true, sides)).toBeNull();
  });

  /** The headings the board asks its theme to draw a walker for, with AW1's and AW2's walkers or Dual Strike's. */
  function walkers(holds: boolean) {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'aw1', cos: [null, null], seed: 1 });
    const ctrl = new Controller(session);
    ctrl.tap(0, 0); // dismisses the "day 1" screen
    const asked: string[] = [];
    const theme: BoardTheme = {
      armyColor: () => 0,
      terrain: () => new Container(),
      unit: () => new Container(),
      walker: (_unit, _look, heading) => (asked.push(heading), new Container()),
      walks: () => true,
      ...(holds ? { holdsHeading: () => true } : {}),
    };
    const { width, height } = session.state;
    const view = new BoardView(theme, new Camera(1, width, height), ctrl);
    view.frame(0);
    const id = session.state.units.find((u) => u.x === 4 && u.y === 3)!.id;
    ctrl.tap(4, 3);
    view.frame(16);
    ctrl.tap(4, 2);
    view.frame(16);
    expect(ctrl.mode.kind).toBe('menu');
    return { ctrl, view, asked, shown: () => view.scene.walkers.has(id) };
  }

  it('shows on the board the walker of its last step while the menu is open, then lets it go', () => {
    const { ctrl, view, asked, shown } = walkers(true);
    expect(asked).toEqual(['right', 'up']);
    expect(shown()).toBe(true);
    ctrl.cancel();
    view.frame(16);
    expect(asked.at(-1)).toBe('right');
    ctrl.cancel();
    view.frame(16);
    expect(shown()).toBe(false);
  });

  it('leaves Dual Strike units resting while the menu is open', () => {
    const { asked, shown } = walkers(false);
    expect(asked).toEqual(['right']);
    expect(shown()).toBe(false);
  });
});
