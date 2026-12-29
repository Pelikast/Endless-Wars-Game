/**
 * The challenge of the day's screen of the main menu. Two tabs: today's challenge, whose page opens
 * over the list, and the previous ones, newest first, in pages. A page holds who plays around the map,
 * the level and its podium, Play, that level's leaderboard and the marks. Past 4:00 (Paris) the next tap reads again.
 */
import type { AiLevel } from '@awm/ai';
import { challengeDay, type ChallengeSummary, type OnlineService, type PublishedMap } from '@awm/online';
import type { SceneSource } from '../../brand/title-scene.js';
import type { InProgressGame } from '../../game/in-progress.js';
import { t } from '../../i18n/index.js';
import { minimapHtml } from '../../render/thumbnail.js';
import { esc } from '../dom.js';
import { matchupHtml, matchupLayout, matchupSides, miniRoom, type Portrait } from '../matchup.js';
import { loadBoard, loadMapPage, MAP_TABS, sendRating, stepOnMap, type MapPage, type MapTab } from '../online/map-page.js';
import { onlineErrorText } from '../online/text.js';
import { minimapTile } from '../setup/layout.js';
import { PickScreen, type ScreenHooks } from '../setup/pick-screen.js';
import { isTall, type Fit, type Insets } from '../viewport.js';
import type { Box } from '../widgets/parts.js';
import { FormWindow, type FormSpec } from '../widgets/form.js';
import type { ListRow } from '../widgets/list.js';
import { challengeName } from './label.js';
import { challengeSpec } from './page.js';
import { challengeFactsHtml, DAILY_PAGE, DAILY_TABS, dailyEntries, dailyRow, missingText, nextText, todayOf, wonText, type DailyList, type DailyTab } from './view.js';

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
  private tab: DailyTab = 'today';
  private data: DailyList = { list: null, more: false, day: '' };
  private level: AiLevel = 'normal';
  private shown: MapPage | null = null;
  private form: FormWindow | null = null;
  /** The maps read so far, by id: their minimap and COs show in the preview. */
  private maps = new Map<string, PublishedMap>();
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
    if (!this.outdated()) this.refresh(0);
  }

  protected title(): string {
    return esc(t(`daily.tabs.${this.tab}`));
  }

  protected rows(): ListRow[] {
    return this.entries().map(dailyRow);
  }

  protected preview(i: number, box: Box): string {
    const e = this.entries()[i];
    const status = this.busy ? t('online.loading') : this.status;
    const head = status ? `<p class="ew-ptext ew-status" role="status">${esc(status)}</p>` : '';
    if (e?.kind === 'challenge') return `${head}${this.summaryHtml(e.challenge, box)}`;
    const missing = this.data.list && this.tab === 'today' && !todayOf(this.data);
    const about = missing || !this.service.remote ? missingText(this.service.remote) : t('daily.about');
    return `${head}<p class="ew-ptext">${esc(about)}</p>${this.tab === 'today' && !this.busy ? `<p class="ew-ptext ew-dim">${esc(nextText(this.app.now()))}</p>` : ''}`;
  }

  private summaryHtml(c: ChallengeSummary, box: Box): string {
    const map = this.maps.get(c.id);
    const won = c.wonLevels.length ? `<p class="ew-ptext ew-mark">${esc(wonText(c))}</p>` : '';
    const who = map ? this.matchup(map, { width: box.w - 16, height: box.h / 2 }) : '';
    const next = this.tab === 'today' ? `<p class="ew-ptext ew-dim">${esc(nextText(this.app.now()))}</p>` : '';
    return `<p class="ew-pname">${esc(challengeName(c.dailyOn))}</p>${challengeFactsHtml(map ?? c)}${who}${won}${next}`;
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
          this.closeSheet();
        },
        sound: this.hooks.sound,
        changed: () => this.showHints(),
      });
      return this.form;
    });
  }

  protected override closeSheet(): void {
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
