/**
 * The "Choose the map" step of a new battle: the list of the Battles screen turned into a map picker
 * (the screen draws it, this class decides what it shows). Sources are tabs: one per game whose ROM
 * the player imported (its series, then the series' maps, as the campaign lists them), the player's
 * own maps, the demo maps, and the community's published maps.
 */
import type { GameId, MapDef } from '@awm/engine';
import type { MapSummary, PublishedMap } from '@awm/online';
import type { MissionGroup, RomMission } from '@awm/rom';
import { campaignGames, missionsOf, seriesOf, type Series } from '../../game/campaign-list.js';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';
import type { Hint } from '../page.js';
import { missionPreviewText, missionRow, missionsTitleHtml, seriesPreviewText, seriesRows } from '../setup/mission-rows.js';
import { mapPreviewHtml } from '../setup/preview.js';
import type { ListRow } from '../widgets/list.js';
import type { Box } from '../widgets/parts.js';
import type { BattleMap, BattleMapSources } from './battle-windows.js';
import { mapSummaryHtml } from './windows.js';
import { onlineErrorText } from './text.js';

/** What the chooser reads from: the device's maps and ROM missions, and the community's. */
export interface ChooserSources extends BattleMapSources {
  missions: RomMission[];
  /** The first page of the published maps, as the community screen lists them. */
  community(): Promise<MapSummary[]>;
  /** One published map with its board. */
  fetch(id: string): Promise<PublishedMap | null>;
}

export interface ChooserHooks {
  sound(use: string): void;
  armyColor(army: string): number;
  /** The player chose a map. */
  choose(map: BattleMap): void;
  /** Back from the first level: the draft stays as it was. */
  cancel(): void;
  /** Draws the list again with the cursor on `index` (kept where it is when omitted): the level changed, or news arrived. */
  redraw(index?: number): void;
}

type Community = { state: 'loading' } | { state: 'failed'; text: string } | { state: 'ready'; list: MapSummary[] };

const KINDS = ['own', 'demo', 'community'] as const;
type Kind = (typeof KINDS)[number];

/** The tabs: a game per ROM the player imported, then the maps of this device, the demos and the community's. */
export function chooserTabs(games: GameId[]): { id: string; label: string }[] {
  const label: Record<Kind, string> = { own: t('home.myMaps'), demo: t('home.demoMaps'), community: t('online.title') };
  return [...games.map((g) => ({ id: g, label: t(`games.${g}`) })), ...KINDS.map((k) => ({ id: k, label: label[k] }))];
}

const isKind = (id: string): id is Kind => KINDS.some((k) => k === id);

const armiesText = (map: MapDef): string => t('match.armies', { n: map.players.length });

/** A map of a list: its name and number of armies. */
const mapRow = (label: string, armies: number): ListRow => ({
  html: `<span class="ew-name">${esc(label)}</span><span class="ew-count">${esc(t('match.armies', { n: armies }))}</span>`,
  cls: 'mapcard',
});

export class MapChooser {
  private tab: string;
  private level: 'series' | 'maps' = 'series';
  private group: MissionGroup = 'campaign';
  private hard = false;
  private community: Community = { state: 'loading' };
  /** Published maps read for their preview or chosen, by id (null: unreadable). */
  private fetched = new Map<string, PublishedMap | null>();
  private reading = new Set<string>();
  private games: GameId[];

  /** `start`: the tab to open on (the game of the map now chosen); else the player's maps, or the demos. */
  constructor(
    private src: ChooserSources,
    private hooks: ChooserHooks,
    start?: string,
  ) {
    this.games = campaignGames(src.missions);
    const tabs = chooserTabs(this.games);
    this.tab = tabs.find((x) => x.id === start)?.id ?? (src.own.length ? 'own' : 'demo');
    if (this.tab === 'community') this.loadCommunity();
  }

  // ---- What the screen draws.

  tabs(): { tabs: { id: string; label: string }[]; current: string } {
    return { tabs: chooserTabs(this.games), current: this.tab };
  }

  pickTab(id: string): void {
    this.tab = id;
    this.level = 'series';
    this.group = 'campaign';
    this.hard = false;
    if (id === 'community' && this.community.state !== 'ready') this.loadCommunity();
    this.hooks.redraw(0);
  }

  private game(): GameId | null {
    return this.games.find((g) => g === this.tab) ?? null;
  }

  private series(): Series[] {
    const game = this.game();
    return game ? seriesOf(this.src.missions, game) : [];
  }

  private shown(): RomMission[] {
    const game = this.game();
    return game ? missionsOf(this.src.missions, game, this.group, this.hard) : [];
  }

  private hasHard(): boolean {
    return this.series().find((s) => s.group === this.group)?.hard ?? false;
  }

  title(): string {
    if (!this.game()) return esc(t('match.chooseMap'));
    return this.level === 'series' ? esc(t('setup.series')) : missionsTitleHtml(this.group, this.hasHard(), this.hard);
  }

  /** The maps of a tab that is no game: the battle maps, or the published ones. */
  private listed(): BattleMap[] {
    return isKind(this.tab) && this.tab !== 'community' ? this.src[this.tab] : [];
  }

  rows(): ListRow[] {
    if (this.game()) return this.level === 'series' ? seriesRows(this.series()) : this.shown().map((m, i) => missionRow(m, i));
    if (this.tab !== 'community') {
      const maps = this.listed();
      return maps.length ? maps.map((m) => mapRow(m.label, m.map.players.length)) : [{ html: `<span class="ew-name">${esc(t('home.noMyMaps'))}</span>`, cls: 'off' }];
    }
    const c = this.community;
    if (c.state === 'ready') return c.list.length ? c.list.map((m) => mapRow(m.name, m.players)) : [{ html: `<span class="ew-name">${esc(t('online.noResults'))}</span>`, cls: 'off' }];
    return [{ html: `<span class="ew-name">${esc(c.state === 'failed' ? c.text : t('online.loading'))}</span>`, cls: 'off' }];
  }

  preview(i: number, box: Box): string {
    const color = this.hooks.armyColor;
    const game = this.game();
    if (game) {
      if (this.level === 'maps') {
        const m = this.shown()[i];
        return m ? mapPreviewHtml(m.map, { ...missionPreviewText(m), lines: [armiesText(m.map)] }, box, color) : '';
      }
      const s = this.series()[i];
      const first = s ? missionsOf(this.src.missions, game, s.group, false)[0] : undefined;
      return s && first ? mapPreviewHtml(first.map, seriesPreviewText(s), box, color) : '';
    }
    if (this.tab !== 'community') {
      const m = this.listed()[i];
      return m ? this.mapPreview(m, box) : `<p class="ew-ptext">${esc(t('home.noMyMaps'))}</p>`;
    }
    const summary = this.community.state === 'ready' ? this.community.list[i] : undefined;
    if (!summary) return '';
    const full = this.read(summary.id);
    if (!full) return mapSummaryHtml(summary);
    return mapPreviewHtml(full.map, { name: summary.name, sub: t('online.by', { name: summary.owner?.name ?? t('account.deletedPlayer') }), marks: [], lines: [armiesText(full.map)] }, box, color);
  }

  /** A map's preview with its game, its fog and its number of armies. */
  private mapPreview(m: BattleMap, box: Box): string {
    const marks = m.map.fog ? [t('home.fog')] : [];
    return mapPreviewHtml(m.map, { name: m.label, sub: t(`games.${m.map.rules.base}`), marks, lines: [armiesText(m.map)] }, box, this.hooks.armyColor);
  }

  hints(): Hint[] {
    return this.game() && this.level === 'maps' && this.hasHard() ? ['move', 'change', 'ok', 'back', 'tabs'] : ['move', 'ok', 'back', 'tabs'];
  }

  // ---- What the keys and taps do.

  open(i: number): void {
    const game = this.game();
    if (game && this.level === 'series') {
      const s = this.series()[i];
      if (!s) return;
      this.hooks.sound('ui:confirm');
      this.group = s.group;
      this.level = 'maps';
      this.hooks.redraw(0);
      return;
    }
    if (game) {
      const m = this.shown()[i];
      // A mission the engine cannot finish yet makes no battle.
      if (!m?.playable) return;
      this.hooks.sound('ui:confirm');
      return this.hooks.choose({ label: m.name, map: m.map, rom: { missionId: m.id, game: m.game } });
    }
    if (this.tab !== 'community') {
      const m = this.listed()[i];
      if (!m) return;
      this.hooks.sound('ui:confirm');
      return this.hooks.choose(m);
    }
    const summary = this.community.state === 'ready' ? this.community.list[i] : undefined;
    if (!summary) return;
    this.hooks.sound('ui:confirm');
    void this.fetch(summary.id).then((p) => p && this.hooks.choose({ label: p.name, map: p.map, mapId: p.id }));
  }

  /** B: from a series' maps back to the series, else out of the chooser. */
  back(): void {
    if (this.game() && this.level === 'maps') {
      this.level = 'series';
      this.hooks.redraw(Math.max(0, this.series().findIndex((s) => s.group === this.group)));
    } else this.hooks.cancel();
  }

  /** ← → in a series' maps switch Normal / Hard when it has both; false: the screen turns the tabs. */
  side(cursor: number): boolean {
    if (!this.game() || this.level !== 'maps' || !this.hasHard()) return false;
    this.toggleHard(cursor);
    return true;
  }

  toggleHard(cursor: number): void {
    // The same mission in the other difficulty: same place in the table.
    const index = this.shown()[cursor]?.index;
    this.hard = !this.hard;
    this.hooks.sound('ui:menuCursor');
    this.hooks.redraw(Math.max(0, this.shown().findIndex((m) => m.index >= (index ?? 0))));
  }

  // ---- Published maps.

  private loadCommunity(): void {
    this.community = { state: 'loading' };
    this.src.community().then(
      (list) => this.setCommunity({ state: 'ready', list }),
      (e: unknown) => this.setCommunity({ state: 'failed', text: onlineErrorText(e) }),
    );
  }

  private setCommunity(c: Community): void {
    this.community = c;
    if (this.tab === 'community') this.hooks.redraw();
  }

  /** The published map if already read; else reads it (the preview is drawn again when it arrives). */
  private read(id: string): PublishedMap | null {
    if (!this.fetched.has(id) && !this.reading.has(id)) {
      this.reading.add(id);
      void this.fetch(id).then(() => {
        this.reading.delete(id);
        this.hooks.redraw();
      });
    }
    return this.fetched.get(id) ?? null;
  }

  private async fetch(id: string): Promise<PublishedMap | null> {
    const known = this.fetched.get(id);
    if (known) return known;
    try {
      const map = await this.src.fetch(id);
      this.fetched.set(id, map);
      return map;
    } catch {
      this.fetched.set(id, null);
      return null;
    }
  }
}
