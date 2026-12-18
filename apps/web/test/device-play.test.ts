import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@awm/engine';
import { OnlineError, type MatchService } from '@awm/online';
import { Controller } from '../src/game/controller.js';
import { setLanguage } from '../src/i18n/index.js';
import { ann, bob, openDevice, startBattle } from './device-battle.js';

setLanguage('en');

/** A battle between devices played through the controller (the turn flow the game screen drives), as match-play.test.ts does for a server battle. */

async function device(service: MatchService, id: string, map: Parameters<typeof openDevice>[2], seat: number) {
  const session = await openDevice(service, id, map, seat);
  const shown: GameEvent[][] = [];
  const sent: unknown[] = [];
  let recalled = 0;
  const ctrl = new Controller(session, {
    onAction: (events) => shown.push(events),
    onSent: (a) => sent.push(a),
    onRecalled: () => recalled++,
  });
  return { session, ctrl, shown, sent, recalled: () => recalled };
}
type Device = Awaited<ReturnType<typeof device>>;

/** The computer's and the other seats' steps, presented at the screen's pace until the seat's turn (or the end). */
async function watch(d: Device): Promise<void> {
  for (let n = 0; n < 400 && d.ctrl.mode.kind === 'remote'; n++) {
    d.ctrl.remoteStep();
    await d.ctrl.settled();
  }
}

/** Moves the seat's first unit that can go somewhere else, and has it wait there: the order is played here, nothing goes to the server. */
function moveOne(d: Device): boolean {
  const s = d.session.state;
  for (const u of s.units.filter((x) => x.owner === s.current && !x.done && x.carriedBy === null)) {
    d.ctrl.tap(u.x, u.y);
    const m = d.ctrl.mode;
    const end = m.kind === 'selected' ? [...m.ends].find((i) => i !== u.y * s.width + u.x) : undefined;
    if (end === undefined) {
      d.ctrl.cancel();
      continue;
    }
    d.ctrl.tap(end % s.width, Math.floor(end / s.width));
    d.ctrl.choose('wait');
    expect(d.ctrl.mode.kind).toBe('idle');
    return true;
  }
  return false;
}

async function endTurn(d: Device): Promise<void> {
  d.ctrl.openMainMenu();
  d.ctrl.choose('endTurn');
  await d.ctrl.settled();
}

describe('a battle between devices through the turn flow', () => {
  it('presents the computer, plays the turn locally, sends it at its end, and the other device presents it', async () => {
    const { as, map, id } = await startBattle(true);
    const a = await device(as(ann), id, map, 1);
    const b = await device(as(bob), id, map, 2);
    // The computer plays before Ann: its turn is presented step by step, then the turn is hers.
    expect(a.ctrl.mode.kind).toBe('remote');
    expect(b.ctrl.mode.kind).toBe('remote');
    await watch(a);
    expect(a.shown.length).toBeGreaterThan(1);
    expect(a.ctrl.mode.kind).toBe('idle');
    expect(a.session.state.current).toBe(1);

    const seen = a.shown.length;
    expect(moveOne(a)).toBe(true);
    expect(a.shown.length).toBe(seen + 1);
    expect(a.sent).toEqual([]);
    expect((await as(ann).devicesLog(id)).entries).toEqual([]);
    expect(a.session.undoBlock()).toBeNull();
    await endTurn(a);
    expect(a.ctrl.mode.kind).toBe('remote');
    expect(a.session.seq).toBe(1);
    expect(a.session.turnsEnded).toBe(1);

    // Bob's device polls, then presents what happened at the computer's pace.
    await b.ctrl.refresh();
    expect(b.session.waiting).toBe(true);
    await watch(b);
    expect(b.ctrl.mode.kind).toBe('idle');
    expect(b.session.state.current).toBe(2);
    // Bob's own turn ends, the computer plays after it and Ann's device presents all of it.
    expect(moveOne(b)).toBe(true);
    await endTurn(b);
    await watch(b);
    await a.ctrl.refresh();
    await watch(a);
    expect(a.ctrl.mode.kind).toBe('idle');
    expect(a.session.state).toEqual(b.session.state);
    expect(a.session.state.day).toBe(2);
  });

  it('takes an order back locally, then explains a lost connection and sends the same turn again on the next poll', async () => {
    const { as, map, id } = await startBattle(false);
    // The send, and the re-read that follows its refusal, both fail.
    let failures = 2;
    const flaky = new Proxy(as(ann), {
      get(target, key) {
        if (key !== 'sendTurn') return Reflect.get(target, key);
        return async (...args: Parameters<MatchService['sendTurn']>) => {
          if (failures-- > 0) throw new OnlineError('network');
          return target.sendTurn(...args);
        };
      },
    });
    const a = await device(flaky, id, map, 1);
    await watch(a);
    const began = structuredClone(a.session.state);
    expect(moveOne(a)).toBe(true);
    a.ctrl.undo();
    expect(a.ctrl.mode.kind).toBe('idle');
    expect(a.session.state).toEqual(began);
    expect(a.session.undoBlock()).toBe('none');

    expect(moveOne(a)).toBe(true);
    await endTurn(a);
    expect(a.ctrl.toast).toBe('match.refused.network');
    expect(a.recalled()).toBe(1);
    expect(a.session.unsent).toBe(true);
    // Not over, not the seat's: the polling tries again.
    expect(a.ctrl.mode.kind).toBe('remote');
    expect((await as(ann).devicesLog(id)).entries).toEqual([]);
    await a.ctrl.refresh();
    expect(a.session.unsent).toBe(false);
    expect(a.session.seq).toBe(1);
    expect((await as(ann).devicesLog(id)).entries).toHaveLength(1);
  });

  it('resigns through the game menu, and the battle goes on without the seat', async () => {
    const { as, map, id } = await startBattle(false);
    const a = await device(as(ann), id, map, 1);
    await watch(a);
    a.ctrl.openMainMenu();
    a.ctrl.choose('exit');
    a.ctrl.choose('resign');
    a.ctrl.choose('resignYes');
    expect(a.ctrl.mode.kind).toBe('pending');
    await a.ctrl.settled();
    expect(a.ctrl.mode.kind).toBe('remote');
    const log = await as(ann).devicesLog(id);
    expect(log.entries.map((e) => e.kind)).toEqual(['resign']);
    // Bob's device finds Ann's army resigned: its forced turn is presented before his own begins.
    const b = await device(as(bob), id, map, 2);
    await watch(b);
    expect(b.ctrl.mode.kind).toBe('idle');
    expect(b.session.state.players[1]?.defeated).toBe(true);
  });
});
