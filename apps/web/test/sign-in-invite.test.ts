import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RULES_REVISION } from '@awm/online';
import { keepAndSend, waitingScores } from '../src/app/run-queue.js';
import { dismissInvite, inviteFor } from '../src/app/sign-in-invite.js';
import { draftFor, gameSetup } from '../src/game/setup-draft.js';
import type { GameSetup } from '../src/game/session.js';
import { setLanguage, t } from '../src/i18n/index.js';
import { online, type RankedGame } from '../src/online/client.js';
import { missionWaitingRun, rankedMissionSetup } from '../src/online/mission-runs.js';
import { gameEndHtml, type GameEnd } from '../src/ui/mission-result.js';
import { inviteDue, inviteHtml } from '../src/ui/sign-in-invite.js';
import { mission, playToWin, winClaim } from './won-games.js';

vi.mock('../src/rom/store.js', async () => ({ loadMissions: async () => [(await import('./won-games.js')).mission] }));

// The window's pixel frames are drawn on a canvas: no DOM here.
vi.mock('../src/ui/game/scale.js', () => ({ gameStyle: () => '' }));
setLanguage('en');

let items: Record<string, string>;
let network: boolean;
beforeEach(() => {
  items = {};
  network = true;
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal('localStorage', { getItem: (k: string) => items[k] ?? null, setItem: (k: string, v: string) => void (items[k] = v), removeItem: (k: string) => void delete items[k] });
  vi.stubGlobal('navigator', { get onLine() { return network; } });
});
afterEach(async () => {
  await online().signOut();
  vi.unstubAllGlobals();
});

const setup = async (): Promise<GameSetup> => {
  const draft = draftFor(mission.id, mission.map, { base: mission.game, levels: ['normal', 'normal'] });
  return { ...(await rankedMissionSetup(gameSetup(draft, 1), mission)), rulesRevision: RULES_REVISION };
};
/** Only its presence matters: a game on a community map played for its leaderboard. */
const ranked = {} as RankedGame;

describe('the invitation to sign in', () => {
  it('is due only with a board, signed out, online and not turned down', () => {
    const due = { board: true, signedIn: false, online: true, dismissed: false };
    expect(inviteDue(due)).toBe(true);
    for (const patch of [{ board: false }, { signedIn: true }, { online: false }, { dismissed: true }]) expect(inviteDue({ ...due, ...patch }), JSON.stringify(patch)).toBe(false);
  });

  it('follows a mission or a ranked map, not another game nor a changed mission', async () => {
    const own = await setup();
    expect(await inviteFor(own, null)).toBe(0);
    expect(await inviteFor({ ...own, mapId: 'island' }, null)).toBeNull();
    expect(await inviteFor({ ...own, luckLockOff: true }, null)).toBeNull();
    expect(await inviteFor({ ...own, mapId: 'online:m1' }, ranked)).toBe(0);
  });

  it('is not shown signed in, offline, or once turned down', async () => {
    const own = await setup();
    await online().verifyCode('ann@example.com', '1');
    expect(await inviteFor(own, null)).toBeNull();
    await online().signOut();
    network = false;
    expect(await inviteFor(own, null)).toBeNull();
    network = true;
    dismissInvite();
    expect(items['awm-signin-invite']).toBe('"dismissed"');
    expect(await inviteFor(own, null)).toBeNull();
  });

  it('counts the game just won, asked while it is still being kept', async () => {
    const own = await setup();
    const { actions } = playToWin(own);
    const run = missionWaitingRun(own, actions, mission, { timeMs: 1000, at: new Date(), claim: winClaim(own, actions) }, null)!;
    expect(await waitingScores()).toBe(0);
    const sent = keepAndSend(run, () => {});
    expect(await inviteFor(own, null)).toBe(1);
    await sent;
  });
});

describe('the result window with the invitation', () => {
  const end: GameEnd = { title: 'Victory', winner: null, color: '#f00', days: 3, challenge: null, mission: null, status: null, lost: false, next: true, again: true, invite: 3 };

  it('takes the place of the line saying the score is kept, keeps any other', () => {
    const kept = t('online.keptSignedOut');
    expect(gameEndHtml({ ...end, status: kept })).not.toContain(kept);
    expect(gameEndHtml({ ...end, status: kept, invite: null })).toContain(kept);
    expect(gameEndHtml({ ...end, status: 'Other news' })).toContain('Other news');
    expect(gameEndHtml({ ...end, invite: null })).not.toContain('data-cmd="invite');
  });

  it('has both buttons and counts in the singular and the plural, not at zero', () => {
    const html = gameEndHtml(end);
    expect(html).toContain('data-cmd="inviteSignIn"');
    expect(html).toContain('data-cmd="inviteDismiss"');
    expect(html).toContain('3 scores wait on this device.');
    expect(inviteHtml(1)).toContain('1 score waits on this device.');
    expect(inviteHtml(0)).not.toContain('on this device');
  });
});
