import type { GameId } from '@awm/engine';
import type { Controller } from '../game/controller.js';
import { MatchSession, pollDelay } from '../game/match-session.js';
import { matches } from '../online/matches.js';
import { onWorkerMessage } from './notifications.js';

/**
 * An online battle on the game screen (docs/MATCHES.md § 8): the seat's session on its head view, and
 * the polling that brings the other seats' steps while their turn is on, at once when a notice of the
 * battle reaches the service worker. The game screen presents them at the computer's pace (`remoteStep`).
 */

/** The battle's session for this device's seat (`OnlineError` when it cannot be read). */
export async function loadBattle(id: string, base: GameId): Promise<MatchSession> {
  const service = matches();
  const { view } = await service.view(id);
  return new MatchSession(id, view, view.map?.rules.base ?? base, service);
}

/**
 * Asks the server what the other seats played, every 10 s and every 60 s once nothing came for 5
 * minutes, only while the page shows (at once when it shows again, or when a notice of this battle
 * came). Returns what stops it.
 */
export function watchBattle(ctrl: Controller): () => void {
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
  const poll = async () => {
    if (asking) return;
    asking = true;
    const before = session instanceof MatchSession ? session.seq : 0;
    try {
      await ctrl.refresh();
      if (session instanceof MatchSession && (session.waiting || session.seq !== before)) news = Date.now();
    } catch {
      // Offline or the server busy: the view stays as it is, and the next poll asks again.
    }
    asking = false;
    schedule();
  };
  const visible = () => {
    if (document.hidden) return clearTimeout(timer);
    news = Date.now();
    void poll();
  };
  document.addEventListener('visibilitychange', visible);
  const unlisten = onWorkerMessage((m) => {
    if (m.type !== 'awm-push' || !(session instanceof MatchSession) || m.match !== session.id) return;
    news = Date.now();
    void poll();
  });
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', visible);
    unlisten();
  };
}
