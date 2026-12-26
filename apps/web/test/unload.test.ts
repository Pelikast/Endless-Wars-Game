import { describe, expect, it } from 'vitest';
import { unitById, type GameEvent, type MapDef, type MapUnitPlacement, type TerrainId, type UnitTypeId } from '@awm/engine';
import { Controller } from '../src/game/controller.js';
import type { GuideAsk } from '../src/game/guide.js';
import type { ControllerHooks } from '../src/game/turn-flow.js';
import { droppedGhosts } from '../src/game/modes.js';
import { unitLabels } from '../src/game/service.js';
import { Session } from '../src/game/session.js';

/** A Lander with two units aboard sails to the shoal in the middle of a strip of sea, land north and south of it. */
function beach(extra: MapUnitPlacement[] = [], fog = false, cargo: UnitTypeId[] = ['infantry', 'mech'], hooks: ControllerHooks = {}) {
  const rows: TerrainId[][] = [
    ['plain', 'plain', 'plain', 'plain', 'plain'],
    ['sea', 'sea', 'shoal', 'sea', 'sea'],
    ['plain', 'plain', 'plain', 'plain', 'plain'],
  ];
  const map: MapDef = {
    formatVersion: 1,
    name: 'beach',
    width: 5,
    height: 3,
    tiles: rows.flat().map((terrain) => ({ terrain })),
    units: [{ type: 'lander', owner: 0, x: 0, y: 1, cargo: cargo.map((type) => ({ type })) }, { type: 'infantry', owner: 1, x: 4, y: 0 }, ...extra],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
    rules: { base: 'aw2' },
    fog,
  };
  const session = new Session({ mapId: 'beach', map, base: 'aw2', cos: [null, null], seed: 1 });
  const ctrl = new Controller(session, hooks);
  ctrl.tap(0, 0); // the "day 1" screen
  const lander = session.state.units.find((u) => u.type === 'lander')!;
  const [first, second] = lander.cargo as [number, number];
  return { session, ctrl, lander, first, second };
}

/** Sails the Lander to the shoal: its menu opens. */
function sail(ctrl: Controller) {
  ctrl.tap(0, 1);
  ctrl.tap(2, 1);
}

/** The menu open now, as its kind, entry ids and highlighted entry (read through a call: the mode changes under the type checker's feet). */
function menu(ctrl: Controller) {
  const m = ctrl.mode;
  if (m.kind !== 'menu') throw new Error(`no menu: ${m.kind}`);
  return { kind: m.menu.kind, ids: m.menu.items.map((i) => i.id), focus: m.menu.items[m.menu.index]?.id };
}

function picking(ctrl: Controller) {
  const m = ctrl.mode;
  if (m.kind !== 'target') throw new Error(`not picking: ${m.kind}`);
  return { cargo: m.cargo, tiles: m.tiles };
}

const ghosts = (ctrl: Controller) => droppedGhosts(ctrl.session.state, ctrl.mode).map((u) => [u.id, u.x, u.y, u.done]);

describe('unloading a transport', () => {
  it('lists one Drop per carried unit in the order menu', () => {
    const { ctrl, first, second } = beach();
    sail(ctrl);
    expect(menu(ctrl)).toMatchObject({ kind: 'actions' });
    expect(menu(ctrl).ids).toEqual(expect.arrayContaining([`unload:${first}`, `unload:${second}`, 'wait']));
    expect(menu(ctrl).ids).not.toContain('unload');
  });

  it('asks the tile of the unit chosen, even when it is the only one left', () => {
    const { ctrl, first } = beach([], false, ['infantry']);
    sail(ctrl);
    ctrl.choose(`unload:${first}`);
    expect(picking(ctrl)).toEqual({ cargo: first, tiles: expect.arrayContaining([[2, 0], [2, 2]]) });
    expect(ctrl.cursor).toEqual(picking(ctrl).tiles[0]);
  });

  it('shows the unit on its tile, then lists the other one and Wait; the second tile plays the order', () => {
    const { ctrl, session, lander, first, second } = beach();
    sail(ctrl);
    ctrl.choose(`unload:${second}`);
    ctrl.tap(2, 2);
    expect(menu(ctrl)).toEqual({ kind: 'unload', ids: [`unload:${first}`, 'wait'], focus: `unload:${first}` });
    expect(ghosts(ctrl)).toEqual([[second, 2, 2, true]]);
    expect(ctrl.cursor).toEqual([2, 1]);
    ctrl.confirm(); // the highlighted entry, as a key or a gamepad presses it
    expect(picking(ctrl).tiles).toEqual([[2, 0]]);
    ctrl.confirm(); // the cursor starts on the first tile
    expect(ctrl.mode.kind).toBe('idle');
    expect(lander.cargo).toEqual([]);
    expect(unitById(session.state, second)).toMatchObject({ x: 2, y: 2 });
    expect(unitById(session.state, first)).toMatchObject({ x: 2, y: 0 });
  });

  it('plays the drops chosen with Wait, the other unit staying aboard', () => {
    const { ctrl, lander, first, second } = beach();
    sail(ctrl);
    ctrl.choose(`unload:${first}`);
    ctrl.tap(2, 0);
    ctrl.choose('wait');
    expect(ctrl.mode.kind).toBe('idle');
    expect(lander).toMatchObject({ x: 2, y: 1, done: true, cargo: [second] });
  });

  it('goes back to the menu on a tap beside the tiles, keeping the drops already chosen', () => {
    const { ctrl, first, second } = beach();
    sail(ctrl);
    ctrl.choose(`unload:${second}`);
    ctrl.tap(4, 2);
    expect(menu(ctrl)).toMatchObject({ kind: 'actions', focus: `unload:${second}` });
    ctrl.choose(`unload:${first}`);
    ctrl.tap(2, 0);
    ctrl.choose(`unload:${second}`);
    ctrl.tap(4, 2);
    expect(menu(ctrl)).toEqual({ kind: 'unload', ids: [`unload:${second}`, 'wait'], focus: `unload:${second}` });
    expect(ghosts(ctrl)).toEqual([[first, 2, 0, true]]);
  });

  it('takes back one step at a time with Cancel', () => {
    const { ctrl, lander, first, second } = beach();
    sail(ctrl);
    ctrl.choose(`unload:${first}`);
    ctrl.tap(2, 0);
    ctrl.choose(`unload:${second}`);
    ctrl.cancel(); // the tile pick
    expect(menu(ctrl).kind).toBe('unload');
    expect(ghosts(ctrl)).toHaveLength(1);
    ctrl.cancel(); // the drop
    expect(menu(ctrl)).toMatchObject({ kind: 'actions', focus: `unload:${first}` });
    expect(ghosts(ctrl)).toEqual([]);
    ctrl.cancel(); // the move
    expect(ctrl.mode.kind).toBe('selected');
    expect(lander.cargo).toEqual([first, second]);
  });

  it('plays a drop onto a unit hidden by fog: trapped, the unit still aboard, no error', () => {
    // A Tank north of the shoal, out of sight from where the Lander starts.
    const refused: string[] = [];
    const played: GameEvent[] = [];
    const hooks: ControllerHooks = { onError: (message) => refused.push(message), onAction: (events) => played.push(...events) };
    const { ctrl, session, lander, first, second } = beach([{ type: 'tank', owner: 1, x: 2, y: 0 }], true, undefined, hooks);
    sail(ctrl);
    ctrl.choose(`unload:${first}`);
    expect(picking(ctrl).tiles).toContainEqual([2, 0]);
    ctrl.tap(2, 0);
    ctrl.choose('wait');
    expect(refused).toEqual([]);
    expect(ctrl.toast).toBe('hints.trapped');
    expect(unitLabels(played, session.state, new Map(), session.view())).toEqual([{ x: 2, y: 1, kind: 'trap' }]);
    expect(lander.cargo).toEqual([first, second]);
    expect(lander.done).toBe(true);
    expect(session.undoBlock()).toBe('revealed');
  });

  it("tells a lesson's guidance of every Drop and Wait, as the games' menu does, and lets it hold the tile pick", () => {
    const asked: GuideAsk[] = [];
    let holding = false;
    const guide = (ask: GuideAsk) => {
      asked.push(ask);
      return !(holding && ask === 'cancel');
    };
    const { ctrl, first, second } = beach([], false, undefined, { guide });
    sail(ctrl);
    ctrl.choose(`unload:${first}`);
    holding = true;
    ctrl.tap(4, 2); // beside the tiles: a step back the lesson does not allow
    expect(picking(ctrl).cargo).toBe(first);
    ctrl.tap(2, 0);
    ctrl.choose(`unload:${second}`);
    ctrl.cancel(); // held too
    expect(picking(ctrl).cargo).toBe(second);
    holding = false;
    ctrl.tap(4, 2);
    ctrl.choose('wait');
    expect(asked.filter((x) => x === 'drop' || x === 'dropTile' || x === 'wait')).toEqual(['drop', 'dropTile', 'drop', 'wait']);
  });

  it('shows the trap mark on a transport that dropped without moving', () => {
    const { session, lander } = beach();
    const events = [{ type: 'moved' as const, unit: lander.id, path: [], trapped: true }];
    expect(unitLabels(events, session.state, new Map(), session.view())).toEqual([{ x: 0, y: 1, kind: 'trap' }]);
  });
});
