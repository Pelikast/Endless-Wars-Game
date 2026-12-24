/** Small games the tests of the leaderboards win: a mission, its versus variant and the computer playing both sides. */
import { nextAiAction } from '@awm/ai';
import type { Action } from '@awm/engine';
import { playAction, startGame, tallyBattle, type GameSetup, type RunClaim } from '@awm/online';
import type { RomMission } from '@awm/rom';

/** A small ranked mission: two tanks against an infantry, Olaf for the computer, the player's CO to pick. */
export const mission: RomMission = {
  id: 'aw2:140',
  game: 'aw2',
  group: 'campaign',
  index: 140,
  name: 'Mission',
  hard: false,
  map: {
    formatVersion: 1,
    name: 'Mission',
    width: 5,
    height: 5,
    tiles: Array.from({ length: 25 }, (_, i) => (i === 0 ? { terrain: 'hq' as const, owner: 0 } : i === 24 ? { terrain: 'hq' as const, owner: 1 } : { terrain: 'plain' as const })),
    units: [
      { type: 'tank', owner: 0, x: 0, y: 1 },
      { type: 'tank', owner: 0, x: 1, y: 0 },
      { type: 'infantry', owner: 1, x: 4, y: 3 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon', co: 'aw2:olaf' }],
    rules: { base: 'aw2' },
  },
  coChoice: [0],
  structures: [],
  issues: [],
  playable: true,
  rank: { par: 5 },
  reader: 19,
};

/** The same map as a versus map: no score, and the player's CO left to the default. */
export const versus: RomMission = (() => {
  const { rank: _rank, ...rest } = mission;
  return { ...rest, id: 'aw2:200', group: 'versus', coChoice: [] };
})();

/** Plays `setup` to the first army's victory, the computer choosing its moves too. */
export function playToWin(setup: GameSetup) {
  let { rules, state } = startGame(setup);
  const actions: Action[] = [];
  for (let n = 0; n < 1000 && state.winnerTeam === null; n++) {
    const computer = setup.ai?.[state.current];
    const r = playAction(state, rules, nextAiAction(state, rules, computer ? setup.aiLevel?.[state.current] ?? 'normal' : 'hard'));
    state = r.state;
    actions.push(r.action);
  }
  if (state.winnerTeam !== 0) throw new Error('the first army did not win');
  return { actions, state };
}

/** What the device claims of such a game (no score: the tests of the queue do not need one). */
export function winClaim(setup: GameSetup, actions: readonly Action[]): RunClaim {
  const { rules, state } = startGame(setup);
  let after = state;
  for (const a of actions) after = playAction(after, rules, a).state;
  return { days: after.day, unitsLost: tallyBattle(setup, actions).lost[0] ?? 0 };
}
