import { AI_LEVELS, type AiLevel } from '@awm/ai';
import type { MapDef } from '@awm/engine';
import { OnlineError, type MapSummary, type OnlineService, type PublishedMap } from '@awm/online';
import type { SceneSource } from '../../brand/title-scene.js';
import { t } from '../../i18n/index.js';
import { minimapHtml } from '../../render/thumbnail.js';
import { esc } from '../dom.js';
import { minimapTile } from '../setup/layout.js';
import { PickScreen, type ScreenHooks } from '../setup/pick-screen.js';
import type { Fit, Insets } from '../viewport.js';
import { FormWindow, type FormSpec } from '../widgets/form.js';
import type { ListRow } from '../widgets/list.js';
import { onlineErrorText } from './text.js';
import {
  BASES,
  confirmsDeletion,
  deleteAccountSpec,
  mapFactsHtml,
  mapPageSpec,
  markOf,
  MARK_STEPS,
  publishSpec,
  rankedCos,
  renameSpec,
  searchSpec,
  signInSpec,
  SORTS,
  stepIn,
  type MapPage,
  type Publishing,
  type Query,
} from './windows.js';

interface OnlineHooks extends ScreenHooks {
  /** Starts a ranked game on a published map (the service hands out the seed). */
  playRanked(m: PublishedMap, level: AiLevel, co: string | null): Promise<void>;
  /** Plays the map freely (its own setup, not ranked). */
  playFree(m: PublishedMap): void;
  /** Opens a copy in the editor. */
  edit(m: PublishedMap): void;
  /** A map was published from the editor: remember its id for the next version. */
  published(localId: string, id: string): void;
  /** Opens the privacy and rules page. */
  privacy(): void;
  /** Opens the player's online battles (the Battles tab); absent, the tab is not shown (`?dev=matches` until 0.2.0). */
  battles?(): void;
  /** Opens the New battle window on a published map (present with `battles`). */
  newBattle?(m: PublishedMap): void;
}

type Tab = 'maps' | 'mine' | 'account';
const TABS: Tab[] = ['maps', 'mine', 'account'];
/** The Battles tab opens a screen of its own (`ui/online/battles.ts`). */
const BATTLES = 'battles';

type Entry = { kind: 'sort' | 'base' | 'search' | 'signIn' | 'rename' | 'signOut' | 'deleteAccount' | 'privacy' | 'none' } | { kind: 'map'; map: MapSummary };

/** The arrows of a filter's row: buttons of the screen (`step`), as on the rows of Options. */
const filterArrow = (dir: 1 | -1) =>
  `<i class="ew-step" data-cmd="step" data-step="${dir}" aria-hidden="true"><i class="ew-arr${dir < 0 ? ' l' : ''}"></i></i>`;

/** The window over the list; `then`: where signing in leads (back there when it is closed too). */
type Win = { kind: 'search'; draft: Query } | { kind: 'signin'; then: Win | null } | { kind: 'rename' } | { kind: 'delete' } | { kind: 'publish' } | { kind: 'map'; page: MapPage };

/**
 * The online screen of the main menu: tabs for the maps shared by players
 * (first the sort and the game as value pickers that reload the list, and
 * the search by words), the maps I published and my account. A on a map opens
 * its page in a window (ranked game, leaderboard per level, marks, report);
 * signing in with an e-mail code, the player's name, searching and
 * publishing a map from the editor are windows with real text fields.
 */
export class OnlineScreen extends PickScreen {
  private tab: Tab = 'maps';
  private query: Query = { text: '', sort: 'top', base: '' };
  private results: Record<'maps' | 'mine', MapSummary[] | null> = { maps: null, mine: null };
  private level: AiLevel = 'normal';
  private email = '';
  private codeSent = false;
  private publishing: Publishing | null = null;
  private win: Win | null = null;
  private form: FormWindow | null = null;
  private status = '';
  private busy = false;
  private unsubscribe: () => void;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private service: OnlineService,
    private online: OnlineHooks,
  ) {
    super(root, platform, source, 'ew-online', online);
    this.unsubscribe = service.onUserChange(() => this.render());
    this.refresh(0);
    this.begin();
  }

  override destroy(): void {
    this.unsubscribe();
    super.destroy();
  }

  /** Draws everything again (texts, account); a late answer of the service after leaving draws nothing. */
  render(): void {
    if (this.gone) return;
    if (this.form) this.form.update(this.spec());
    else this.refresh(this.list.index);
  }

  /** Lists the shared maps (and mine, when signed in). */
  browse(): Promise<void> {
    return this.run(() => this.loadResults());
  }

  /** A map's page (`level`: the leaderboard shown, e.g. the one just played). */
  openMap(id: string, level?: AiLevel): Promise<void> {
    if (level) this.level = level;
    return this.run(() => this.loadMap(id));
  }

  /** Publishing a map from the editor (`id`: its published id, for a new version); closing the window leaves. */
  publish(map: MapDef, localId: string, id?: string): void {
    this.publishing = { map, localId, ...(id ? { id } : {}), description: '', tags: '' };
    this.show(this.service.user() ? { kind: 'publish' } : { kind: 'signin', then: { kind: 'publish' } });
    if (!id) return;
    // The published description and tags are offered again; without them (offline) the form starts empty.
    void this.service
      .get(id)
      .then((m) => {
        const p = this.publishing;
        if (!m || p?.id !== id || p.description) return;
        p.description = m.description;
        p.tags = m.tags.join(' ');
        this.render();
      })
      .catch(() => {});
  }

  private async loadResults(): Promise<void> {
    const { text, sort, base } = this.query;
    const me = this.service.user();
    const [maps, mine] = await Promise.all([
      this.service.search({ text, sort, ...(base ? { base } : {}) }),
      me ? this.service.search({ sort: 'new', owner: me.id }) : Promise.resolve(null),
    ]);
    this.results = { maps, mine };
  }

  private async loadMap(id: string): Promise<void> {
    const m = await this.service.get(id);
    if (!m) throw new OnlineError('notFound');
    const before = this.win?.kind === 'map' && this.win.page.map.id === id ? this.win.page : null;
    const [rating, board] = await Promise.all([this.service.myRating(id), this.service.leaderboard(id, this.level)]);
    this.show({ kind: 'map', page: { map: m, level: this.level, co: before ? before.co : (m.map.players[0]?.co ?? null), rating: rating ?? {}, board } });
  }

  /** Runs a call to the service: "loading" meanwhile, its error as the status line. */
  private async run(f: () => Promise<void>): Promise<void> {
    this.busy = true;
    this.status = '';
    this.render();
    try {
      await f();
    } catch (e) {
      this.status = onlineErrorText(e);
    }
    this.busy = false;
    this.render();
  }

  private statusText(): string {
    return this.busy ? t('online.loading') : this.status;
  }

  // ---- The list.

  private entries(): Entry[] {
    const me = this.service.user();
    if (this.tab === 'account') return me ? [{ kind: 'rename' }, { kind: 'signOut' }, { kind: 'deleteAccount' }, { kind: 'privacy' }] : [{ kind: 'signIn' }, { kind: 'privacy' }];
    if (this.tab === 'mine' && !me) return [{ kind: 'signIn' }];
    const maps = (this.results[this.tab] ?? []).map((map): Entry => ({ kind: 'map', map }));
    const none: Entry[] = this.results[this.tab] && !maps.length ? [{ kind: 'none' }] : [];
    const filters: Entry[] = [{ kind: 'sort' }, { kind: 'base' }, { kind: 'search' }];
    return [...(this.tab === 'maps' ? filters : []), ...maps, ...none];
  }

  protected tabs() {
    const label = (tab: Tab) => t(tab === 'mine' ? 'online.mine' : `online.tabs.${tab}`);
    const battles = this.online.battles ? [{ id: BATTLES, label: t('match.tab') }] : [];
    return { tabs: [...TABS.map((id) => ({ id, label: label(id) })), ...battles], current: this.tab };
  }

  protected pickTab(id: string): void {
    if (id === BATTLES && this.online.battles) return this.online.battles();
    this.tab = TABS.find((tab) => tab === id) ?? 'maps';
    this.refresh(0);
  }

  protected title(): string {
    if (this.tab === 'account') return esc(t('online.title'));
    return esc(t(this.tab === 'mine' ? 'online.mine' : 'online.title'));
  }

  protected rows(): ListRow[] {
    return this.entries().map((e): ListRow => {
      if (e.kind === 'map') return { html: `<span class="ew-name">${esc(e.map.name)}</span><span class="ew-count">${esc(t(`gamesShort.${e.map.base}`))}</span>`, cls: 'mapcard' };
      if (e.kind === 'none') return { html: `<span class="ew-name">${esc(t('online.noResults'))}</span>`, cls: 'off' };
      if (e.kind === 'sort' || e.kind === 'base') {
        const [label, value] = e.kind === 'sort' ? [t('online.sortBy'), t(`online.sort.${this.query.sort}`)] : [t('home.baseGame'), this.query.base ? t(`gamesShort.${this.query.base}`) : t('online.anyGame')];
        return { html: `<span class="ew-name">${esc(label)}</span><span class="ew-pickval">${filterArrow(-1)}<output>${esc(value)}</output>${filterArrow(1)}</span>`, cls: 'ew-setting' };
      }
      if (e.kind === 'search' && this.query.text) return { html: `<span class="ew-name ew-action">${esc(t('online.searchRow'))}</span><span class="ew-count">“${esc(this.query.text)}”</span>`, cmd: e.kind };
      const label = { search: 'online.searchRow', signIn: 'online.signIn', rename: 'online.rename', signOut: 'online.signOut', deleteAccount: 'account.delete', privacy: 'privacy.title' }[e.kind];
      return { html: `<span class="ew-name ew-action">${esc(t(label))}</span>`, cmd: e.kind };
    });
  }

  protected preview(i: number): string {
    const e = this.entries()[i];
    const status = this.statusText();
    const head = status ? `<p class="ew-ptext ew-status" role="status">${esc(status)}</p>` : '';
    const local = this.service.remote ? '' : `<p class="ew-ptext ew-dim">${esc(t('online.localOnly'))}</p>`;
    const me = this.service.user();
    if (e?.kind === 'map') return head + mapFactsHtml(e.map);
    if (e?.kind === 'deleteAccount') return `${head}<p class="ew-ptext">${esc(t('account.erased'))}</p><p class="ew-ptext">${esc(t('account.kept'))}</p>`;
    if (e?.kind === 'privacy') return `${head}<p class="ew-ptext">${esc(t('privacy.hint'))}</p>`;
    if (e?.kind === 'sort' || e?.kind === 'base' || e?.kind === 'search' || e?.kind === 'none') {
      // Nothing found: one sentence on what to do; else what the line does.
      const empty = this.results.maps?.length === 0;
      const about = empty ? t('online.emptyHint') : e.kind === 'search' ? t('online.searchHint') : t('online.filterHint');
      return `${head}<p class="ew-ptext">${esc(about)}</p>${local}`;
    }
    const about = me ? t('online.signedInAs', { name: me.name }) : t('online.signInHint');
    return `${head}<p class="ew-ptext">${esc(about)}</p>${local}`;
  }

  protected open(i: number): void {
    const e = this.entries()[i];
    if (!e || e.kind === 'none' || this.busy) return;
    if (e.kind === 'sort' || e.kind === 'base') return this.stepFilter(e.kind, 1);
    this.online.sound('ui:confirm');
    if (e.kind === 'map') void this.openMap(e.map.id);
    else if (e.kind === 'search') this.show({ kind: 'search', draft: { ...this.query } });
    else if (e.kind === 'signIn') this.show({ kind: 'signin', then: null });
    else if (e.kind === 'rename') this.show({ kind: 'rename' });
    else if (e.kind === 'deleteAccount') this.show({ kind: 'delete' });
    else if (e.kind === 'privacy') this.online.privacy();
    else void this.run(() => this.service.signOut());
  }

  protected back(): void {
    this.online.back();
  }

  /** ← → on a filter's row change it; on the other rows they change tabs. */
  protected override side(dir: 1 | -1): void {
    const e = this.entries()[this.list.index];
    if (e?.kind === 'sort' || e?.kind === 'base') this.stepFilter(e.kind, dir);
    else super.side(dir);
  }

  protected override command(cmd: string, el: HTMLElement): void {
    const e = this.entries()[Number(el.closest<HTMLElement>('[data-i]')?.dataset.i)];
    if (cmd === 'step' && (e?.kind === 'sort' || e?.kind === 'base')) this.stepFilter(e.kind, Number(el.dataset.step) < 0 ? -1 : 1);
  }

  /** The sort or the game of the list moved to its next value: the list is read again. */
  private stepFilter(kind: 'sort' | 'base', dir: 1 | -1): void {
    if (this.busy) return;
    this.online.sound('ui:menuCursor');
    const q = this.query;
    this.query = kind === 'sort' ? { ...q, sort: stepIn(SORTS, q.sort, dir) } : { ...q, base: stepIn(BASES, q.base, dir) };
    void this.browse();
  }

  // ---- The windows.

  private spec(): FormSpec {
    const win = this.win;
    const status = this.statusText();
    const me = this.service.user();
    if (win?.kind === 'search') return searchSpec(win.draft);
    if (win?.kind === 'rename' && me) return renameSpec(me, status);
    if (win?.kind === 'delete' && me) return deleteAccountSpec(me, status);
    if (win?.kind === 'publish' && this.publishing) return publishSpec(this.publishing, this.service.remote, status);
    if (win?.kind === 'map') return mapPageSpec(win.page, me, this.minimap(win.page.map.map), status, !!this.online.newBattle);
    return signInSpec({ email: this.email, codeSent: this.codeSent }, this.service.remote, status);
  }

  /** The map at the largest whole size that leaves the window room for its text. */
  private minimap(map: MapDef): string {
    const box = this.sheetBox;
    return minimapHtml(map, minimapTile(map, { w: box.w - 16, h: Math.max(32, Math.min(96, box.h / 4)) }));
  }

  /** Opens `win` (or shows it in the window already open). */
  private show(win: Win): void {
    this.win = win;
    if (this.form) return this.form.update(this.spec());
    this.openWindow((el) => {
      this.form = new FormWindow(el, this.spec(), {
        step: (id, dir) => this.step(id, dir),
        press: (id, values) => this.press(id, values),
        close: () => this.closeWindow(),
        sound: this.online.sound,
        changed: () => this.showHints(),
      });
      return this.form;
    });
  }

  /** B in a window: signing in goes back where it was asked from; publishing leaves the screen. */
  private closeWindow(): void {
    const win = this.win;
    this.online.sound('ui:close');
    this.status = '';
    if (win?.kind === 'signin' && win.then?.kind === 'map') return this.show(win.then);
    if (win?.kind === 'publish' || (win?.kind === 'signin' && win.then?.kind === 'publish')) return this.online.back();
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
    if (win.kind === 'search') {
      if (id === 'sort') win.draft.sort = stepIn(SORTS, win.draft.sort, dir);
      else win.draft.base = stepIn(BASES, win.draft.base, dir);
    } else if (win.kind === 'map') {
      const page = win.page;
      const mark = markOf(id);
      if (mark) {
        // 0 = not given: that mark is left out when sending.
        const { [mark]: old = 0, ...rest } = page.rating;
        const n = stepIn(MARK_STEPS, old, dir);
        page.rating = n ? { ...rest, [mark]: n } : rest;
      } else if (id === 'co') page.co = stepIn(rankedCos(page.map), page.co ?? '', dir) || null;
      else {
        this.level = page.level = stepIn(AI_LEVELS, page.level, dir);
        void this.run(async () => {
          page.board = await this.service.leaderboard(page.map.id, page.level);
        });
        return;
      }
    }
    this.render();
  }

  private press(id: string, values: Record<string, string>): void {
    const win = this.win;
    if (this.busy || !win) return;
    if (win.kind === 'map') return this.pressOnMap(id, win.page);
    if (id === 'privacy') return this.online.privacy();
    if (id === 'deleteAccount') return this.deleteAccount(values.name ?? '');
    if (id === 'search' && win.kind === 'search') {
      this.query = { ...win.draft, text: values.q?.trim() ?? '' };
      this.tab = 'maps';
      this.closeSheet();
      void this.browse();
    } else if (id === 'sendCode') {
      this.email = values.email?.trim() ?? '';
      void this.run(async () => {
        await this.service.requestCode(this.email);
        this.codeSent = true;
      });
    } else if (id === 'verify' && win.kind === 'signin') {
      void this.run(async () => {
        await this.service.verifyCode(this.email, values.code ?? '');
        this.codeSent = false;
        if (win.then) this.show(win.then);
        else {
          this.closeSheet();
          await this.loadResults();
        }
      });
    } else if (id === 'rename') {
      void this.run(async () => {
        await this.service.rename(values.name ?? '');
        this.closeSheet();
      });
    } else if (id === 'publish') this.sendMap(values);
  }

  /** Deletes the account once the player typed their name: signed out after, this device's data untouched. */
  private deleteAccount(typed: string): void {
    const me = this.service.user();
    if (!me) return;
    if (!confirmsDeletion(typed, me)) {
      this.status = t('account.wrongName');
      return this.render();
    }
    void this.run(async () => {
      await this.service.deleteAccount();
      this.results.mine = null;
      this.closeSheet();
      this.status = t('account.deletedOk');
    });
  }

  private sendMap(values: Record<string, string>): void {
    const p = this.publishing;
    if (!p) return;
    p.description = values.description ?? '';
    p.tags = values.tags ?? '';
    void this.run(async () => {
      const meta = { description: p.description, tags: p.tags.split(/[,#\s]+/).filter(Boolean) };
      // A map published from an account since deleted (or another one) is published anew, as this player's.
      const s = await this.service.publish(p.map, meta, p.id).catch((e: unknown) => {
        if (p.id && e instanceof OnlineError && e.code === 'notOwner') return this.service.publish(p.map, meta);
        throw e;
      });
      this.online.published(p.localId, s.id);
      this.publishing = null;
      await this.loadMap(s.id);
      this.status = t('online.publishedOk');
    });
  }

  private pressOnMap(id: string, page: MapPage): void {
    const m = page.map;
    if (id === 'ranked') void this.run(() => this.online.playRanked(m, page.level, page.co));
    else if (id === 'signIn') this.show({ kind: 'signin', then: { kind: 'map', page } });
    else if (id === 'free') this.online.playFree(m);
    else if (id === 'battle') this.online.newBattle?.(m);
    else if (id === 'edit') this.online.edit(m);
    else if (id === 'sendRating')
      void this.run(async () => {
        await this.service.rate(m.id, page.rating);
        await this.loadMap(m.id);
        this.status = t('online.ratedOk');
      });
    else if (id === 'report')
      this.confirm('report', async () => {
        await this.service.report(m.id, '');
        this.status = t('online.reportedOk');
      });
    else if (id === 'unpublish')
      this.confirm('unpublish', async () => {
        await this.service.unpublish(m.id);
        this.closeSheet();
        await this.loadResults();
      });
  }

  /** Report and unpublish are asked first. */
  private confirm(what: 'report' | 'unpublish', go: () => Promise<void>): void {
    const label = t(`online.${what}`);
    this.ask({ title: label, text: t(`online.${what}Confirm`), choices: [{ id: 'no', label: t('menu.cancel') }, { id: 'yes', label }] }, (answer) => {
      if (answer === 'yes') void this.run(go);
    });
  }

  /**
   * A map's page has its minimap drawn for the window's size. Only that
   * window is drawn again: a phone's keyboard resizes the screen, and a text
   * field drawn again would close it.
   */
  protected override arrange(fit: Fit, insets: Insets): number {
    const plate = super.arrange(fit, insets);
    if (this.win?.kind === 'map') this.form?.update(this.spec());
    return plate;
  }
}
