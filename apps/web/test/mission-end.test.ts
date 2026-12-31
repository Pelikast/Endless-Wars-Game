import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { finishMission } from '../src/app/mission-end.js';
import { draftFor, gameSetup } from '../src/game/setup-draft.js';
import { Session } from '../src/game/session.js';
import { keepRecord } from '../src/records.js';
import { mission, playToWin } from './won-games.js';

vi.mock('../src/rom/store.js', async () => ({ loadMissions: async () => [(await import('./won-games.js')).mission] }));
// The page's elements and the account's saves: no DOM here, and nothing of them matters to the result.
vi.mock('../src/app/context.js', () => ({ app: { screens: { game: null } } }));
vi.mock('../src/app/cloud-saves.js', () => ({ recordsSaved: () => {} }));

let items: Record<string, string>;
beforeEach(() => {
  items = {};
  vi.stubGlobal('localStorage', { getItem: (k: string) => items[k] ?? null, setItem: (k: string, v: string) => void (items[k] = v), removeItem: (k: string) => void delete items[k] });
});
afterEach(() => vi.unstubAllGlobals());

/** A won game of the mission with the luck lock off: it counts for no leaderboard. */
function customisedWin(): Session {
  const draft = draftFor(mission.id, mission.map, { base: mission.game, levels: ['normal', 'normal'] });
  const setup = { ...gameSetup(draft, 1), luckLockOff: true };
  return Session.replay(setup, playToWin(setup).actions);
}

describe('the result of a customised mission', () => {
  it('claims no record when the mission has none, and shows the kept one otherwise', async () => {
    const session = customisedWin();
    const first = await finishMission(session, 0, new Date(1000));
    expect(first).toMatchObject({ record: null, best: false });
    const kept = { ...first!.result, rank: 'C' as const, score: 1, speed: 1, power: 0, technique: 0, at: '2026-12-01T00:00:00.000Z' };
    keepRecord(mission.id, kept);
    expect((await finishMission(session, 0, new Date(2000)))!.record).toEqual(kept);
  });
});
