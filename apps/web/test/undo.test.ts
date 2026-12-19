import { describe, expect, it } from 'vitest';
import { canSeeUnit, unitAt, visibleTiles, type MapDef } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Controller, type UiRequest } from '../src/game/controller.js';
import { mainMenuTitle } from '../src/game/main-menu.js';
import { restartOf } from '../src/game/restart.js';
import { Session, type GameSetup } from '../src/game/session.js';
import type { RankedGame } from '../src/online/client.js';

const setup = (map: MapDef = DEMO_MAPS.island, more: Partial<GameSetup> = {}): GameSetup => ({ mapId: 'island', map, base: 'awds', cos: [null, null], seed: 7, ...more });

function start(s: GameSetup = setup()) {
  const session = new Session(s);
  const requests: UiRequest[] = [];
  const ctrl = new Controller(session, { onRequest: (r) => requests.push(r) });
  if (ctrl.mode.kind === 'turnStart') ctrl.tap(0, 0);
  return { session, ctrl, requests };
}

/** The OS infantry captures the neutral city next to it. */
function capture(ctrl: Controller): void {
  ctrl.tap(2, 4);
  ctrl.tap(1, 4);
  ctrl.choose('capture');
}

/** The OS tank fires at the BM tank from (6, 4). */
function attack(ctrl: Controller): void {
  ctrl.tap(4, 3);
  ctrl.tap(6, 4);
  ctrl.choose('attack');
  ctrl.tap(7, 4);
}

const json = (session: Session) => JSON.stringify(session.state);

describe('undo', () => {
  it('takes the last action back: the game is the one replayed without it, fog and order counters too', () => {
    const fog = setup({ ...DEMO_MAPS.island, fog: true });
    const { session, ctrl } = start(fog);
    capture(ctrl);
    ctrl.tap(3, 6); // OS mech
    ctrl.tap(3, 5);
    ctrl.choose('wait');
    expect(session.log).toHaveLength(2);
    expect(session.orders.get('mech')).toBe(1);
    ctrl.undo();
    const replayed = Session.replay(fog, session.log);
    expect(session.log).toHaveLength(1);
    expect(json(session)).toBe(json(replayed));
    expect(session.view()).toEqual(replayed.view());
    expect([...session.orders]).toEqual([...replayed.orders]);
    expect(session.orders.get('mech')).toBeUndefined();
  });

  it('rolls the same luck when the same attack is played again', () => {
    const { session, ctrl } = start();
    const rng = JSON.stringify(session.state.rng);
    attack(ctrl);
    const after = json(session);
    const hp = unitAt(session.state, 7, 4)?.hp;
    expect(JSON.stringify(session.state.rng)).not.toBe(rng);
    ctrl.undo();
    expect(JSON.stringify(session.state.rng)).toBe(rng);
    expect(unitAt(session.state, 7, 4)?.hp).toBe(100);
    attack(ctrl);
    expect(unitAt(session.state, 7, 4)?.hp).toBe(hp);
    expect(json(session)).toBe(after);
  });

  it('goes one step back only, as often as wanted', () => {
    const { session, ctrl } = start();
    capture(ctrl);
    attack(ctrl);
    ctrl.undo();
    expect(session.undoBlock()).toBe('once');
    ctrl.undo();
    expect(session.log).toHaveLength(1);
    attack(ctrl);
    expect(session.undoBlock()).toBeNull();
    ctrl.undo();
    expect(session.log).toHaveLength(1);
    expect(session.undoBlock()).toBe('once');
  });

  it('is not offered before an action of the turn, after End, on the computer’s turn or once the game is over', () => {
    const hotSeat = start();
    expect(hotSeat.session.undoBlock()).toBe('none');
    capture(hotSeat.ctrl);
    hotSeat.ctrl.endTurn();
    hotSeat.ctrl.tap(0, 0);
    // The next human cannot take back the turn of the one before.
    expect(hotSeat.session.state.current).toBe(1);
    expect(hotSeat.session.undoBlock()).toBe('none');
    hotSeat.ctrl.undo();
    expect(hotSeat.session.log).toHaveLength(2);

    const computer = start(setup(DEMO_MAPS.island, { ai: [false, true] }));
    capture(computer.ctrl);
    computer.ctrl.endTurn();
    computer.ctrl.aiStep();
    expect(computer.ctrl.mode.kind).toBe('ai');
    expect(computer.session.undoBlock()).toBe('none');

    const over = start();
    capture(over.ctrl);
    over.ctrl.openMainMenu();
    over.ctrl.choose('exit');
    over.ctrl.choose('resign');
    over.ctrl.choose('resignYes');
    expect(over.session.state.winnerTeam).not.toBeNull();
    expect(over.session.undoBlock()).toBe('none');
  });

  it('does not take back a move that showed an enemy hidden in fog (that would be scouting)', () => {
    const { session, ctrl } = start(setup({ ...DEMO_MAPS.island, fog: true }));
    const sees = () => {
      const s = session.state;
      const enemy = unitAt(s, 7, 4);
      return !!enemy && canSeeUnit(s, visibleTiles(s, session.rules, 0), 0, enemy);
    };
    capture(ctrl);
    expect(session.undoBlock()).toBeNull();
    expect(sees()).toBe(false);
    ctrl.tap(4, 3);
    ctrl.tap(5, 3);
    ctrl.choose('wait');
    expect(sees()).toBe(true);
    expect(session.undoBlock()).toBe('revealed');
  });
});

describe('game menu', () => {
  it('offers Undo with its help line or the reason it cannot, and Restart behind Quit', () => {
    const { ctrl } = start();
    ctrl.openMainMenu();
    const items = () => (ctrl.mode.kind === 'menu' ? ctrl.mode.menu.items : []);
    expect(items().map((i) => i.id)).toEqual(['endTurn', 'undo', 'settings', 'exit']);
    expect(mainMenuTitle(items())).toBe('menu.title');
    expect(items()[1]).toEqual({ id: 'undo', enabled: false, note: 'menu.undoBlocked.none' });
    ctrl.choose('exit');
    expect(items().map((i) => i.id)).toEqual(['restart', 'resign', 'quit', 'cancel']);
    expect(mainMenuTitle(items())).toBe('menu.exit');
    expect(items()[0]).toEqual({ id: 'restart', enabled: true, note: 'menu.restartHelp' });
    ctrl.cancel();
    capture(ctrl);
    ctrl.openMainMenu();
    expect(items()[1]).toEqual({ id: 'undo', enabled: true, note: 'menu.undoHelp' });
  });

  it('undoes from the menu, the cursor on the unit back where it stood', () => {
    const { session, ctrl } = start();
    attack(ctrl);
    ctrl.cursor = [0, 0];
    ctrl.openMainMenu();
    ctrl.choose('undo');
    expect(session.log).toHaveLength(0);
    expect(ctrl.mode.kind).toBe('idle');
    expect(ctrl.cursor).toEqual([4, 3]);
    ctrl.openMainMenu();
    ctrl.choose('undo'); // disabled now: nothing happens
    expect(ctrl.mode.kind).toBe('menu');
  });

  it('asks before restarting, then hands the restart to the screen', () => {
    const { ctrl, requests } = start();
    ctrl.openMainMenu();
    ctrl.choose('exit');
    ctrl.choose('restart');
    expect(ctrl.mode.kind === 'menu' && mainMenuTitle(ctrl.mode.menu.items)).toBe('menu.restart');
    expect(ctrl.mode.kind === 'menu' && ctrl.mode.menu.items).toEqual([
      { id: 'restartYes', enabled: true, note: 'menu.restartLost' },
      { id: 'cancel', enabled: true },
    ]);
    ctrl.choose('cancel');
    expect(requests).toEqual([]);
    ctrl.openMainMenu();
    ctrl.choose('exit');
    ctrl.choose('restart');
    ctrl.choose('restartYes');
    expect(requests).toEqual(['restart']);
  });

  it('goes back to the menu through Quit, without asking', () => {
    const { ctrl, requests } = start();
    ctrl.openMainMenu();
    ctrl.choose('exit');
    ctrl.choose('quit');
    expect(requests).toEqual(['quit']);
  });
});

describe('restart', () => {
  it('starts the same setup again with a new seed', () => {
    const s = setup(DEMO_MAPS.island, { ai: [false, true], aiLevel: ['normal', 'hard'] });
    const again = restartOf(s, null, 99);
    expect(again).toEqual({ kind: 'local', setup: { ...s, seed: 99 } });
    if (again.kind !== 'local') return;
    expect(new Session(again.setup).log).toEqual([]);
  });

  it('asks the server again for a ranked game, on the same map, level and CO', () => {
    const ranked = { ticket: { runId: 'r', mapId: 'm1', seed: 5, level: 'hard', aiRevision: 1 }, startedAt: 0 } as RankedGame;
    expect(restartOf(setup(DEMO_MAPS.island, { cos: ['awds:sami', null] }), ranked, 99)).toEqual({ kind: 'ranked', mapId: 'm1', level: 'hard', co: 'awds:sami', fixBugs: false });
    const fixed = { ticket: { ...ranked.ticket, fixBugs: true }, startedAt: 0 } as RankedGame;
    expect(restartOf(setup(DEMO_MAPS.island, {}), fixed, 99)).toMatchObject({ kind: 'ranked', fixBugs: true });
  });
});
