import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import { Controller } from '../src/game/controller.js';
import { Session, type GameSetup } from '../src/game/session.js';
import { clockRuns, clockText, MAX_STEP_MS, timeLimitOf, TurnClock } from '../src/game/time-limit.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { objectiveLines } from '../src/ui/objectives.js';

const timed = (): MapDef => ({ ...DEMO_MAPS.island, objectives: [{ type: 'timeLimit', player: 1, timed: 0, seconds: 90 }] });
const setup = (map: MapDef): GameSetup => ({ mapId: 'island', map, base: 'awds', cos: [null, null], seed: 7, ai: [false, true] });

describe('real-time limit', () => {
  it('counts whole seconds up to the limit, and a late frame adds little', () => {
    const clock = new TurnClock(2);
    expect(clock.run(60_000)).toBe(false);
    expect(clock.usedMs).toBe(MAX_STEP_MS);
    expect(clock.left).toBe(2);
    for (let i = 0; i < 3; i++) clock.run(MAX_STEP_MS);
    expect(clock.left).toBe(1);
    while (!clock.run(100));
    expect(clock.left).toBe(0);
    expect(clock.usedMs).toBe(2000);
    expect(new TurnClock(1800, 1_799_000).left).toBe(1);
  });

  it('shows minutes then seconds', () => {
    expect([clockText(1800), clockText(59), clockText(3000), clockText(-3)]).toEqual(['30:00', '0:59', '50:00', '0:00']);
  });

  it("runs on the timed team's turns, and ends the game for the other side when the person's time is up", () => {
    const session = new Session(setup(timed()));
    const limit = timeLimitOf(session.state)!;
    expect(clockRuns(session.state, limit)).toBe(true);
    const ctrl = new Controller(session, {});
    ctrl.endTurn(true);
    expect(clockRuns(session.state, limit)).toBe(false);
    while (ctrl.mode.kind === 'ai') ctrl.aiStep();
    ctrl.clockAction('timeUp');
    expect(ctrl.mode.kind).toBe('gameOver');
    expect(session.state.winnerTeam).toBe(session.state.players[1]!.team);
    expect(session.log.at(-1)).toEqual({ type: 'timeUp' });
    expect(timeLimitOf(session.state)).toBeNull();
    // The game replays from its actions: the server sees the same end.
    expect(Session.replay(session.setup, session.log).state.winnerTeam).toBe(session.state.winnerTeam);
  });

  it('reads as a race for the timed side and as a clock to outlast for the other', () => {
    const map = timed();
    expect(objectiveLines(map, map.players[0]!.team ?? 1)).toContain(
      'Win before your turns have used 2 minutes of play, or Blue Moon wins (the clock stops on the other turns and while the game is hidden).',
    );
  });
});
