import { formatCode, OnlineError, type MatchService, type MatchSummary, type OnlineService } from '@awm/online';
import type { RomMission } from '@awm/rom';
import type { SceneSource } from '../../brand/title-scene.js';
import { t } from '../../i18n/index.js';
import type { DeepLink } from '../boot.js';
import { esc } from '../dom.js';
import type { Hint } from '../page.js';
import { PickScreen, type ScreenHooks } from '../setup/pick-screen.js';
import { FormWindow, type FormSpec } from '../widgets/form.js';
import type { ListRow } from '../widgets/list.js';
import type { Box } from '../widgets/parts.js';
import { alreadyGone, battleFactsHtml, battleLine, chooseMap, endedSpec, inviteSpec, joinCos, joinErrorText, joinSpec, matchTitle, namedMissions, newBattleSpec, newDraft, shareText, stepDraft, waitingSpec, withdrawalOf, withdrawQuestion, type BattleDraft, type BattleMap, type BattleMapSources, type JoinDraft } from './battle-windows.js';
import { battleRequest, makeBattle } from './battle-request.js';
import { checkJoin } from './join-check.js';
import { MapChooser, type ChooserSources } from './map-chooser.js';
import { seatsSpec, stepSeats } from './seats-window.js';
import { onlineErrorText } from './text.js';
import { signInSpec, stepIn } from './windows.js';

export interface BattlesHooks extends ScreenHooks {
  /** The maps of this device a battle may be made on: the player's own, and the demo maps. */
  maps(): Promise<BattleMapSources>;
  /** The missions of the ROMs the player imported (their maps can be chosen, and played online). */
  missions(): Promise<RomMission[]>;
  armyColor(army: string): number;
  /** Opens a battle on the game screen (rejects when it cannot be read, or this device cannot play it); `known`: the battle as listed (its kind). */
  open(id: string, known?: MatchSummary): Promise<void>;
  /** The battle link the page was opened with, still to answer; `dropLink` once answered. */
  link(): DeepLink | null;
  dropLink(): void;
  /** The invitation code of a battle made on this device (`keepInvite` keeps it). */
  inviteOf(id: string): string | null;
  keepInvite(id: string, code: string | null): void;
  privacy(): void;
}

type Tab = 'turn' | 'waiting' | 'finished';
const TABS: Tab[] = ['turn', 'waiting', 'finished'];

type Entry = { kind: 'new' | 'joinCode' | 'signIn' | 'none' } | { kind: 'match'; match: MatchSummary };

/** The window over the list; signing in leads on to `then` (a link's window, a new battle). */
type Win =
  | { kind: 'new'; draft: BattleDraft }
  /** The Armies window over a New battle's draft. */
  | { kind: 'seats'; draft: BattleDraft; map: BattleMap }
  | { kind: 'ended'; match: MatchSummary }
  | { kind: 'invite'; code: string }
  /** A battle that has not started, opened from the list (`code`: its invitation, when this device holds it). */
  | { kind: 'waiting'; match: MatchSummary; code: string | null }
  | { kind: 'join'; draft: JoinDraft }
  | { kind: 'signin'; then: Win | null };

const tabOf = (m: MatchSummary): Tab => (m.status === 'ended' ? 'finished' : m.yourTurn ? 'turn' : 'waiting');

/**
 * The player's online battles (docs/MATCHES.md § 1), a tab of the online screen: those where it is
 * their turn, those waiting (for players or for the others' turns), and the finished ones; New
 * battle, the invitation and its code, Join (the code typed, an old invitation link opens it filled
 * in), and signing in when needed (the link waits through it). A on a battle opens it on the game screen.
 */
export class BattlesScreen extends PickScreen {
  private tab: Tab = 'turn';
  private battles: MatchSummary[] | null = null;
  /** The names of this device's ROM missions, for the ROM battles listed (the server keeps no ROM text); empty until a ROM battle is listed. */
  private missionNames: ReadonlyMap<string, string> = new Map();
  private win: Win | null = null;
  /** The "Choose the map" step: it takes the list over while the New battle window waits (`win` keeps its draft). */
  private chooser: MapChooser | null = null;
  /** What the chooser reads, loaded with the New battle window. */
  private sources: ChooserSources | null = null;
  /** The list's cursor before the chooser took it over. */
  private parkedIndex = 0;
  private form: FormWindow | null = null;
  private status = '';
  private busy = false;
  /** A battle tapped while the list was reading: opened once the read ends. */
  private queued: string | null = null;
  private email = '';
  private codeSent = false;
  private unsubscribe: () => void;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private service: MatchService,
    private account: OnlineService,
    private battleHooks: BattlesHooks,
  ) {
    super(root, platform, source, 'ew-online ew-battles', battleHooks);
    this.unsubscribe = account.onUserChange(() => this.render());
    this.refresh(0);
    this.begin();
    void this.load().then(() => this.followLink());
  }

  override destroy(): void {
    this.unsubscribe();
    super.destroy();
  }

  render(): void {
    if (this.gone) return;
    if (this.form) this.form.update(this.spec());
    else this.refresh(this.list.index);
  }

  /** Reads the player's battles again (none when signed out). */
  load(): Promise<void> {
    return this.run(async () => {
      if (this.account.user()) await this.listBattles();
      else this.battles = null;
      // A battle that started no longer needs its invitation on this device.
      for (const m of this.battles ?? []) if (m.status !== 'open') this.battleHooks.keepInvite(m.id, null);
    });
  }

  /** Reads the battles and keeps the mission names in step: the ROMs are read only when a listed battle's mission has no name yet. */
  private async listBattles(): Promise<void> {
    const battles = await this.service.list();
    this.missionNames = await namedMissions(battles, this.missionNames, () => this.battleHooks.missions());
    this.battles = battles;
  }

  /** The link the page was opened with: the Join window with its code (looked up at once), or the battle opened (signing in first). */
  private followLink(): void {
    const link = this.battleHooks.link();
    if (!link || this.gone) return;
    if (link.kind === 'join') {
      const join: Win = { kind: 'join', draft: { code: link.code, preview: null, co: '' } };
      return this.account.user() ? this.enter(join) : this.show({ kind: 'signin', then: join });
    }
    if (!this.account.user()) return this.show({ kind: 'signin', then: null });
    this.battleHooks.dropLink();
    const known = this.battles?.find((m) => m.id === link.id);
    void this.run(() => this.battleHooks.open(link.id, known));
  }

  private async run(f: () => Promise<void>, errorText: (e: unknown) => string = onlineErrorText): Promise<void> {
    this.busy = true;
    this.status = '';
    this.render();
    try {
      await f();
    } catch (e) {
      this.status = errorText(e);
    }
    this.busy = false;
    this.render();
    const queued = this.queued;
    this.queued = null;
    const at = queued === null || this.gone ? -1 : this.entries().findIndex((e) => e.kind === 'match' && e.match.id === queued);
    if (at >= 0 && !this.win && !this.chooser) this.open(at);
  }

  private statusText(): string {
    return this.busy ? t('online.loading') : this.status;
  }

  // ---- The list.

  private entries(): Entry[] {
    if (!this.account.user()) return [{ kind: 'signIn' }];
    const listed = (this.battles ?? []).filter((m) => tabOf(m) === this.tab).map((match): Entry => ({ kind: 'match', match }));
    const none: Entry[] = this.battles && !listed.length ? [{ kind: 'none' }] : [];
    return [{ kind: 'new' }, { kind: 'joinCode' }, ...listed, ...none];
  }

  protected tabs() {
    if (this.chooser) return this.chooser.tabs();
    const count = (tab: Tab) => (this.battles ?? []).filter((m) => tabOf(m) === tab).length;
    const label = (tab: Tab) => {
      const n = tab === 'turn' ? count(tab) : 0;
      return n ? `${t(`match.tabs.${tab}`)} (${n})` : t(`match.tabs.${tab}`);
    };
    return { tabs: TABS.map((id) => ({ id, label: label(id) })), current: this.tab };
  }

  protected pickTab(id: string): void {
    if (this.chooser) return this.chooser.pickTab(id);
    this.tab = TABS.find((tab) => tab === id) ?? 'turn';
    this.refresh(0);
  }

  protected title(): string {
    if (this.chooser) return this.chooser.title();
    return esc(t('match.title'));
  }

  protected rows(): ListRow[] {
    if (this.chooser) return this.chooser.rows();
    return this.entries().map((e): ListRow => {
      if (e.kind === 'match') return { html: `<span class="ew-name">${esc(matchTitle(e.match, this.missionNames))}</span><span class="ew-count">${esc(battleLine(e.match))}</span>`, cls: 'battlecard' };
      if (e.kind === 'none') return { html: `<span class="ew-name">${esc(t('match.none'))}</span>`, cls: 'off' };
      const label = { new: 'match.new', joinCode: 'match.joinTitle', signIn: 'online.signIn' }[e.kind];
      return { html: `<span class="ew-name ew-action">${esc(t(label))}</span>`, cmd: e.kind };
    });
  }

  protected preview(i: number, box: Box): string {
    if (this.chooser) return this.chooser.preview(i, box);
    const e = this.entries()[i];
    const status = this.statusText();
    const head = status ? `<p class="ew-ptext ew-status" role="status">${esc(status)}</p>` : '';
    const local = this.account.remote ? '' : `<p class="ew-ptext ew-dim">${esc(t('match.localOnly'))}</p>`;
    if (e?.kind === 'match') return head + battleFactsHtml(e.match, this.missionNames);
    if (e?.kind === 'signIn') return `${head}<p class="ew-ptext">${esc(t('match.signInHint'))}</p>${local}`;
    if (e?.kind === 'joinCode') return `${head}<p class="ew-ptext">${esc(t('match.joinAbout'))}</p>${local}`;
    return `${head}<p class="ew-ptext">${esc(t('match.about'))}</p>${local}`;
  }

  protected open(i: number): void {
    if (this.chooser) return this.chooser.open(i);
    const e = this.entries()[i];
    if (!e || e.kind === 'none') return;
    if (this.busy) {
      if (e.kind === 'match') this.queued = e.match.id;
      return;
    }
    this.battleHooks.sound('ui:confirm');
    if (e.kind !== 'match') {
      if (e.kind === 'signIn') this.show({ kind: 'signin', then: null });
      else if (e.kind === 'joinCode') this.show({ kind: 'join', draft: { code: '', preview: null, co: '' } });
      else void this.newBattle();
      return;
    }
    const m = e.match;
    if (m.status === 'ended') return this.show({ kind: 'ended', match: m });
    if (m.status !== 'open') return void this.run(() => this.battleHooks.open(m.id, m));
    this.show({ kind: 'waiting', match: m, code: this.battleHooks.inviteOf(m.id) });
  }

  protected back(): void {
    if (this.chooser) this.chooser.back();
    else this.battleHooks.back();
  }

  protected override hints(): Hint[] {
    return this.chooser?.hints() ?? super.hints();
  }

  protected override side(dir: 1 | -1): void {
    if (!this.chooser?.side(this.list.index)) super.side(dir);
  }

  protected override command(cmd: string): void {
    if (cmd === 'toggle') this.chooser?.toggleHard(this.list.index);
  }

  /** Back (the browser's too) leaves the chooser before the screen. */
  protected override deeper(): boolean {
    return !!this.chooser;
  }

  /** The New battle window, on the player's first own map (else the first demo map). */
  private async newBattle(): Promise<void> {
    const [maps, missions] = await Promise.all([this.battleHooks.maps(), this.battleHooks.missions()]);
    if (this.gone) return;
    this.sources = {
      ...maps,
      missions,
      community: () => this.account.search({ sort: 'top' }),
      fetch: (id) => this.account.get(id),
    };
    this.show({ kind: 'new', draft: newDraft(maps.own[0] ?? maps.demo[0] ?? null) });
  }

  // ---- Choosing the map.

  /** The New battle window steps aside and the list becomes the map chooser; A on a map brings the window back on it. */
  private openChooser(draft: BattleDraft): void {
    const sources = this.sources;
    if (!sources) return;
    const chooser: MapChooser = new MapChooser(
      sources,
      {
        sound: this.battleHooks.sound,
        armyColor: this.battleHooks.armyColor,
        choose: (map) => this.closeChooser(chooseMap(draft, map)),
        cancel: () => this.closeChooser(draft),
        redraw: (index) => {
          if (this.chooser === chooser && !this.gone) this.refresh(index ?? this.list.index);
        },
      },
      draft.map?.rom?.game,
    );
    this.parkedIndex = this.list.index;
    // The window is hidden, not closed: `win` keeps the draft.
    this.form = null;
    super.closeSheet();
    this.chooser = chooser;
    this.refresh(0);
  }

  private closeChooser(draft: BattleDraft): void {
    this.chooser = null;
    this.status = '';
    this.refresh(this.parkedIndex);
    this.show({ kind: 'new', draft });
  }

  // ---- The windows.

  private spec(): FormSpec {
    const win = this.win;
    const status = this.statusText();
    if (win?.kind === 'new') return newBattleSpec(win.draft, status);
    if (win?.kind === 'seats') return seatsSpec(win.draft.seats, win.map.map, this.battleHooks.armyColor, status);
    if (win?.kind === 'ended') return endedSpec(win.match, this.missionNames, status);
    if (win?.kind === 'invite') return inviteSpec(win.code, typeof navigator.share === 'function', status);
    if (win?.kind === 'waiting') return waitingSpec(win.match, win.code, typeof navigator.share === 'function', this.missionNames, status);
    if (win?.kind === 'join') return joinSpec(win.draft, status);
    return signInSpec({ email: this.email, codeSent: this.codeSent }, this.account.remote, status);
  }

  private show(win: Win): void {
    this.win = win;
    if (this.form) return this.form.update(this.spec());
    this.openWindow((el) => {
      this.form = new FormWindow(el, this.spec(), {
        step: (id, dir) => this.step(id, dir),
        press: (id, values) => this.press(id, values),
        close: () => this.closeWindow(),
        sound: this.battleHooks.sound,
        changed: () => this.showHints(),
      });
      return this.form;
    });
  }

  /** B in a window; a battle link answered by none is dropped (it stays in the message it came by, to open again). */
  private closeWindow(): void {
    this.battleHooks.sound('ui:close');
    // B in the Armies window goes back to the New battle window it came from.
    if (this.win?.kind === 'seats') return this.show({ kind: 'new', draft: this.win.draft });
    if ((this.win?.kind === 'join' || this.win?.kind === 'signin') && this.battleHooks.link()) this.battleHooks.dropLink();
    this.status = '';
    this.closeSheet();
  }

  protected override closeSheet(): void {
    this.form = null;
    this.win = null;
    super.closeSheet();
    this.refresh(this.list.index);
  }

  private step(id: string, dir: 1 | -1): void {
    const win = this.win;
    if (this.busy || !win) return;
    // The map line opens the chooser (← → A and a tap alike).
    if (win.kind === 'new' && id === 'map') return this.openChooser(win.draft);
    if (win.kind === 'new' && id === 'seats' && win.draft.map) return this.show({ kind: 'seats', draft: win.draft, map: win.draft.map });
    if (win.kind === 'seats') win.draft = { ...win.draft, seats: stepSeats(win.draft.seats, id, dir, win.map.map) };
    if (win.kind === 'new') win.draft = stepDraft(win.draft, id, dir);
    else if (win.kind === 'join' && win.draft.preview && id === 'co') win.draft.co = stepIn(joinCos(win.draft.preview.base), win.draft.co, dir);
    this.status = '';
    this.render();
  }

  private press(id: string, values: Record<string, string>): void {
    const win = this.win;
    if (this.busy || !win) return;
    if (id === 'privacy') return this.battleHooks.privacy();
    if (win.kind === 'signin') return this.signIn(id, values, win.then);
    if (win.kind === 'new' && id === 'create') return this.create(win.draft);
    if (win.kind === 'seats') return this.show({ kind: 'new', draft: win.draft });
    if (win.kind === 'join' && id === 'lookup') return this.lookup(win.draft, values.code ?? '');
    if (win.kind === 'join' && id === 'join') return this.join(win.draft);
    if (win.kind === 'ended') return this.ended(id, win.match);
    if (win.kind === 'invite') void this.send(id, win.code);
    if (win.kind === 'waiting') this.waiting(id, win.match, win.code);
  }

  private signIn(id: string, values: Record<string, string>, then: Win | null): void {
    if (id === 'sendCode') {
      this.email = values.email?.trim() ?? '';
      void this.run(async () => {
        await this.account.requestCode(this.email);
        this.codeSent = true;
      });
    } else if (id === 'verify')
      void this.run(async () => {
        await this.account.verifyCode(this.email, values.code ?? '');
        this.codeSent = false;
        await this.listBattles();
        if (then) this.enter(then);
        else this.closeSheet();
        // A battle link opened before signing in is answered now.
        if (!then) this.followLink();
      });
  }

  /** Builds the request as the server will check it (`battleRequest`: its kind follows the seats and the map), then shows the invitation. */
  private create(d: BattleDraft): void {
    void this.run(async () => {
      const request = await battleRequest(d, await this.battleHooks.missions());
      if (!request.ok) throw new OnlineError('invalid', request.reason);
      const made = await makeBattle(this.service, request);
      await this.invited(made.match, made.code);
    });
  }

  /** A finished battle's window: its board as it ended, or a rematch whose invitation then shows. */
  private ended(id: string, m: MatchSummary): void {
    if (id === 'watch') return void this.run(() => this.battleHooks.open(m.id, m));
    if (id !== 'rematch') return;
    void this.run(async () => {
      const made = await this.service.rematch(m.id);
      await this.invited(made.match, made.code);
    });
  }

  /** A waiting battle's window: its code shared or copied, or its cancellation or leaving, asked first. */
  private waiting(id: string, m: MatchSummary, code: string | null): void {
    if (id === 'cancel' || id === 'leave') return this.withdraw(id, m);
    if (code) void this.send(id, code);
  }

  /** The creator cancels the battle (it goes for everyone) or a player who joined leaves it; then the list is read again and the battle is gone from it. */
  private withdraw(op: ReturnType<typeof withdrawalOf>, m: MatchSummary): void {
    this.ask(withdrawQuestion(op), (answer) => {
      if (answer !== 'yes') return;
      void this.run(async () => {
        // A retry after a lost answer finds the battle gone already: that is what was asked.
        await (op === 'cancel' ? this.service.cancel(m.id) : this.service.leave(m.id)).catch((e: unknown) => {
          if (!alreadyGone(e)) throw e;
        });
        this.battleHooks.keepInvite(m.id, null);
        await this.listBattles();
        this.closeSheet();
        this.status = t(op === 'cancel' ? 'match.cancelled' : 'match.left');
      });
    });
  }

  /** A battle just made (new or a rematch): its code kept on this device and shown, the battle under Waiting. */
  private async invited(match: MatchSummary, code: string): Promise<void> {
    this.battleHooks.keepInvite(match.id, code);
    await this.listBattles();
    this.tab = 'waiting';
    this.show({ kind: 'invite', code });
  }

  /** A window shown for good: the Join window of a link starts by looking its code up. */
  private enter(win: Win): void {
    this.show(win);
    if (win.kind === 'join' && win.draft.code) this.lookup(win.draft, win.draft.code);
  }

  /** Looks the typed code up: the battle's map, game and creator, then the CO to choose. */
  private lookup(d: JoinDraft, typed: string): void {
    d.code = typed;
    void this.run(async () => {
      d.preview = await this.service.peek(typed);
      d.check = await checkJoin(d.preview, await this.battleHooks.missions());
      d.co = '';
    }, joinErrorText);
  }

  private join(d: JoinDraft): void {
    void this.run(async () => {
      const m = await this.service.join(d.code, d.co || null, null, d.check?.fingerprint);
      this.battleHooks.dropLink();
      await this.listBattles();
      this.tab = tabOf(m);
      this.closeSheet();
      this.status = t('match.joined');
    }, joinErrorText);
  }

  /** Share (the phone's share sheet, with the code and the site's address) or Copy (the code); a share the player cancelled says nothing. */
  private async send(id: string, code: string): Promise<void> {
    try {
      if (id === 'share') await navigator.share({ title: t('match.inviteTitle'), text: shareText(code) });
      else {
        await navigator.clipboard.writeText(formatCode(code));
        this.status = t('match.copied');
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) this.status = t('match.copyFailed');
    }
    this.render();
  }
}
