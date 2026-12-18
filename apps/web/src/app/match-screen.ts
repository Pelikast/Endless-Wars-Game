import type { GameId, MapDef } from '@awm/engine';
import type { DeviceCheckpoint, DevicesLog, MatchService, MatchSummary } from '@awm/online';
import type { Controller } from '../game/controller.js';
import { BattleRefusal, deviceMapFor, refusalFor } from '../game/device-map.js';
import { DeviceSession } from '../game/device-session.js';
import { MatchSession, pollDelay } from '../game/match-session.js';
import { isOnlineBattle } from '../game/online-battle.js';
import { online } from '../online/client.js';
import { keepCheckpoint, keptCheckpoint } from '../online/device-checkpoints.js';
import { matches } from '../online/matches.js';
import { keepSeenView, seenView } from '../online/seen-views.js';
import { loadMissions } from '../rom/store.js';
import { onWorkerMessage } from './notifications.js';

/**
 * An online battle on the game screen (docs/MATCHES.md § 8): the seat's session on its head view, and
 * the polling that brings the other seats' steps while their turn is on, at once when a notice of the
 * battle reaches the service worker. The game screen presents them at the computer's pace (`remoteStep`).
 */

/** The session of an online battle on the game screen, by who referees it. */
export type BattleSession = MatchSession | DeviceSession;

/**
 * The battle's session for this device's seat (`OnlineError` when it cannot be read, `BattleRefusal`
 * when this device cannot play it). `known` is the battle as the Battles list shows it: a battle between
 * devices is told by its kind. It starts from the view (or checkpoint) this device last presented when it
 * has one, so the steps since (the opponents' turn) are presented as they would have been live; else from the head.
 */
export async function loadBattle(id: string, base: GameId, known?: MatchSummary): Promise<BattleSession> {
  return known?.kind === 'devices' ? loadDeviceBattle(id) : loadRefereedBattle(id, base);
}

async function loadRefereedBattle(id: string, base: GameId): Promise<MatchSession> {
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

/**
 * A battle between devices (docs/MATCHES.md § 13): the log, replayed on the map this device rebuilds
 * for it. A checkpoint kept here for the same seat only shortens the replay: one the game cannot
 * start from, or after which the log no longer checks (another format), is dropped for the whole log.
 */
async function loadDeviceBattle(id: string): Promise<DeviceSession> {
  const service = matches();
  const user = online().user()?.id;
  const kept = user ? await keptCheckpoint(id, user) : null;
  const log = await service.devicesLog(id, kept?.checkpoint.seq);
  if (!log.progress) throw new BattleRefusal('match.device.notStarted');
  const seat = log.seats.findIndex((s) => !!user && s?.user === user);
  if (seat < 0) throw new BattleRefusal('match.device.cannot');
  const found = await deviceMapFor(log.setup, 'rom' in log.setup.source ? await loadMissions() : []);
  if ('reason' in found) {
    // For debugging only: the player is told what to do about it (`BattleRefusal`).
    console.warn(`Battle ${id} cannot be played on this device: ${found.reason}`);
    throw refusalFor(log.setup, found.reason);
  }
  const from = kept && kept.seat === seat && kept.checkpoint.seq <= log.seq ? kept.checkpoint : undefined;
  if (from) {
    const session = startFrom(id, log, found.map, seat, service, from);
    if (session && !session.broken) return session;
    console.warn('Kept battle checkpoint not used');
  }
  // The whole log: what was asked for was only the entries after the checkpoint.
  return new DeviceSession(id, kept ? await service.devicesLog(id) : log, found.map, seat, service);
}

/** The session from a kept checkpoint, or null when the game cannot start from it. */
function startFrom(id: string, log: DevicesLog, map: MapDef, seat: number, service: MatchService, from: DeviceCheckpoint): DeviceSession | null {
  try {
    return new DeviceSession(id, log, map, seat, service, from);
  } catch {
    // A checkpoint of an older format: the whole log decides.
    return null;
  }
}

/** Keeps the position a battle between devices presented whole, to replay only what comes after when it is opened again. */
function keepPosition(session: DeviceSession): void {
  const user = online().user()?.id;
  if (user) void keepCheckpoint(session.id, user, session.seat, session.checkpoint());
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
 * view here; a battle between devices its checkpoint). Returns what stops it.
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
  const keep = () => {
    if (session instanceof MatchSession) keepPresented(session);
    else if (session instanceof DeviceSession) keepPosition(session);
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
