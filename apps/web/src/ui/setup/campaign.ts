import type { AiLevel } from '@awm/ai';
import { isRankedGroup, type GameId } from '@awm/engine';
import { missionContentOf, missionRunLevel, type MissionContent } from '@awm/online';
import { readSave, RomError, type MissionGroup, type MissionIssue, type RomMission } from '@awm/rom';
import type { SceneSource } from '../../brand/title-scene.js';
import { campaignGames, missionsOf, seriesOf, type Series } from '../../game/campaign-list.js';
import { draftFor, gameSetup, type SetupDraft } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { armyName } from '../../names.js';
import type { MissionBoards } from '../../online/mission-runs.js';
import { loadRecords } from '../../records.js';
import { loadKits, loadMissions, saveMissions } from '../../rom/store.js';
import { esc } from '../dom.js';
import { acceptAttr } from '../import-screen.js';
import { objectiveLines } from '../objectives.js';
import { parLines, rankHtml, recordLines } from '../rank.js';
import type { Hint } from '../page.js';
import type { ListRow } from '../widgets/list.js';
import type { Box } from '../widgets/parts.js';
import { MissionBoardWindow, stateNote } from './mission-board.js';
import { PickScreen, type PickHooks } from './pick-screen.js';
import { mapPreviewHtml } from './preview.js';


function issueText(i: MissionIssue): string {
  switch (i.type) {
    case 'structures':
      return t('rom.issues.structures', { list: i.kinds.map((k) => t(`rom.structures.${k}`)).join(', ') });
    case 'dayLimit':
      return t('rom.issues.dayLimit', { n: i.days });
    case 'timeLimit':
      return t('rom.issues.timeLimit', { n: i.minutes });
    case 'twoFronts':
      return t(i.second ? 'rom.issues.twoFrontsSecond' : 'rom.issues.twoFronts');
    case 'cargo':
    case 'objectiveUnread':
    case 'scenesUnplaced':
      return t(`rom.issues.${i.type}`, { n: i.count });
    default:
      return t(`rom.issues.${i.type}`);
  }
}

/** What the campaign screen needs from the app: starting a game, and the missions' leaderboards. */
export interface CampaignHooks extends PickHooks {
  boards: MissionBoards;
}

/** A list of notes under its title (none: the window's title names it). */
const notesHtml = (title: string | null, lines: string[]) =>
  lines.length ? `<div class="ew-notes">${title === null ? '' : `<p>${esc(title)}</p>`}<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>` : '';

/** A warning the player should see in the list: parts of the mission that do not play as in the game. */
const warns = (m: RomMission) => m.issues.some((i) => i.type === 'structures' || i.type === 'objectiveUnread');

/** Where the player last opened a mission, during this visit: the campaigns open there again. */
let lastPlace: { game: GameId; group: MissionGroup; hard: boolean } | null = null;

/**
 * The campaign: the missions of the player's ROMs, sorted as the games do.
 * Tabs are the games; the list shows the game's series (campaign, training,
 * War Room... with their number of missions), then the numbered missions of
 * the chosen series with ← → switching Normal / Hard. A on a mission opens
 * its setup window (what to know, armies, COs, rules, play). The last line
 * of the series reads the Design Room maps of a save file.
 */
export class CampaignScreen extends PickScreen {
  private missions: RomMission[] = [];
  private game: GameId | null = null;
  private level: 'series' | 'missions' = 'series';
  private group: MissionGroup = 'campaign';
  private hard = false;
  private status = '';
  /** Best results on this device, read when the screen opens (a game won since then reopens it). */
  private records = loadRecords();

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private campaign: CampaignHooks,
  ) {
    super(root, platform, source, 'ew-campaign', campaign);
    this.el.insertAdjacentHTML('beforeend', `<input type="file" class="savefile"${acceptAttr('.sav,.dsv,.srm,.fla,.bin')} hidden>`);
    this.el.addEventListener('change', this.onFile);
    this.refresh(0);
    this.begin();
    void this.reloadMissions();
  }

  /** Missions read again from the device (a ROM was imported or read again elsewhere). */
  async reloadMissions(): Promise<void> {
    const list = await loadMissions();
    if (this.gone) return;
    this.setMissions(list);
  }

  /** Texts changed (language): everything is drawn again. */
  render(): void {
    if (!this.gone && !this.sheet) this.refresh(this.list.index);
  }

  /**
   * The first time, the screen opens on the missions of the series last played (else the first
   * game's first series), the cursor on the next mission to win: Campaign, the mission, Play.
   */
  private setMissions(list: RomMission[]): void {
    this.missions = list;
    const games = campaignGames(list);
    const fresh = !this.game || !games.includes(this.game);
    if (fresh) {
      const last = lastPlace && games.includes(lastPlace.game) ? lastPlace : null;
      this.game = last?.game ?? games[0] ?? null;
      const series = this.series().find((s) => s.group === last?.group) ?? this.series()[0];
      this.level = series ? 'missions' : 'series';
      if (series) this.group = series.group;
      this.hard = !!(last && series?.group === last.group && series.hard && last.hard);
    }
    if (this.sheet) return;
    this.refresh(fresh ? this.nextMission() : this.level === 'series' ? 0 : this.list.index);
  }

  /** The first mission of the list without a record on this device (the first when all are won). */
  private nextMission(): number {
    if (this.level !== 'missions') return 0;
    return Math.max(0, this.shown().findIndex((m) => m.playable && !this.records[m.id]));
  }

  private series(): Series[] {
    return this.game ? seriesOf(this.missions, this.game) : [];
  }

  private shown(): RomMission[] {
    return this.game ? missionsOf(this.missions, this.game, this.group, this.hard) : [];
  }

  private hasHard(): boolean {
    return this.series().find((s) => s.group === this.group)?.hard ?? false;
  }

  protected tabs() {
    return { tabs: campaignGames(this.missions).map((g) => ({ id: g, label: t(`games.${g}`) })), current: this.game ?? '' };
  }

  protected pickTab(id: string): void {
    this.game = id as GameId;
    this.level = 'series';
    this.refresh(0);
  }

  protected title(): string {
    if (this.level === 'series') return esc(t('setup.series'));
    const name = esc(t(`rom.groups.${this.group}`));
    if (!this.hasHard()) return name;
    const mode = esc(t(this.hard ? 'rom.hard' : 'setup.normal'));
    return `${name}<button class="ew-toggle${this.hard ? ' on' : ''}" data-cmd="toggle" aria-label="${esc(t('setup.difficulty'))}"><i class="ew-arr l"></i>${mode}<i class="ew-arr"></i></button>`;
  }

  protected rows(): ListRow[] {
    if (this.level === 'missions') {
      return this.shown().map((m, i) => {
        const rec = this.records[m.id];
        const flag = warns(m) || !m.playable ? '<span class="ew-flag">!</span>' : '';
        return {
          html: `<span class="ew-num">${String(i + 1).padStart(2, '0')}</span><span class="ew-name">${esc(m.name)}</span>${flag}${rec ? rankHtml(rec.rank) : ''}`,
          cls: `mapcard${m.playable ? '' : ' off'}`,
        };
      });
    }
    const series = this.series().map((s) => ({
      html: `<span class="ew-name">${esc(t(`rom.groups.${s.group}`))}</span><span class="ew-count">${s.count}</span>`,
    }));
    return [...series, { html: `<span class="ew-name">${esc(t('rom.loadSave'))}</span>`, cls: 'ew-action' }];
  }

  protected preview(i: number, box: Box): string {
    const color = this.campaign.armyColor;
    if (this.level === 'missions') {
      const m = this.shown()[i];
      if (!m) return '';
      const marks = [m.hard ? t('rom.hard') : '', m.map.fog ? t('home.fog') : '', m.playable ? '' : t('rom.notPlayable')].filter(Boolean);
      const rec = this.records[m.id];
      const lines = rec ? recordLines(rec) : parLines(m);
      return mapPreviewHtml(m.map, { name: m.name, sub: m.chapter ? armyName(m.chapter) : undefined, marks, lines }, box, color);
    }
    const s = this.series()[i];
    const first = s && this.game ? missionsOf(this.missions, this.game, s.group, false)[0] : undefined;
    if (!s || !first) {
      const text = this.status || t(this.missions.length ? 'rom.hint' : 'rom.none');
      return `<p class="ew-ptext" role="status">${esc(text)}</p>`;
    }
    const marks = s.hard ? [t('setup.hardToo')] : [];
    return mapPreviewHtml(first.map, { name: t(`rom.groups.${s.group}`), sub: t('setup.count', { n: s.count }), marks }, box, color);
  }

  protected override hints(): Hint[] {
    return this.level === 'missions' && this.hasHard() ? ['move', 'change', 'ok', 'back', 'tabs'] : ['move', 'ok', 'back', 'tabs'];
  }

  protected override side(dir: 1 | -1): void {
    if (this.level === 'series') super.side(dir);
    else if (this.hasHard()) this.toggleHard();
  }

  protected override command(cmd: string): void {
    if (cmd === 'toggle') this.toggleHard();
  }

  protected open(i: number): void {
    if (this.level === 'series') {
      const s = this.series()[i];
      this.campaign.sound('ui:confirm');
      if (!s) {
        this.part('.savefile').click();
        return;
      }
      this.group = s.group;
      this.level = 'missions';
      this.refresh(0);
      return;
    }
    const m = this.shown()[i];
    if (!m || !this.game) return;
    this.campaign.sound('ui:confirm');
    lastPlace = { game: this.game, group: this.group, hard: this.hard };
    this.openMission(m, draftFor(m.id, m.map, { base: m.game, humans: m.humans }));
  }

  /** The setup window of a mission; a ranked one has its leaderboard and says whether the game counts for it. */
  private openMission(m: RomMission, draft: SetupDraft): void {
    const team = m.map.players[0]?.team ?? 1;
    const mission = isRankedGroup(m.group);
    // A mission always says what wins it; a free map only when it differs from the usual rules.
    const goals = mission || m.map.objectives?.length || m.map.events?.length || m.map.captureLimit ? objectiveLines(m.map, team) : [];
    // The short window's objectives need no heading: they come first, under the mission's name.
    const notes = notesHtml(mission ? null : t('objectives.title'), goals) + notesHtml(t('rom.warnings'), m.issues.map(issueText));
    const content = missionContentOf(m);
    const note = content ? { note: (d: SetupDraft) => this.boardNote(content, d) } : {};
    this.openSetup(draft, { title: m.name, notes, playable: m.playable, mission, ...note }, this.campaign, content ? (d) => this.openBoard(m, d) : undefined);
  }

  /** Whether the game as set up counts for the leaderboard, and why not. */
  private boardNote(content: MissionContent, d: SetupDraft): string {
    const level = missionRunLevel(gameSetup(d, 0), content);
    if (!level) return t('missionBoard.changed');
    return stateNote(this.campaign.boards.state()) ?? t('missionBoard.counts', { level: t(`aiLevels.${level}`) });
  }

  /** The leaderboard window, at the level the draft's computer plays; it goes back to the setup with the same draft. */
  private openBoard(m: RomMission, draft: SetupDraft): void {
    const level: AiLevel = draft.aiLevel.find((_, i) => draft.ai[i]) ?? 'normal';
    this.openWindow((el) => new MissionBoardWindow(el, m, level, this.campaign.boards, {
      back: () => this.openMission(m, draft),
      sound: this.campaign.sound,
      changed: () => this.showHints(),
    }));
  }

  protected override deeper(): boolean {
    return this.level === 'missions';
  }

  protected back(): void {
    if (this.level === 'missions') {
      this.level = 'series';
      this.refresh(Math.max(0, this.series().findIndex((s) => s.group === this.group)));
    } else this.campaign.back();
  }

  private toggleHard(): void {
    // The same mission in the other difficulty: same place in the table.
    const index = this.shown()[this.list.index]?.index;
    this.hard = !this.hard;
    this.campaign.sound('ui:menuCursor');
    const at = this.shown().findIndex((m) => m.index >= (index ?? 0));
    this.refresh(Math.max(0, at));
  }

  /** Design Room maps of a save file; the ROM of that game must have been loaded once (its tile table). */
  private async loadSave(file: File): Promise<void> {
    this.status = t('rom.readingSave');
    this.refresh(this.list.index);
    try {
      const info = readSave(new Uint8Array(await file.arrayBuffer()), await loadKits());
      this.status = t(info.missions.length ? 'rom.saveLoaded' : 'rom.saveEmpty', { game: t(`games.${info.game}`), n: info.missions.length });
      try {
        await saveMissions(info.missions, undefined, [`${info.game}:save`]);
      } catch {
        this.status += ' — ' + t('rom.errors.storage');
      }
      if (this.gone) return;
      this.missions = [...this.missions.filter((m) => m.game !== info.game || m.group !== 'design'), ...info.missions];
      if (info.missions.length) this.game = info.game;
    } catch (e) {
      this.status = e instanceof RomError ? t(`rom.errors.${e.code}`) : t('rom.errors.notSave');
    }
    if (this.gone) return;
    this.level = 'series';
    // The cursor stays on the last line, where the status shows.
    this.refresh(this.series().length);
  }

  private onFile = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.classList.contains('savefile') ? input.files?.[0] : undefined;
    if (file) void this.loadSave(file);
  };
}
