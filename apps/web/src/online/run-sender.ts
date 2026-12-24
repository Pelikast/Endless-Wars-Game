/**
 * Sends the games waiting on the device to their leaderboards, one at a time: registers those played without
 * the server, submits them, and keeps every one the server has not given a final answer to.
 */
import { OnlineError, type OnlineService, type RunResult, type MissionRunResult } from '@awm/online';
import type { WaitingRun } from './run-entry.js';
import type { RunStore } from './waiting-runs.js';

/** What happens to a game being sent, for the screen that shows it. */
export type RunNews =
  | { kind: 'sending' }
  | { kind: 'checking'; done: number; total: number }
  /** Verified and ranked; `place`: the player's place on the board, when among the first. */
  | { kind: 'verified'; place: number | null }
  /** The server's final answer is not a ranking (`unverified`: the rules changed since the game). */
  | { kind: 'refused'; reason: string }
  | { kind: 'failed'; error: unknown }
  /** Still on the device: until a sign-in, until a later try, or while a long replay goes on. */
  | { kind: 'kept'; why: 'signedOut' | 'later' | 'pending' };

type Report = (news: RunNews) => void;

export interface SenderEnv {
  service(): Pick<OnlineService, 'user' | 'startDeviceRun' | 'startDeviceMissionRun' | 'submitRun' | 'submitMissionRun'>;
  store: RunStore;
  /** The browser believes the network is there (`navigator.onLine`). */
  online(): boolean;
  /** Runs `f` unless another tab is sending (the same game must not be sent twice at once). */
  exclusive?(f: () => Promise<void>): Promise<void>;
}

/** Sends the server could not finish before a game is no longer sent on its own. */
export const MAX_TRIES = 6;

/**
 * What a failed send means: `stop` (nothing can be sent now, all stays), `retry` (this game later),
 * `register` (the run handed out is gone: register the game as the device played it), `drop` (refused for good).
 */
function fateOf(e: unknown, run: WaitingRun): 'stop' | 'retry' | 'register' | 'drop' {
  if (!(e instanceof OnlineError)) return 'retry';
  switch (e.code) {
    case 'network':
    case 'signedOut':
      return 'stop';
    case 'server':
      return 'retry';
    case 'notFound':
      if (run.handed) return 'register';
      // A mission is never "not found" when registered: a server that does not know device games yet.
      return run.kind === 'mission' && !run.runId ? 'retry' : 'drop';
    case 'invalid':
      if (e.reason === 'tooMany' || e.reason === 'serverOlder') return 'stop';
      return e.reason === 'checkpoint' ? 'retry' : 'drop';
    default:
      return 'drop';
  }
}

export class RunSender {
  private running: Promise<void> | null = null;
  /** Asked again while a pass was under way. */
  private again = false;
  private watchers = new Map<string, Report>();

  constructor(private env: SenderEnv) {}

  /** Sends what can be sent now; asked while already sending, one more pass follows. */
  flush(): Promise<void> {
    this.again = true;
    this.running ??= this.run();
    return this.running;
  }

  /** `flush`, telling `report` what becomes of the game `key`: in the end a result, or that it stays on the device. */
  async send(key: string, report: Report): Promise<void> {
    let answered = false;
    this.watchers.set(key, (news) => {
      answered ||= news.kind === 'verified' || news.kind === 'refused' || news.kind === 'failed' || news.kind === 'kept';
      report(news);
    });
    await this.flush();
    this.watchers.delete(key);
    if (answered) return;
    const user = this.env.service().user()?.id;
    const owner = (await this.env.store.all()).find((r) => r.key === key)?.user;
    report({ kind: 'kept', why: user && (owner ?? user) === user ? 'later' : 'signedOut' });
  }

  private async run(): Promise<void> {
    try {
      while (this.again) {
        this.again = false;
        const pass = () => this.pass();
        await (this.env.exclusive ? this.env.exclusive(pass) : pass());
      }
    } catch (e) {
      // Not expected (a send's failures are handled): the games stay for the next trigger.
      console.error('waiting games not sent', e);
    } finally {
      this.running = null;
    }
  }

  /** Every waiting game of the signed-in player, or of nobody yet. */
  private async pass(): Promise<void> {
    const user = this.env.service().user()?.id;
    if (!user || !this.env.online()) return;
    // The game whose end window is on screen goes first: its player waits for the answer.
    const watched = (r: WaitingRun) => Number(this.watchers.has(r.key));
    const waiting = (await this.env.store.all()).sort((a, b) => watched(b) - watched(a));
    for (const run of waiting) {
      if ((run.user ?? user) !== user || run.tries >= MAX_TRIES) continue;
      // Signed out, or in as someone else, since the pass began.
      if (this.env.service().user()?.id !== user) return;
      if (!(await this.deliver(run, user))) return;
    }
  }

  /** One game to its board; false when nothing more can be sent now. */
  private async deliver(entry: WaitingRun, user: string): Promise<boolean> {
    const tell: Report = (news) => this.watchers.get(entry.key)?.(news);
    let run = entry;
    const keep = async (patch: Partial<Pick<WaitingRun, 'user' | 'runId' | 'handed' | 'tries'>>) => {
      run = { ...run, ...patch };
      await this.env.store.update(run);
    };
    try {
      // The first to send it owns it, before the request: an answer lost on the way must not let another account register it.
      if (!run.user) await keep({ user });
      tell({ kind: 'sending' });
      if (!run.runId) await keep({ runId: await this.register(run) });
      const answer = await this.submit(run, tell);
      if (!answer.ok && answer.reason === 'pending') {
        await keep({ tries: run.tries + 1 });
        tell({ kind: 'kept', why: 'pending' });
        return true;
      }
      await this.env.store.remove(run.key);
      tell(answer.ok ? { kind: 'verified', place: 'rank' in answer ? answer.rank : answer.position } : { kind: 'refused', reason: answer.reason });
      return true;
    } catch (e) {
      const fate = fateOf(e, run);
      if (fate === 'stop') return false;
      if (fate === 'register') {
        await keep({ runId: null, handed: false });
        return this.deliver(run, user);
      }
      if (fate === 'retry') {
        await keep({ tries: run.tries + 1 });
        return true;
      }
      await this.env.store.remove(run.key);
      tell({ kind: 'failed', error: e });
      return true;
    }
  }

  /** Registers a game the server handed no run: the same key gives the same run again. */
  private async register(run: WaitingRun): Promise<string> {
    const service = this.env.service();
    const { key, level, seed, aiRevision, fixBugs, playedAt } = run;
    const game = { key, level, seed, aiRevision, ...(fixBugs ? { fixBugs } : {}), playedAt };
    if (run.kind === 'mission') return (await service.startDeviceMissionRun({ ...game, missionId: run.mission.id })).runId;
    return (await service.startDeviceRun({ ...game, mapId: run.mapId, version: run.version })).runId;
  }

  private submit(run: WaitingRun, tell: Report): Promise<RunResult | MissionRunResult> {
    const service = this.env.service();
    const { cos, tagCos, actions, timeMs, rules, claim } = run;
    const sub = { runId: run.runId ?? '', cos, ...(tagCos ? { tagCos } : {}), actions, timeMs, rules, claim };
    const progress = (done: number, total: number) => tell({ kind: 'checking', done, total });
    return run.kind === 'mission' ? service.submitMissionRun({ ...sub, mission: run.mission }, progress) : service.submitRun(sub, progress);
  }
}
