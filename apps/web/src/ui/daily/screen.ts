/**
 * The challenge of the day's screen of the main menu. Two tabs: today's challenge, whose page is the tab
 * (Back leaves the screen; its one-row list shows only while loading or after an error), and the previous
 * ones, newest first, in pages. A page holds who plays around the map,
 * the level and its podium, Play, that level's leaderboard and the marks. Past 4:00 (Paris) the next tap reads again.
 */
import type { AiLevel } from '@awm/ai';
import { challengeDay, OnlineError, type ChallengeSummary, type LeaderboardEntry, type OnlineService, type PublishedMap } from '@awm/online';
import type { SceneSource } from '../../brand/title-scene.js';
import type { InProgressGame } from '../../game/in-progress.js';
import { t } from '../../i18n/index.js';
import { minimapHtml } from '../../render/thumbnail.js';
import { esc } from '../dom.js';
import { matchupHtml, matchupLayout, matchupSides, miniRoom, type Portrait } from '../matchup.js';
import { loadBoard, loadMapPage, MAP_TABS, sendRating, stepOnMap, type MapPage, type MapTab } from '../online/map-page.js';
import { onlineErrorText } from '../online/text.js';
import { minimapTile, PODIUM_LIST_SHARE } from '../setup/layout.js';
import { RestedAnswers } from '../rested.js';
import { PickScreen, type ScreenHooks } from '../setup/pick-screen.js';
import { isTall, type Fit, type Insets } from '../viewport.js';
import type { Box } from '../widgets/parts.js';
import { FormWindow, type FormSpec } from '../widgets/form.js';
import type { ListRow } from '../widgets/list.js';
import { challengeName } from './label.js';
import { challengeSpec } from './page.js';
import { challengePreviewHtml, DAILY_PAGE, DAILY_TABS, dailyEntries, dailyRow, missingText, nextText, todayOf, type DailyList, type DailyTab } from './view.js';

export interface DailyHooks extends ScreenHooks {
  /** Starts a ranked game on a challenge, at `level`. */
  play(m: PublishedMap, level: AiLevel): Promise<void>;
  /** The game in progress that Play would replace, or null. */
  inProgress(): InProgressGame | null;
  /** Signing in, which leads back to the page of the challenge `id`. */
  signIn(id: string): void;
  portrait: Portrait;
  armyColor(army: string): number;
  now(): Date;
}

export class DailyScreen extends PickScreen {
  /** The preview has who plays: it takes more than a map's. */
  protected override previewMax = 192;
  protected override listShare = PODIUM_LIST_SHARE;
  private tab: DailyTab = 'today';
  private data: DailyList = { list: null, more: false, day: '' };
  private level: AiLevel = 'normal';
  private shown: MapPage | null = null;
  private form: FormWindow | null = null;
  /** The maps read so far, by id: their minimap and COs show in the preview. */
  private maps = new Map<string, PublishedMap>();
  /** The previews' leaderboards, by challenge and level. */
  private readonly boards = new RestedAnswers<readonly LeaderboardEntry[]>(() => this.redrawPreview());
  private status = '';
  private busy = false;
  private unsubscribe: () => void;

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    readonly service: OnlineService,
    private app: DailyHooks,
  ) {
    super(root, platform, source, 'ew-online ew-daily', app);
    this.unsubscribe = service.onUserChange(() => void this.browse());
    this.refresh(0);
    this.begin();
  }

  override destroy(): void {
    this.unsubscribe();
    this.boards.destroy();
    super.destroy();
  }

  /** Reads the newest challenges again; today's page opens over its tab. */
  browse(): Promise<void> {
    return this.run(async () => {
      const day = challengeDay(this.app.now());
      this.data = { list: null, more: false, day };
      const list = await this.service.challenges({ limit: DAILY_PAGE });
      this.data = { list, more: list.length === DAILY_PAGE, day };
      const today = todayOf(this.data);
      if (today && this.tab === 'today') await this.loadPage(today.id);
    });
  }

  /** The page of the challenge just played (or left to sign in), on the leaderboard of `level` when given. */
  openChallenge(id: string, level?: AiLevel): Promise<void> {
    if (level) this.level = level;
    this.tab = 'previous';
    return this.browse().then(() =>
      this.run(async () => {
        if (todayOf(this.data)?.id === id) this.tab = 'today';
        // The tabs and the cursor behind the page: B comes back to this challenge's row.
        this.refresh(Math.max(0, this.entries().findIndex((e) => e.kind === 'challenge' && e.challenge.id === id)));
        await this.loadPage(id, level ? 'board' : 'map');
      }),
    );
  }

  /** Draws everything again; a late answer of the service after leaving draws nothing. */
  private render(): void {
    if (this.gone) return;
    if (this.form) this.form.update(this.spec());
    else this.refresh(this.list.index);
  }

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
    this.openToday();
  }

  /**
   * Today's tab is today's page: it opens once nothing else is being read. Not over an error, which the
   * row under it lets the player try again.
   */
  private openToday(): void {
    const today = todayOf(this.data);
    if (this.gone || this.busy || this.sheet || this.status || this.tab !== 'today' || !today) return;
    void this.run(() => this.loadPage(today.id));
  }

  private async loadPage(id: string, tab?: MapTab): Promise<void> {
    const before = this.shown?.map.id === id ? this.shown : null;
    const asked = this.tab;
    const page = await loadMapPage(this.service, id, { level: this.level, fixBugs: [], tab: tab ?? before?.tab ?? 'map' }, before);
    this.maps.set(id, page.map);
    // The other tab was picked while the page was read: that choice stands.
    if (!this.gone && this.tab === asked) this.show(page);
  }

  /** True when a new day's challenge has opened since the list was read: it is read again, on today's tab. */
  private outdated(): boolean {
    if (this.busy || !this.data.day || this.data.day === challengeDay(this.app.now())) return false;
    if (this.sheet) this.closeSheet();
    this.tab = 'today';
    void this.browse();
    return true;
  }

  // ---- The list.

  private entries() {
    return dailyEntries(this.data, this.tab, this.busy);
  }

  protected tabs() {
    return { tabs: DAILY_TABS.map((id) => ({ id, label: t(`daily.tabs.${id}`) })), current: this.tab };
  }

  protected pickTab(id: string): void {
    if (this.sheet) this.closeSheet();
    this.tab = DAILY_TABS.find((tab) => tab === id) ?? 'today';
    if (this.outdated()) return;
    if (!this.busy) this.status = '';
    this.refresh(0);
    this.openToday();
  }

  protected title(): string {
    return esc(t(`daily.tabs.${this.tab}`));
  }

  protected rows(): ListRow[] {
    return this.entries().map(dailyRow);
  }

  protected preview(i: number, box: Box): string {
    const e = this.entries()[i];
    if (e?.kind === 'challenge') return this.challengePreview(e.challenge, box);
    this.boards.leave();
    const status = this.busy ? t('online.loading') : this.status;
    const head = status ? `<p class="ew-ptext ew-status" role="status">${esc(status)}</p>` : '';
    const missing = this.data.list && this.tab === 'today' && !todayOf(this.data);
    const about = missing || !this.service.remote ? missingText(this.service.remote) : t('daily.about');
    return `${head}<p class="ew-ptext">${esc(about)}</p>${this.tab === 'today' && !this.busy ? `<p class="ew-ptext ew-dim">${esc(nextText(this.app.now()))}</p>` : ''}`;
  }

  /**
   * A row's preview, its map and leaderboard read once the cursor has rested there (not while the screen
   * reads something else). The screen's wait or error takes the podium's place: no line is added.
   */
  private challengePreview(c: ChallengeSummary, box: Box): string {
    let board: readonly LeaderboardEntry[] | string | null = null;
    if (this.busy) this.boards.leave();
    else {
      const level = this.level;
      board = this.boards.show(`${c.id}|${level}`, () => this.readPreview(c.id, level));
    }
    const { armyColor, portrait } = this.app;
    const look = { box, scale: this.view.fit.scale, armyColor, portrait, map: this.maps.get(c.id) ?? null };
    return challengePreviewHtml(c, { ...look, level: this.level, board: (!this.busy && this.status) || board, me: this.service.user() });
  }

  /** The map first, kept for itself: a leaderboard that fails still leaves who plays. A challenge has no bug fixes. */
  private async readPreview(id: string, level: AiLevel): Promise<LeaderboardEntry[]> {
    if (!this.maps.has(id)) {
      const map = await this.service.get(id);
      if (!map) throw new OnlineError('notFound');
      this.maps.set(id, map);
    }
    return this.service.leaderboard(id, level, undefined, false);
  }

  /** Who plays around the map, the latter at the largest whole size `room` leaves it. */
  private matchup(m: PublishedMap, room: { width: number; height: number }): string {
    const sides = matchupSides(m.map.players);
    const layout = matchupLayout(sides, { target: isTall(this.view.fit) ? 36 : 32, room: 46 }, this.view.fit.scale);
    const tile = minimapTile(m.map, { w: miniRoom(layout, room.width), h: Math.min(48, room.height) });
    return matchupHtml(sides, layout, minimapHtml(m.map, tile), this.app);
  }

  protected open(i: number): void {
    const e = this.entries()[i];
    if (!e || e.kind === 'none' || this.busy || this.outdated()) return;
    this.hooks.sound('ui:confirm');
    if (e.kind === 'challenge') void this.run(() => this.loadPage(e.challenge.id, 'map'));
    else if (e.kind === 'more') void this.older();
    else void this.browse();
  }

  private older(): Promise<void> {
    return this.run(async () => {
      const list = this.data.list ?? [];
      const next = await this.service.challenges({ limit: DAILY_PAGE, offset: list.length });
      // A challenge opened meanwhile shifts the pages by one: none is listed twice.
      const known = new Set(list.map((c) => c.id));
      this.data = { ...this.data, list: [...list, ...next.filter((c) => !known.has(c.id))], more: next.length === DAILY_PAGE };
    });
  }

  protected back(): void {
    this.app.back();
  }

  // ---- The page.

  private spec(): FormSpec {
    const page = this.shown;
    if (!page) throw new Error('no page to draw');
    const won = this.data.list?.find((c) => c.id === page.map.id) ?? null;
    // Wide, the matchup has one of the page's two columns.
    const width = this.sheetBox.w - 16;
    const wide = !isTall(this.view.fit);
    const matchup = this.matchup(page.map, wide ? { width: (width - 8) / 2, height: 38 } : { width, height: 48 });
    return challengeSpec(page, this.service.user(), this.status, { matchup, won, now: this.app.now(), loading: this.busy, wide });
  }

  private show(page: MapPage): void {
    this.shown = page;
    if (this.form) return this.form.update(this.spec());
    this.openWindow((el) => {
      this.form = new FormWindow(el, this.spec(), {
        step: (id, dir) => this.step(id, dir),
        tab: (id) => this.turnTab(id),
        press: (id) => this.press(id),
        close: () => {
          this.hooks.sound('ui:close');
          if (this.tab === 'today') this.back();
          else this.closeSheet();
        },
        sound: this.hooks.sound,
        changed: () => this.showHints(),
      });
      return this.form;
    });
  }

  /** Today's page is the screen's first level: the browser's Back leaves the screen, after any question over it. */
  override stepBack(): boolean {
    if (this.tab === 'today' && this.sheet && !this.asking) return false;
    return super.stepBack();
  }

  protected override closeSheet(): void {
    // What the page read of its leaderboard is newer than what the preview holds.
    if (this.shown) this.boards.keep(`${this.shown.map.id}|${this.shown.level}`, this.shown.board);
    this.form = null;
    this.shown = null;
    this.status = '';
    super.closeSheet();
    this.refresh(this.list.index);
  }

  private turnTab(id: string): void {
    if (!this.shown || this.outdated()) return;
    this.shown.tab = MAP_TABS.find((tab) => tab === id) ?? 'map';
    this.status = '';
    this.render();
  }

  private step(id: string, dir: 1 | -1): void {
    const page = this.shown;
    if (this.busy || !page || this.outdated()) return;
    if (stepOnMap(page, id, dir)) {
      this.level = page.level;
      void this.run(async () => {
        try {
          await loadBoard(this.service, page);
        } catch (e) {
          // The entries held are another level's: none is shown for this one.
          page.board = null;
          throw e;
        }
      });
    } else this.render();
  }

  private press(id: string): void {
    const page = this.shown;
    if (this.busy || !page || this.outdated()) return;
    if (id === 'ranked') this.startGame(page);
    else if (id === 'signIn') this.app.signIn(page.map.id);
    else if (id === 'sendRating')
      sendRating(page, { service: this.service, run: (f) => this.run(f), reload: (i) => this.loadPage(i), say: (s) => (this.status = s) });
  }

  /** Play: asked first when another game is in progress. */
  private startGame(page: MapPage): void {
    this.startOver(this.app.inProgress(), challengeName(page.map.dailyOn ?? ''), () => void this.run(() => this.app.play(page.map, page.level)));
  }

  /** The page's faces and minimap are drawn for the window's size. */
  protected override arrange(fit: Fit, insets: Insets): number {
    const plate = super.arrange(fit, insets);
    if (this.shown) this.form?.update(this.spec());
    return plate;
  }
}
