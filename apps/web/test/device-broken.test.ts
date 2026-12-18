import { describe, expect, it } from 'vitest';
import { Controller } from '../src/game/controller.js';
import { DeviceSession } from '../src/game/device-session.js';
import { setLanguage, t } from '../src/i18n/index.js';
import { esc } from '../src/ui/dom.js';
import { theirTurnHtml } from '../src/ui/game/menus.js';
import type { GameView } from '../src/ui/game/view.js';
import { ann, bob, startBattle } from './device-battle.js';

setLanguage('en');

/** A battle this device cannot play on: the screen says so, and resigning is what stays possible. */
async function brokenBattle() {
  const { as, map, id } = await startBattle(false);
  const log = await as(ann).devicesLog(id);
  // A log with no progress stands for one that fails the checks: the session is broken at once.
  const session = new DeviceSession(id, { ...log, progress: null }, map, 1, as(ann));
  const ctrl = new Controller(session);
  const view: GameView = { ctrl, color: () => '#f85840', num: new Intl.NumberFormat('en'), picture: () => '' };
  return { as, id, session, ctrl, view };
}

describe('a battle between devices that cannot go on', () => {
  it('is told plainly, with the log entry where it failed', async () => {
    const { session, view } = await brokenBattle();
    expect(session.broken).not.toBeNull();
    const html = theirTurnHtml(view);
    expect(html).toContain(esc(t('match.device.broken', { n: session.broken?.seq ?? -1 })));
    expect(html).toContain('role="alert"');
  });

  it('accepts no order but a resignation, which the game menu offers', async () => {
    const { as, id, session, ctrl } = await brokenBattle();
    expect(ctrl.mode.kind).toBe('remote');
    expect(session.mine()).toBe(false);
    ctrl.openMainMenu();
    ctrl.choose('exit');
    ctrl.choose('resign');
    ctrl.choose('resignYes');
    await ctrl.settled();
    expect((await as(ann).devicesLog(id)).entries.map((e) => e.kind)).toEqual(['resign']);
  });

  /** The screen's loop while the mode is `remote`: presents what waits, one step at a time. */
  async function leaveByTheEnd(ctrl: Controller): Promise<void> {
    for (let i = 0; i < 5 && ctrl.mode.kind !== 'gameOver'; i++) {
      ctrl.remoteStep();
      await ctrl.settled();
    }
  }

  async function resign(ctrl: Controller): Promise<void> {
    ctrl.openMainMenu();
    ctrl.choose('exit');
    ctrl.choose('resign');
    ctrl.choose('resignYes');
    await ctrl.settled();
  }

  it('ends for the seat once it resigned, with the winner the server names, instead of staying on the broken line', async () => {
    const { as, id, session, ctrl } = await brokenBattle();
    // Bob resigned first: Ann's resignation leaves only the computer's team.
    await as(bob).resign(id);
    await resign(ctrl);
    expect(session.ended).toBe(false);
    await leaveByTheEnd(ctrl);
    expect(ctrl.mode.kind).toBe('gameOver');
    expect(session.ended).toBe(true);
    expect(session.state.winnerTeam).toBe(0);
    // The log is not replayed: the position shown is still the last good one.
    expect(session.seq).toBe(0);
  });

  it('ends for the seat too when the battle goes on without it', async () => {
    const { session, ctrl } = await brokenBattle();
    await resign(ctrl);
    await leaveByTheEnd(ctrl);
    expect(ctrl.mode.kind).toBe('gameOver');
    expect(session.ended).toBe(true);
    expect(session.state.winnerTeam).toBeNull();
  });

  it('learns from the server that a broken battle is over without resigning', async () => {
    const { as, id, session, ctrl } = await brokenBattle();
    await as(bob).resign(id);
    await as(ann).resign(id);
    await session.sync();
    await leaveByTheEnd(ctrl);
    expect(ctrl.mode.kind).toBe('gameOver');
    expect(session.state.winnerTeam).toBe(0);
  });
});
