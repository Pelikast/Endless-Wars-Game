import type { AiLevel } from '@awm/ai';
import type { BugFixId, MapDef } from '@awm/engine';
import { OnlineError, type MapSummary, type OnlineService, type PublishedMap } from '@awm/online';
import type { SceneSource } from '../../brand/title-scene.js';
import type { InProgressGame } from '../../game/in-progress.js';
import { t } from '../../i18n/index.js';
import { minimapHtml } from '../../render/thumbnail.js';
import { esc } from '../dom.js';
import { minimapTile } from '../setup/layout.js';
import { PickScreen, type ScreenHooks } from '../setup/pick-screen.js';
import { isTall, type Fit, type Insets } from '../viewport.js';
import { FormWindow, type FormSpec } from '../widgets/form.js';
import type { ListRow } from '../widgets/list.js';
import { FilterBox } from './filters.js';
import { onlineErrorText } from './text.js';
import type { OnlinePlace, OnlineTab } from './sign-in-return.js';
import { closeBugMenu, loadBoard, loadMapPage, mapPageSpec, pressOnMap, stepOnMap, MAP_TABS, type MapPage, type MapPageActions, type MapTab } from './map-page.js';
import {
  BASES,
  mapSummaryHtml,
  publishSpec,
  searchSpec,
  SORTS,
  stepIn,
  type Publishing,
  type Query,
} from './windows.js';

interface OnlineHooks extends ScreenHooks {
  /** Starts a ranked game on a published map (the service hands out the seed). */
  playRanked(m: PublishedMap, level: AiLevel, co: string | null, fixBugs: readonly BugFixId[]): Promise<void>;
  /** The game in progress that a start would replace, or null. */
  inProgress(): InProgressGame | null;
  /** Plays the map freely (its own setup, not ranked). */
  playFree(m: PublishedMap): void;
  /** Opens a copy in the editor. */
  edit(m: PublishedMap): void;
  /** A map was published from the editor: remember its id for the next version. */
  published(localId: string, id: string): void;
  /** Signing in (Options › Account), which leads back to `place`. */
  signIn(place: OnlinePlace): void;
}

const TABS: OnlineTab[] = ['maps', 'mine'];

type Entry = { kind: 'signIn' | 'none' } | { kind: 'map'; map: MapSummary };

/** The window over the list. */
type Win = { kind: 'search'; draft: Query } | { kind: 'publish' } | { kind: 'map'; page: MapPage };

/**
 * The online screen of the main menu: tabs for the maps shared by players
 * (their sort, game and search in a box of their own, `FilterBox`) and the maps
 * I published. A on a map opens
 * its page in a window (ranked game, leaderboard per level, marks, report);
 * searching and publishing a map from the editor are windows with real text
 * fields. Signing in happens on Options, which leads back here.
 */
export class OnlineScreen extends PickScreen {
  /** A map's summary is five short blocks: the list takes the height left. */
  protected override previewMax = 80;
  private tab: OnlineTab = 'maps';
  private query: Query = { text: '', sort: 'top', base: '' };
  private results: Record<'maps' | 'mine', MapSummary[] | null> = { maps: null, mine: null };
  private level: AiLevel = 'normal';
  private fixBugs: readonly BugFixId[] = [];
  private publishing: Publishing | null = null;
  private win: Win | null = null;
  private form: FormWindow | null = null;
  private status = '';
  private busy = false;
  private unsubscribe: () => void;
  private filters: FilterBox;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private service: OnlineService,
    private online: OnlineHooks,
  ) {
    super(root, platform, source, 'ew-online', online);
    this.unsubscribe = service.onUserChange(() => this.render());
    this.filters = new FilterBox(this.part('.ew-head'), {
      list: this.list,
      shown: () => this.tab === 'maps',
      found: () => this.results.maps?.length ?? null,
      query: () => this.query,
      change: (query) => this.changeQuery(query),
      search: () => {
        online.sound('ui:confirm');
        this.show({ kind: 'search', draft: { ...this.query } });
      },
      moved: () => this.headMoved(),
      sound: online.sound,
    });
    this.head = this.filters;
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

  /** The screen as it was before signing in: its tab, its search and the window that asked. */
  restore({ tab, query, open }: OnlinePlace): void {
    this.tab = tab;
    this.query = query;
    if (open?.kind === 'publish') return this.publish(open.map, open.localId, open.id);
    this.filters.reset();
    this.refresh(0);
    if (!open) return void this.browse();
    const { page } = open;
    this.level = page.level;
    this.fixBugs = page.fixBugs;
    this.show({ kind: 'map', page });
    // Read again: signed in, the page also holds the player's own marks.
    void this.run(async () => {
      await this.loadResults();
      await this.loadMap(page.map.id);
    });
  }

  /** A map's page; with `level` (the game just played) it opens on that leaderboard. */
  openMap(id: string, level?: AiLevel, fixBugs?: readonly BugFixId[]): Promise<void> {
    if (level) this.level = level;
    if (fixBugs !== undefined) this.fixBugs = fixBugs;
    return this.run(() => this.loadMap(id, level ? 'board' : 'map'));
  }

  /** Publishing a map from the editor (`id`: its published id, for a new version); closing the window leaves. */
  publish(map: MapDef, localId: string, id?: string): void {
    if (!this.service.user()) return this.signIn({ kind: 'publish', map, localId, ...(id ? { id } : {}) });
    this.publishing = { map, localId, ...(id ? { id } : {}), description: '', tags: '' };
    this.show({ kind: 'publish' });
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

  /** Reads the page again: on the tab asked, else the one it was on, else its first. */
  private async loadMap(id: string, tab?: MapTab): Promise<void> {
    const before = this.win?.kind === 'map' && this.win.page.map.id === id ? this.win.page : null;
    const want = { level: this.level, fixBugs: this.fixBugs, tab: tab ?? before?.tab ?? 'map' };
    this.show({ kind: 'map', page: await loadMapPage(this.service, id, want, before) });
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
    if (this.tab === 'mine' && !this.service.user()) return [{ kind: 'signIn' }];
    const maps = (this.results[this.tab] ?? []).map((map): Entry => ({ kind: 'map', map }));
    const none: Entry[] = this.results[this.tab] && !maps.length ? [{ kind: 'none' }] : [];
    return [...maps, ...none];
  }

  protected tabs() {
    const label = (tab: OnlineTab) => t(tab === 'mine' ? 'online.mine' : 'online.tabs.maps');
    return { tabs: TABS.map((id) => ({ id, label: label(id) })), current: this.tab };
  }

  protected pickTab(id: string): void {
    this.tab = TABS.find((tab) => tab === id) ?? 'maps';
    this.filters.reset();
    this.refresh(0);
  }

  protected title(): string {
    return esc(t(this.tab === 'mine' ? 'online.mine' : 'online.title'));
  }

  protected rows(): ListRow[] {
    return this.entries().map((e): ListRow => {
      if (e.kind === 'map') return { html: `<span class="ew-name">${esc(e.map.name)}</span><span class="ew-count">${esc(t(`gamesShort.${e.map.base}`))}</span>`, cls: 'mapcard' };
      if (e.kind === 'none') return { html: `<span class="ew-name">${esc(t('online.noResults'))}</span>`, cls: 'off' };
      return { html: `<span class="ew-name ew-action">${esc(t('online.signIn'))}</span>`, cmd: e.kind };
    });
  }

  protected preview(i: number): string {
    const e = this.entries()[i];
    const status = this.statusText();
    const head = status ? `<p class="ew-ptext ew-status" role="status">${esc(status)}</p>` : '';
    const local = this.service.remote ? '' : `<p class="ew-ptext ew-dim">${esc(t('online.localOnly'))}</p>`;
    const me = this.service.user();
    if (e?.kind === 'map' && !this.filters.focus) return mapSummaryHtml(e.map, status);
    const filter = this.filters.focus;
    if (filter || e?.kind === 'none') {
      // Nothing found: one sentence on what to do; else what the filter does.
      const empty = this.results.maps?.length === 0;
      const about = empty ? t('online.emptyHint') : filter === 'search' ? t('online.searchHint') : t('online.filterHint');
      return `${head}<p class="ew-ptext">${esc(about)}</p>${local}`;
    }
    const about = me ? t('online.signedInAs', { name: me.name }) : t('online.signInHint');
    return `${head}<p class="ew-ptext">${esc(about)}</p>${local}`;
  }

  protected open(i: number): void {
    const e = this.entries()[i];
    if (!e || e.kind === 'none' || this.busy) return;
    this.online.sound('ui:confirm');
    if (e.kind === 'map') void this.openMap(e.map.id);
    else this.signIn();
  }

  private signIn(open?: OnlinePlace['open']): void {
    this.online.signIn({ tab: this.tab, query: this.query, ...(open ? { open } : {}) });
  }

  protected back(): void {
    this.online.back();
  }

  /** The sort or the game of the list moved to its next value: the list is read again, from its top. */
  private changeQuery(query: Query): void {
    if (this.busy) return;
    this.online.sound('ui:menuCursor');
    this.query = query;
    this.list.index = 0;
    void this.browse();
  }

  // ---- The windows.

  private spec(): FormSpec {
    const win = this.win;
    const status = this.statusText();
    const me = this.service.user();
    if (win?.kind === 'search') return searchSpec(win.draft);
    if (win?.kind === 'map') return mapPageSpec(win.page, me, this.minimap(win.page.map.map), status);
    if (this.publishing) return publishSpec(this.publishing, this.service.remote, status);
    throw new Error('no window to draw');
  }

  /** The map at the largest whole size that leaves the window room for its text. */
  private minimap(map: MapDef): string {
    const box = this.sheetBox;
    // Wide, the facts stand beside the map: it leaves them most of the width.
    const w = isTall(this.view.fit) ? box.w - 16 : box.w / 3;
    return minimapHtml(map, minimapTile(map, { w, h: Math.max(32, Math.min(96, box.h / 4)) }));
  }

  /** Opens `win` (or shows it in the window already open). */
  private show(win: Win): void {
    this.win = win;
    if (this.form) return this.form.update(this.spec());
    this.openWindow((el) => {
      this.form = new FormWindow(el, this.spec(), {
        step: (id, dir) => this.step(id, dir),
        tab: (id) => this.turnTab(id),
        press: (id, values) => this.press(id, values),
        close: () => this.closeWindow(),
        sound: this.online.sound,
        changed: () => this.showHints(),
      });
      return this.form;
    });
  }

  /** B in a window; publishing leaves the screen. */
  private closeWindow(): void {
    this.online.sound('ui:close');
    if (this.win?.kind === 'map' && this.win.page.fixMenu) return this.leaveBugMenu(this.win.page);
    this.status = '';
    if (this.win?.kind === 'publish') return this.online.back();
    this.closeSheet();
  }

  /** Back from the bugs' submenu to the line that led there; the board is read again if its variant changed. */
  private leaveBugMenu(page: MapPage): void {
    const stale = closeBugMenu(page);
    this.render();
    this.form?.focusOn('bugs');
    if (stale) void this.run(() => loadBoard(this.service, page));
  }

  protected override closeSheet(): void {
    this.form = null;
    this.win = null;
    super.closeSheet();
    this.refresh(this.list.index);
  }

  /** A tab of the map's page: the news of the one left goes with it. */
  private turnTab(id: string): void {
    if (this.win?.kind !== 'map') return;
    this.win.page.tab = MAP_TABS.find((tab) => tab === id) ?? 'map';
    this.status = '';
    this.render();
  }

  private step(id: string, dir: 1 | -1): void {
    const win = this.win;
    if (this.busy || !win) return;
    if (win.kind === 'search') {
      if (id === 'sort') win.draft.sort = stepIn(SORTS, win.draft.sort, dir);
      else win.draft.base = stepIn(BASES, win.draft.base, dir);
    } else if (win.kind === 'map') {
      const page = win.page;
      const stale = stepOnMap(page, id, dir);
      // Remembered for the next map opened.
      this.level = page.level;
      this.fixBugs = page.fixBugs;
      if (stale) return void this.run(() => loadBoard(this.service, page));
    }
    this.render();
  }

  private press(id: string, values: Record<string, string>): void {
    const win = this.win;
    if (this.busy || !win) return;
    if (win.kind === 'map') return id === 'done' ? this.closeWindow() : pressOnMap(id, win.page, this.mapActions());
    if (id === 'search' && win.kind === 'search') {
      this.query = { ...win.draft, text: values.q?.trim() ?? '' };
      this.tab = 'maps';
      this.closeSheet();
      void this.browse();
    } else if (id === 'publish') this.sendMap(values);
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

  private mapActions(): MapPageActions {
    return {
      service: this.service,
      playRanked: (...args) => this.online.playRanked(...args),
      playFree: (m) => this.online.playFree(m),
      edit: (m) => this.online.edit(m),
      start: (m, go) => this.startOver(this.online.inProgress(), m.map.name, go),
      signIn: (page) => this.signIn({ kind: 'map', page }),
      run: (f) => this.run(f),
      confirm: (what, go) => this.confirm(what, go),
      say: (status) => (this.status = status),
      reload: (id) => this.loadMap(id),
      unpublished: async () => {
        this.closeSheet();
        await this.loadResults();
      },
    };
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
