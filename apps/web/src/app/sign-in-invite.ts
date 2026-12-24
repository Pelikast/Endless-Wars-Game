/** Whether a game that has just ended invites its player to sign in, and the choice to be asked no more. */
import { online, type RankedGame } from '../online/client.js';
import { missionBoard } from '../online/mission-runs.js';
import type { GameSetup } from '../game/session.js';
import { loadMissions } from '../rom/store.js';
import { localJson } from '../storage.js';
import { inviteDue } from '../ui/sign-in-invite.js';
import { waitingScores } from './run-queue.js';

/** A new key (ENGINEERING § 2). */
const choice = localJson<'dismissed'>('awm-signin-invite');

export const dismissInvite = (): void => choice.save('dismissed');

/** A mission of the player's ROMs with a setup that counts, or a community map played ranked. */
async function hasBoard(setup: GameSetup, ranked: RankedGame | null): Promise<boolean> {
  if (ranked) return true;
  const mission = (await loadMissions()).find((m) => m.id === setup.mapId);
  return !!mission && missionBoard(setup, mission) !== null;
}

/**
 * The invitation of the end window: how many games wait on this device; null when there is none to show.
 * Asked once a won game is on its way (`keepAndSend`), which the count then includes.
 */
export async function inviteFor(setup: GameSetup, ranked: RankedGame | null): Promise<number | null> {
  const facts = { signedIn: !!online().user(), online: navigator.onLine !== false, dismissed: choice.load() === 'dismissed' };
  if (!inviteDue({ ...facts, board: true }) || !(await hasBoard(setup, ranked))) return null;
  return waitingScores();
}
