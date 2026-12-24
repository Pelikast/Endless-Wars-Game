/** The end window's invitation to sign in, for a player whose game has a leaderboard: when it is due, and its lines. */
import { t } from '../i18n/index.js';
import { esc } from './dom.js';

export interface InviteFacts {
  /** The game counts for a leaderboard. */
  board: boolean;
  signedIn: boolean;
  /** The browser believes the network is there (signing in needs it). */
  online: boolean;
  /** The player chose "Do not ask again". */
  dismissed: boolean;
}

export const inviteDue = (f: InviteFacts): boolean => f.board && !f.signedIn && f.online && !f.dismissed;

/** `waiting`: the games this device keeps for their leaderboards, not said when there is none. */
export function inviteHtml(waiting: number): string {
  const count = waiting > 0 ? `<p class="ew-dim">${esc(t('online.inviteWaiting', { n: waiting }))}</p>` : '';
  return `<div class="ew-invite"><p>${esc(t('online.inviteAsk'))}</p>${count}
      <div class="ew-invitebtns"><button class="ew-btn" data-cmd="inviteSignIn">${esc(t('online.signIn'))}</button><button class="ew-quiet" data-cmd="inviteDismiss">${esc(t('online.inviteDismiss'))}</button></div>
    </div>`;
}
