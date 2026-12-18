import { describe, expect, it } from 'vitest';
import { Controller } from '../src/game/controller.js';
import { DeviceSession } from '../src/game/device-session.js';
import { setLanguage, t } from '../src/i18n/index.js';
import { esc } from '../src/ui/dom.js';
import { theirTurnHtml } from '../src/ui/game/menus.js';
import type { GameView } from '../src/ui/game/view.js';
import { ann, startBattle } from './device-battle.js';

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
});
