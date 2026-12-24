/**
 * The app's queue of games waiting for their leaderboards: a won game is kept on the device, then sent; what
 * still waits goes at start, at each sign-in and when the network returns, with the records of before 0.4.0.
 */
import type { Action, GameState } from '@awm/engine';
import type { GameSetup } from '../game/session.js';
import { online, type RankedGame } from '../online/client.js';
import { mapWaitingRun } from '../online/map-runs.js';
import { forgetTicket } from '../online/mission-runs.js';
import { sendOldRecords } from '../online/old-records.js';
import type { WaitingRun } from '../online/run-entry.js';
import { MAX_TRIES, RunSender } from '../online/run-sender.js';
import { runStore, type RunStore } from '../online/waiting-runs.js';
import { loadRecords } from '../records.js';
import { runNewsText } from '../ui/online/run-news.js';
import { onlineErrorText, rejectedText } from '../ui/online/text.js';
import { t } from '../i18n/index.js';

let queue: { store: RunStore; sender: RunSender } | null = null;
/** The last won game being written to the queue. */
let keeping: Promise<void> = Promise.resolve();

/** Runs `f` while no other tab of the game is sending (Web Locks, where the browser has them). */
async function exclusive(f: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return f();
  await navigator.locks.request('awm-runs', { ifAvailable: true }, async (lock) => {
    if (lock) await f();
  });
}

function runQueue() {
  if (!queue) {
    const store = runStore();
    queue = { store, sender: new RunSender({ service: online, store, online: () => navigator.onLine !== false, exclusive }) };
  }
  return queue;
}

function sendWaiting(): void {
  void runQueue().sender.flush();
  void sendOldRecords(online(), loadRecords());
}

/** Starts the queue (once, at boot). */
export function startRunQueue(): void {
  online().onUserChange(sendWaiting);
  window.addEventListener('online', sendWaiting);
  sendWaiting();
}

/** Keeps a won game on the device, then sends it; `report` gets the lines the end window shows. */
export async function keepAndSend(run: WaitingRun, report: (text: string) => void): Promise<void> {
  const { store, sender } = runQueue();
  keeping = store.add(run);
  await keeping;
  // Only now may the ticket go: the entry holds its run.
  if (run.kind === 'mission' && run.runId) forgetTicket(run.runId);
  await sender.send(run.key, (news) => report(runNewsText(news)));
}

/** How many games wait on this device, one won just now included; those no longer sent on their own are not said to wait. */
export async function waitingScores(): Promise<number> {
  await keeping;
  return (await runQueue().store.all()).filter((r) => r.tries < MAX_TRIES).length;
}

/** A lost game counts for no leaderboard: nothing is kept, a server's run is only told its end. */
async function sendDefeat(setup: GameSetup, log: readonly Action[], ranked: RankedGame, report: (text: string) => void): Promise<void> {
  if (ranked.device || (ranked.user && ranked.user !== online().user()?.id)) return;
  report(t('online.submitting'));
  try {
    const sub = { runId: ranked.ticket.runId, cos: setup.cos, ...(setup.tagCos ? { tagCos: setup.tagCos } : {}), actions: [...log], timeMs: Date.now() - ranked.startedAt };
    const res = await online().submitRun({ ...sub, rules: setup.rulesRevision ?? 0 });
    report(res.ok ? t('online.checked') : rejectedText(res.reason));
  } catch (e) {
    report(onlineErrorText(e));
  }
}

/** A ranked game on a community map has ended. */
export function finishMapRun(setup: GameSetup, log: readonly Action[], state: GameState, ranked: RankedGame, report: (text: string) => void): Promise<void> {
  const run = mapWaitingRun(setup, log, state, ranked, new Date());
  return run ? keepAndSend(run, report) : sendDefeat(setup, log, ranked, report);
}
