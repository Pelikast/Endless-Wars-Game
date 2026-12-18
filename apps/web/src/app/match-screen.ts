import type { GameId } from '@awm/engine';
import type { DeviceCheckpoint } from '@awm/online';
import type { Controller } from '../game/controller.js';
import { DeviceSession } from '../game/device-session.js';
import { MatchSession, pollDelay } from '../game/match-session.js';
import { isOnlineBattle } from '../game/online-battle.js';
import { online } from '../online/client.js';
import { matches } from '../online/matches.js';
import { keepSeenView, seenView } from '../online/seen-views.js';
import { onWorkerMessage } from './notifications.js';

/**
 * An online battle on the game screen (docs/MATCHES.md § 8): the seat's session on its head view, and
 * the polling that brings the other seats' steps while their turn is on, at once when a notice of the
 * battle reaches the service worker. The game screen presents them at the computer's pace (`remoteStep`).
 */

/**
 * The battle's session for this device's seat (`OnlineError` when it cannot be read). It starts from
 * the view this device last presented when it has one, so the steps since (the opponents' turn) are
 * presented as they would have been live; else from the head view.
 */
export async function loadBattle(id: string, base: GameId): Promise<MatchSession> {
  const service = matches();
  const user = online().user()?.id;
  const seen = user ? await seenView(id, user) : null;
  const { view, steps } = await service.view(id, seen?.seq);
  const game = view.map?.rules.base ?? base;
  if (seen && seen.seat === view.seat && seen.seq < view.seq) {
    try {
      const session = new MatchSession(id, { ...seen, map: view.map }, game, service);
      session.receive(view, steps);
      return session;
    } catch (e) {
      // A view this device kept that no longer reads (an older format): the head view, as without one.
      console.warn('Seen battle view not used', e);
    }
  }
  return new MatchSession(id, view, game, service);
}

/** Keeps what the screen presented of the battle, to replay what comes after when it is opened again. */
function keepPresented(session: MatchSession): void {
  const user = online().user()?.id;
  if (user) void keepSeenView(session.id, user, session.presented);
}

/**
 * Asks the server what the other seats played, every 10 s and every 60 s once nothing came for 5
 * minutes, only while the page shows (at once when it shows again, or when a notice of this battle
 * came). What the screen presented is kept when the page hides and when it stops (a server battle's
 * view here; a battle between devices hands its checkpoint to `onKeep`, the caller's storage). Returns what stops it.
 */
export function watchBattle(ctrl: Controller, onKeep?: (checkpoint: DeviceCheckpoint) => void): () => void {
  const session = ctrl.session;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let news = Date.now();
  let stopped = false;
  // One request at a time: two answers at once would queue the same steps twice.
  let asking = false;
  const schedule = () => {
    clearTimeout(timer);
    if (!stopped && !document.hidden) timer = setTimeout(() => void poll(), pollDelay(Date.now() - news));
  };
  const keep = () => {
    if (session instanceof MatchSession) keepPresented(session);
    else if (session instanceof DeviceSession) onKeep?.(session.checkpoint());
  };
  const poll = async () => {
    if (asking) return;
    asking = true;
    const before = isOnlineBattle(session) ? session.seq : 0;
    try {
      await ctrl.refresh();
      if (isOnlineBattle(session) && (session.waiting || session.seq !== before)) news = Date.now();
    } catch {
      // Offline or the server busy: the view stays as it is, and the next poll asks again.
    }
    asking = false;
    schedule();
  };
  const visible = () => {
    if (document.hidden) {
      // The page may not come back (a phone closes it): what was presented is kept now.
      keep();
      return clearTimeout(timer);
    }
    news = Date.now();
    void poll();
  };
  document.addEventListener('visibilitychange', visible);
  const unlisten = onWorkerMessage((m) => {
    if (m.type !== 'awm-push' || !isOnlineBattle(session) || m.match !== session.id) return;
    news = Date.now();
    void poll();
  });
  schedule();
  return () => {
    keep();
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', visible);
    unlisten();
  };
}
