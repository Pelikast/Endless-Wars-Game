import { describe, expect, it } from 'vitest';
import { OnlineError, type DeviceTurn, type MatchService } from '@awm/online';
import { DeviceSession } from '../src/game/device-session.js';
import { ann, bob, openDevice, playMoves, playTurn, present, startBattle } from './device-battle.js';

/** A battle between devices as each seat's `DeviceSession` plays it, with `LocalMatches` running the server's walk. */

/** The service with `sendTurn` wrapped: `failures` network errors first, every chunk it is given recorded. */
function flaky(service: MatchService, failures: number) {
  const sent: DeviceTurn[][] = [];
  let left = failures;
  const wrapped = new Proxy(service, {
    get(target, key) {
      if (key !== 'sendTurn') return Reflect.get(target, key);
      return async (...args: Parameters<MatchService['sendTurn']>) => {
        sent.push(args[2]);
        if (left-- > 0) throw new OnlineError('network');
        return target.sendTurn(...args);
      };
    },
  });
  return { service: wrapped, sent };
}

describe('DeviceSession', () => {
  it('presents the computer turns before the first human, who then plays and sends a chunk the server accepts', async () => {
    const { as, map, id } = await startBattle(false);
    const a = await openDevice(as(ann), id, map, 1);
    expect(a.broken).toBeNull();
    expect(a.mine()).toBe(false);
    expect(a.waiting).toBe(true);
    const shown = await present(a);
    expect(shown.length).toBeGreaterThan(1);
    expect(shown.every((s) => s.action !== null && s.events.length > 0)).toBe(true);
    expect(a.waiting).toBe(false);
    expect(a.mine()).toBe(true);
    expect(a.state.current).toBe(1);

    const played = playTurn(a, 2);
    // The turn ended: the chunk waits for the flow to send it, the screen has nothing to play.
    expect(a.mine()).toBe(false);
    expect(a.sendable).toBe(true);
    expect(a.seq).toBe(0);
    await a.send();
    expect(a.unsent).toBe(false);
    expect(a.seq).toBe(1);
    expect(a.turnsEnded).toBe(1);
    const log = await as(ann).devicesLog(id);
    expect(log.entries).toHaveLength(1);
    const entry = log.entries[0];
    expect(entry?.kind === 'turn' ? entry.turns.map((t) => t.seat) : []).toEqual([0, 1]);
    expect(entry?.kind === 'turn' ? entry.turns[1]?.actions : []).toEqual(played);
    expect(a.checkpoint().seq).toBe(1);
    expect(log.progress?.current).toBe(2);
  });

  it('presents to the other device exactly the turns that were played, and both end on the same position', async () => {
    const { as, map, id } = await startBattle(true);
    const a = await openDevice(as(ann), id, map, 1);
    const b = await openDevice(as(bob), id, map, 2);
    // Bob opens on the battle as it stands: his own turn is after Ann's.
    expect(b.waiting).toBe(false);
    expect(b.mine()).toBe(false);
    await present(a);
    const turn = playTurn(a, 3);
    await a.send();
    await b.sync();
    expect(b.waiting).toBe(true);
    // The chunk holds the computer's turn the sender presented before its own, then the sender's turn.
    const steps = await present(b);
    expect(steps.slice(-turn.length).map((s) => s.action)).toEqual(turn);
    expect(steps.length).toBeGreaterThan(turn.length);
    expect(b.mine()).toBe(true);
    expect(b.state.current).toBe(2);
    expect(b.state.day).toBe(1);

    // Bob's turn: the computer plays after it, and Ann presents his turn then the computer's.
    playTurn(b, 1);
    await b.send();
    // The computer's turn after Bob's own is queued for his screen too.
    const after = await present(b);
    expect(after.length).toBeGreaterThan(0);
    await a.sync();
    const seen = await present(a);
    expect(seen.length).toBeGreaterThan(after.length);
    expect(a.mine()).toBe(true);
    expect(a.checkpoint().seq).toBe(2);
    expect(a.state.day).toBe(2);
    expect(a.state).toEqual(a.checkpoint().state);
  });

  it('takes the turn\'s last action back once, from the state the turn began on', async () => {
    const { as, map, id } = await startBattle(false);
    const a = await openDevice(as(ann), id, map, 1);
    await present(a);
    const began = structuredClone(a.state);
    expect(a.undoBlock()).toBe('none');
    expect(playMoves(a, 1)).toHaveLength(1);
    expect(a.undoBlock()).toBeNull();
    const logged = a.log.length;
    a.undo();
    expect(a.log.length).toBe(logged - 1);
    expect(a.state).toEqual(began);
    expect(a.undoBlock()).toBe('none');
    // One step back only: after a second order, a second undo is allowed once more, but not twice in a row.
    playMoves(a, 2);
    a.undo();
    expect(a.undoBlock()).toBe('once');
  });

  it('opens from a kept checkpoint and presents only what the log holds after it', async () => {
    const { as, map, id } = await startBattle(false);
    const a = await openDevice(as(ann), id, map, 1);
    const b = await openDevice(as(bob), id, map, 2);
    const kept = b.checkpoint();
    await present(a);
    const turn = playTurn(a, 2);
    await a.send();
    const later = await openDevice(as(bob), id, map, 2, kept);
    expect(later.waiting).toBe(true);
    const steps = await present(later);
    expect(steps.slice(-turn.length).map((s) => s.action)).toEqual(turn);
    expect(later.mine()).toBe(true);
    // Without a checkpoint it opens on the battle as it stands, nothing to present before the own turn.
    const fresh = await openDevice(as(bob), id, map, 2);
    expect(fresh.waiting).toBe(false);
    expect(fresh.mine()).toBe(true);
    expect(fresh.state).toEqual(later.state);
  });

  it('keeps the chunk when the network fails, and a retry sends the same content', async () => {
    const { as, map, id } = await startBattle(false);
    const { service, sent } = flaky(as(ann), 1);
    const a = await openDevice(service, id, map, 1);
    await present(a);
    playTurn(a, 2);
    await expect(a.send()).rejects.toMatchObject({ code: 'network' });
    expect(a.unsent).toBe(true);
    expect(a.sendable).toBe(false);
    expect(a.mine()).toBe(false);
    await a.sync();
    expect(a.unsent).toBe(false);
    expect(a.seq).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect((await as(ann).devicesLog(id)).entries).toHaveLength(1);
  });

  it('recovers when the server took the chunk but the answer was lost, without presenting its turns twice', async () => {
    const { as, map, id } = await startBattle(false);
    let sends = 0;
    const lost = new Proxy(as(ann), {
      get(target, key) {
        if (key !== 'sendTurn') return Reflect.get(target, key);
        return async (...args: Parameters<MatchService['sendTurn']>) => {
          // The chunk is written, the answer never comes; the retry finds the battle moved on.
          if (sends++ === 0) await target.sendTurn(...args);
          throw new OnlineError(sends === 1 ? 'network' : 'invalid', 'stale');
        };
      },
    });
    const a = await openDevice(lost, id, map, 1);
    await present(a);
    playTurn(a, 1);
    await expect(a.send()).rejects.toMatchObject({ code: 'network' });
    await a.sync();
    expect(a.unsent).toBe(false);
    expect(a.seq).toBe(1);
    expect(a.waiting).toBe(false);
    expect(a.turnsEnded).toBe(1);
    expect(sends).toBe(2);
  });

  it('starts again from the log when another device of the same player sent the turn first', async () => {
    const { as, map, id } = await startBattle(false);
    const first = await openDevice(as(ann), id, map, 1);
    const second = await openDevice(as(ann), id, map, 1);
    await present(first);
    await present(second);
    playTurn(first, 2);
    await first.send();
    playTurn(second, 1);
    await expect(second.send()).rejects.toMatchObject({ code: 'invalid' });
    await second.sync();
    expect(second.unsent).toBe(false);
    expect(second.mine()).toBe(false);
    expect(second.seq).toBe(1);
    expect(second.waiting).toBe(false);
    expect(second.state).toEqual(first.state);
  });

  it('plays a resigned army\'s forced turn for the next human, and ends the battle when no two teams are left', async () => {
    const { as, map, id } = await startBattle(false);
    const a = await openDevice(as(ann), id, map, 1);
    const b = await openDevice(as(bob), id, map, 2);
    await present(a);
    await present(b);
    playTurn(a, 1);
    await a.send();
    await b.sync();
    await present(b);
    // Bob resigns in his turn: the battle goes on between the computer's team and Ann's.
    await b.resign();
    expect(b.mine()).toBe(false);
    expect(b.ended).toBe(false);
    await a.sync();
    const forced = await present(a);
    expect(forced.map((s) => s.action?.type)).toContain('resign');
    expect(forced.some((s) => s.events.some((e) => e.type === 'defeated'))).toBe(true);
    expect(a.mine()).toBe(true);
    // Ann resigns too: only the computer's team is left.
    await a.resign();
    expect(a.ended).toBe(true);
    expect(a.state.winnerTeam).toBe(0);
    // Bob's device presents the end as the engine shows its own.
    await b.sync();
    expect(b.ended).toBe(false);
    const end = await present(b);
    expect(end.at(-1)?.events).toContainEqual({ type: 'gameOver', winnerTeam: 0 });
    expect(b.ended).toBe(true);
    expect(b.state.winnerTeam).toBe(0);
  });

  it('is broken, at the last good position, when a computer action of the log was changed', async () => {
    const { as, map, id } = await startBattle(false);
    const a = await openDevice(as(ann), id, map, 1);
    await present(a);
    playTurn(a, 1);
    await a.send();
    const log = await as(bob).devicesLog(id);
    const entry = log.entries[0];
    if (entry?.kind !== 'turn') throw new Error('a chunk is expected');
    const [computer] = entry.turns;
    const wrongAction = computer?.actions.findIndex((x) => x.type === 'move') ?? -1;
    expect(wrongAction).toBeGreaterThanOrEqual(0);
    // The computer's first move now ends where it did not.
    const moved = structuredClone(entry);
    const victim = moved.turns[0]?.actions[wrongAction];
    if (victim?.type !== 'move') throw new Error('a move is expected');
    victim.then = { type: 'wait' };
    victim.path = victim.path.slice(0, -1).length ? victim.path.slice(0, -1) : victim.path;
    const tampered = { ...log, entries: [moved] };

    // Opened on a log whose entry no longer replays: the position before it, the reason, nothing to play.
    const broken = new DeviceSession(id, tampered, map, 2, as(bob));
    expect(broken.broken).toMatchObject({ seq: 1 });
    expect(broken.broken?.reason).toMatch(/aiMismatch|illegal|out|desync|forced|fog/);
    expect(broken.mine()).toBe(false);
    expect(broken.seq).toBe(0);
    expect(broken.state.day).toBe(1);
    await expect(broken.resign()).resolves.toBeUndefined();
  });

  it('breaks on a sync whose entry is illegal, keeps the last good position and plays no more', async () => {
    const { as, map, id } = await startBattle(false);
    const forged = new Proxy(as(bob), {
      get(target, key) {
        if (key !== 'devicesLog') return Reflect.get(target, key);
        return async (...args: Parameters<MatchService['devicesLog']>) => {
          const log = await target.devicesLog(...args);
          const entries = structuredClone(log.entries);
          const own = entries[0]?.kind === 'turn' ? entries[0].turns.find((t) => t.seat === 1) : undefined;
          // Ann's turn now starts with an order no army can give (a unit that does not exist).
          own?.actions.unshift({ type: 'move', unit: 999, path: [[0, 0]], then: { type: 'wait' } });
          return { ...log, entries };
        };
      },
    });
    const a = await openDevice(as(ann), id, map, 1);
    const b = await openDevice(forged, id, map, 2);
    const before = structuredClone(b.state);
    await present(a);
    playTurn(a, 1);
    await a.send();
    await b.sync();
    expect(b.broken).toMatchObject({ seq: 1, reason: 'illegal' });
    expect(b.seq).toBe(0);
    expect(b.waiting).toBe(false);
    expect(b.mine()).toBe(false);
    expect(b.state).toEqual(before);
    // Nothing more is read once it is broken.
    await expect(b.sync()).resolves.toBeUndefined();
    expect(b.seq).toBe(0);
  });
});
