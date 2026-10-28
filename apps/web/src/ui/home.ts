import { GAMES, type GameId, type MapDef } from '@awm/engine';
import { readSave, RomError, type MissionGroup, type MissionIssue, type RomMission } from '@awm/rom';
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { rulesFor, type GameSetup } from '../game/session.js';
import { t } from '../i18n/index.js';
import { DEMO_MAPS } from '../maps/index.js';
import { armyName, coLabel } from '../names.js';
import { loadKits, loadMissions, saveMissions } from '../rom/store.js';
import { importRom } from '../rom/import.js';
import type { BoardTheme } from '../render/theme.js';
import type { SavedMap } from '../editor/store.js';
import { esc, focusNav, hex } from './dom.js';
import { objectiveLines } from './objectives.js';
import { rulesHtml } from './game-ui.js';
import { thumbnailHtml } from '../render/thumbnail.js';
import { consoleStyle } from './console.js';
import { pageHtml } from './page.js';

export interface HomeHooks {
  start(setup: GameSetup): void;
  resume(): void;
  hasSave(): boolean;
  settingsHtml(): string;
  onSettingsClick(el: HTMLElement): void;
  /** A ROM was imported: its graphics, music and battle screen may have changed. */
  romsChanged(): void;
  /** Opens the editor on a copy of a map (null: a new map); `id` keeps saving to that stored map. */
  edit(map: MapDef | null, id?: string): void;
  myMaps(): Promise<SavedMap[]>;
  removeMap(id: string): Promise<void>;
  /** Maps shared by players, sign-in and leaderboards. */
  online(): void;
  /** Back to the main menu. */
  back(): void;
}

/**
 * The pages of the main menu built on the game setup: `campaign` (missions of
 * the player's ROMs), `versus` (free battle on a map: map, base game, armies,
 * COs, computer players) and `maps` (the editor's maps: new, edit, delete).
 */
export type SetupMode = 'campaign' | 'versus' | 'maps';

/** CO keys a player can pick: every CO of every game ("aw2:andy", "awds:andy"...), base game first. */
export function coChoices(base: GameId): string[] {
  const { rules } = rulesFor(DEMO_MAPS.island!, base);
  const order = (k: string) => (k.startsWith(`${base}:`) ? 0 : 1);
  return Object.keys(rules.cos).sort((a, b) => order(a) - order(b) || a.localeCompare(b));
}

const GROUPS: MissionGroup[] = ['campaign', 'training', 'warRoom', 'versus', 'design'];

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
      return t(`rom.issues.${i.type}`, { n: i.count });
    default:
      return t(`rom.issues.${i.type}`);
  }
}

/** Title screen: demo map or mission from the player's ROM, base game and COs, then Play. */
export class HomeScreen {
  private mapId = 'island';
  private map: MapDef = DEMO_MAPS.island!;
  /** Missions extracted from the player's ROMs (IndexedDB). */
  private missions: RomMission[] = [];
  private mission: RomMission | null = null;
  private romGame: GameId | null = null;
  private romGroup: MissionGroup = 'campaign';
  private romStatus = '';
  private base: GameId = 'awds';
  private cos: (string | null)[] = [];
  private tagCos: (string | null)[] = [];
  /** Who plays each army: the first is human, the others the computer, by default. */
  private ai: boolean[] = [];
  private aiLevel: AiLevel[] = [];
  private modal: 'rules' | 'settings' | null = null;
  /** Maps made in the editor on this device. */
  private myMaps: SavedMap[] = [];
  /** Destroyed: late answers (missions, maps) must not draw over the next screen. */
  private closed = false;

  constructor(
    private root: HTMLElement,
    private theme: BoardTheme,
    private hooks: HomeHooks,
    readonly mode: SetupMode = 'versus',
  ) {
    this.pickMap('island');
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
    void hooks.myMaps().then((list) => {
      this.myMaps = list;
      this.render();
    });
    void loadMissions().then((list) => {
      this.setMissions(list);
      this.render();
    });
  }

  private setMissions(list: RomMission[]): void {
    this.missions = list.sort((a, b) => a.game.localeCompare(b.game) || a.index - b.index || Number(a.hard) - Number(b.hard));
    if (!this.romGame || !list.some((m) => m.game === this.romGame)) this.romGame = list[0]?.game ?? null;
    // The campaign page opens on the first mission of the first game.
    if (this.mode === 'campaign' && !this.mission) {
      const first = this.missions.find((m) => m.game === this.romGame && m.group === this.romGroup) ?? this.missions[0];
      if (first) this.pickMission(first.id);
    }
  }

  /** Missions read again from the device (a ROM was imported or read again elsewhere). */
  async reloadMissions(): Promise<void> {
    this.setMissions(await loadMissions());
    this.render();
  }

  private async loadRom(file: File): Promise<void> {
    this.romStatus = t('rom.reading');
    this.render();
    try {
      const r = await importRom({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      this.romStatus = t('rom.loaded', { game: t(`games.${r.game}`), n: r.missions });
      if (!r.kept) this.romStatus += ' — ' + t('import.notKept');
      this.hooks.romsChanged();
      this.setMissions(await loadMissions());
      this.romGame = r.game;
      this.romGroup = 'campaign';
    } catch (e) {
      this.romStatus = e instanceof RomError ? t(`rom.errors.${e.code}`) : t('rom.errors.unknown');
    }
    this.render();
  }

  /** Design Room maps of a save file; the ROM of that game must have been loaded once (its tile table). */
  private async loadSave(file: File): Promise<void> {
    this.romStatus = t('rom.readingSave');
    this.render();
    try {
      const info = readSave(new Uint8Array(await file.arrayBuffer()), await loadKits());
      this.romStatus = t(info.missions.length ? 'rom.saveLoaded' : 'rom.saveEmpty', { game: t(`games.${info.game}`), n: info.missions.length });
      try {
        await saveMissions(info.missions, undefined, [`${info.game}:save`]);
      } catch {
        this.romStatus += ' — ' + t('rom.errors.storage');
      }
      this.setMissions([...this.missions.filter((m) => m.game !== info.game || m.group !== 'design'), ...info.missions]);
      if (info.missions.length) {
        this.romGame = info.game;
        this.romGroup = 'design';
      }
    } catch (e) {
      this.romStatus = e instanceof RomError ? t(`rom.errors.${e.code}`) : t('rom.errors.notSave');
    }
    this.render();
  }

  private pickMission(id: string): void {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return;
    this.mission = m;
    this.mapId = m.id;
    this.map = m.map;
    this.base = m.game;
    this.ai = m.map.players.map((_, i) => i > 0 && !m.humans?.includes(i));
    this.aiLevel = m.map.players.map((_, i) => this.aiLevel[i] ?? 'normal');
    this.defaultCos();
  }

  private romHtml(): string {
    const games = GAMES.filter((g) => this.missions.some((m) => m.game === g));
    const gameChips = games
      .map((g) => `<button class="chip${g === this.romGame ? ' on' : ''}" data-cmd="romGame" data-id="${g}">${esc(t(`games.${g}`))}</button>`)
      .join('');
    const inGame = this.missions.filter((m) => m.game === this.romGame);
    const groupChips = GROUPS.filter((g) => inGame.some((m) => m.group === g))
      .map((g) => `<button class="chip${g === this.romGroup ? ' on' : ''}" data-cmd="romGroup" data-id="${g}">${esc(t(`rom.groups.${g}`))}</button>`)
      .join('');
    const cards = inGame
      .filter((m) => m.group === this.romGroup)
      .map((m) => {
        const warn = m.issues.some((i) => i.type === 'structures' || i.type === 'objectiveUnread');
        const badges = [
          m.hard ? `<span class="badge">${esc(t('rom.hard'))}</span>` : '',
          m.map.fog ? `<span class="badge">${esc(t('home.fog'))}</span>` : '',
          !m.playable ? `<span class="badge warn">${esc(t('rom.notPlayable'))}</span>` : warn ? '<span class="badge warn">⚠</span>' : '',
        ].join('');
        const chapter = m.chapter ? `${armyName(m.chapter)} · ` : '';
        return `<button class="mapcard${m.id === this.mapId ? ' on' : ''}" data-cmd="mission" data-id="${esc(m.id)}">${thumbnailHtml(m.map)}
          <b>${esc(m.name)}</b><span>${esc(chapter)}${esc(t('home.size', { w: m.map.width, h: m.map.height }))}</span>${badges}</button>`;
      })
      .join('');
    const m = this.mission;
    const goals =
      m && (m.map.objectives?.length || m.map.events?.length || m.map.captureLimit)
        ? `<div class="objectives"><b>${esc(t('objectives.title'))}</b><ul>${objectiveLines(m.map, m.map.players[0]?.team ?? 1)
            .map((l) => `<li>${esc(l)}</li>`)
            .join('')}</ul></div>`
        : '';
    const warnings = this.mission?.issues.length
      ? `<div class="warnings"><b>${esc(t('rom.warnings'))}</b><ul>${this.mission.issues.map((i) => `<li>${esc(issueText(i))}</li>`).join('')}</ul></div>`
      : '';
    return `${this.missions.length ? `<div class="chips">${gameChips}</div><div class="chips">${groupChips}</div><div class="maps">${cards}</div>${goals}${warnings}` : `<p class="hint">${esc(t('rom.none'))}</p>`}
      ${this.romStatus ? `<p class="status" role="status">${esc(this.romStatus)}</p>` : ''}
      <div class="row"><button data-cmd="loadSave">${esc(t('rom.loadSave'))}</button>
      <input type="file" class="romfile" accept=".gba,.nds,.zip,.bin" hidden><input type="file" class="savefile" accept=".sav,.dsv,.srm,.fla,.bin" hidden></div>`;
  }

  destroy(): void {
    this.closed = true;
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.innerHTML = '';
  }

  private pickMyMap(id: string): void {
    const saved = this.myMaps.find((s) => s.id === id);
    if (!saved) return;
    this.mapId = `my:${id}`;
    this.mission = null;
    const map = saved.map;
    this.map = map;
    this.base = map.rules.base;
    this.ai = map.players.map((p, i) => p.ai ?? i > 0);
    this.aiLevel = map.players.map((_, i) => this.aiLevel[i] ?? 'normal');
    this.defaultCos();
  }

  private myMapsHtml(edit: boolean): string {
    const cards = this.myMaps
      .map((s) => {
        const m = s.map;
        const badges = [
          m.rules.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : '',
          m.fog ? `<span class="badge">${esc(t('home.fog'))}</span>` : '',
        ].join('');
        return `<button class="mapcard${this.mapId === `my:${s.id}` ? ' on' : ''}" data-cmd="myMap" data-id="${esc(s.id)}">${thumbnailHtml(m)}
          <b>${esc(m.name || t('editor.untitled'))}</b><span>${esc(t('home.size', { w: m.width, h: m.height }))} · ${esc(t(`gamesShort.${m.rules.base}`))}</span>${badges}</button>`;
      })
      .join('');
    if (!edit) return cards ? `<h2>${esc(t('home.myMaps'))}</h2><div class="maps">${cards}</div>` : '';
    return `<h2>${esc(t('home.myMaps'))}</h2>
      <div class="row"><button data-cmd="newMap">${esc(t('home.newMap'))}</button>${this.mapId.startsWith('my:') ? `<button data-cmd="deleteMyMap">${esc(t('editor.delete'))}</button>` : ''}</div>
      ${cards ? `<div class="maps">${cards}</div>` : `<p class="hint">${esc(t('home.noMyMaps'))}</p>`}`;
  }

  private pickMap(id: string): void {
    this.mapId = id;
    this.mission = null;
    const map = DEMO_MAPS[id]!;
    this.map = map;
    this.base = map.rules.base;
    this.ai = map.players.map((_, i) => i > 0);
    this.aiLevel = map.players.map((_, i) => this.aiLevel[i] ?? 'normal');
    this.defaultCos();
  }

  private defaultCos(): void {
    const defaults = ['andy', 'olaf', 'eagle', 'kanbei'];
    const choices = coChoices(this.base);
    this.cos = this.map.players.map((p, i) => {
      // A mission's own CO ("aw2:flak"), else the same CO in the chosen base game, else a default.
      const own = p.co && (choices.includes(p.co) ? p.co : choices.find((k) => k.endsWith(`:${p.co!.split(':')[1]}`)));
      return own ?? choices.find((k) => k.endsWith(`:${defaults[i % 4]}`)) ?? null;
    });
    // Tag partners are Dual Strike COs: kept whatever the base game, as the map gives them.
    this.tagCos = this.map.players.map((p) => (p.tagCo && coChoices('awds').includes(p.tagCo) ? p.tagCo : null));
  }

  render(): void {
    if (this.closed) return;
    const map = this.map;
    const custom = !!map.rules.custom;
    const maps = Object.entries(DEMO_MAPS)
      .map(([id, m]) => {
        const badges = [
          m.rules.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : '',
          m.fog ? `<span class="badge">${esc(t('home.fog'))}</span>` : '',
        ].join('');
        return `<button class="mapcard${id === this.mapId ? ' on' : ''}" data-cmd="map" data-id="${id}">${thumbnailHtml(m)}
          <b>${esc(t(`maps.${id}`))}</b><span>${esc(t('home.size', { w: m.width, h: m.height }))} · ${esc(t(`gamesShort.${m.rules.base}`))}</span>${badges}</button>`;
      })
      .join('');
    const games = GAMES.map(
      (g) => `<button class="chip${g === this.base ? ' on' : ''}" data-cmd="base" data-id="${g}">${esc(t(`games.${g}`))}</button>`,
    ).join('');
    const choices = coChoices(this.base);
    const dsCos = coChoices('awds').filter((k) => k.startsWith('awds:'));
    const tagOpts = (i: number) =>
      [`<option value="">${esc(t('home.noTag'))}</option>`]
        .concat(dsCos.map((k) => `<option value="${k}" ${this.tagCos[i] === k ? 'selected' : ''}>${esc(coLabel(k))}</option>`))
        .join('');
    const players = map.players
      .map((p, i) => {
        const opts = [`<option value="">${esc(t('home.noCo'))}</option>`]
          .concat(choices.map((k) => `<option value="${k}" ${this.cos[i] === k ? 'selected' : ''}>${esc(coLabel(k))}</option>`))
          .join('');
        const who = (['human', 'computer'] as const)
          .map((k) => `<button class="chip${this.ai[i] === (k === 'computer') ? ' on' : ''}" data-cmd="who" data-player="${i}" data-id="${k}-${i}">${esc(t(`home.${k}`))}</button>`)
          .join('');
        return `<div class="player" style="--army:${hex(this.theme.armyColor(p.army))}"><b>${esc(armyName(p.army))}</b>
          <div class="chips">${who}</div>${this.ai[i] ? this.levelHtml(i) : ''}<select data-player="${i}" aria-label="${esc(t('home.players'))}">${opts}</select>
          <label class="tag">${esc(t('home.tagCo'))} <select data-tag="${i}">${tagOpts(i)}</select></label></div>`;
      })
      .join('');
    let modal = '';
    if (this.modal === 'rules') {
      const { rules, exact } = rulesFor(map, this.base);
      modal = rulesHtml(rules, exact);
    } else if (this.modal === 'settings') {
      modal = this.hooks.settingsHtml();
    }
    const rulesRow = `<div class="row"><button data-cmd="rules">${esc(t('home.viewRules'))}</button>${this.mode === 'versus' ? `<button data-cmd="editMap">${esc(t('home.editMap'))}</button>` : ''}${custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : ''}</div>`;
    const play = `<div class="row end"><button class="primary big" data-cmd="play"${(this.mission && !this.mission.playable) || (this.mode === 'campaign' && !this.mission) ? ' disabled' : ''}>${esc(t('home.play'))}</button></div>`;
    const setup = `<h2>${esc(t('home.players'))}</h2><div class="players">${players}</div>${play}`;
    const body =
      this.mode === 'campaign'
        ? `${this.romHtml()}${this.mission ? rulesRow + setup : ''}`
        : this.mode === 'maps'
          ? `${this.myMapsHtml(true)}<h2>${esc(t('home.demoMaps'))}</h2><div class="maps">${maps}</div>
            <div class="row end"><button class="primary" data-cmd="editMap">${esc(t('home.editMap'))}</button></div>`
          : `<h2>${esc(t('home.map'))}</h2><div class="maps">${maps}</div>${this.myMapsHtml(false)}${rulesRow}
            <h2>${esc(t('home.baseGame'))}</h2><div class="chips">${games}</div>${setup}`;
    const entry = { campaign: 'campaign', versus: 'versus', maps: 'editor' }[this.mode];
    this.root.innerHTML = `<div class="ew ew-page home" style="${consoleStyle()}">${pageHtml(t(`mainMenu.entries.${entry}`), `<div class="inner">${body}</div>`, ['move', 'ok', 'back'])}</div>${modal ? `<div class="modal"><div class="screen" data-cmd="closeModal"><div class="box sheet">${modal}</div></div></div>` : ''}`;
    if (modal) this.root.querySelector<HTMLElement>('.modal button')?.focus();
  }

  private levelHtml(i: number): string {
    const opts = AI_LEVELS.map((l) => `<option value="${l}" ${this.aiLevel[i] === l ? 'selected' : ''}>${esc(t(`aiLevels.${l}`))}</option>`).join('');
    return `<label class="level">${esc(t('home.level'))}<select data-level="${i}">${opts}</select></label>`;
  }

  /** Keyboard / gamepad on the page: arrows move the focus, B / Escape goes back to the menu. */
  key(key: string): boolean {
    const modal = this.root.querySelector<HTMLElement>('.modal');
    if (modal) return focusNav(modal, key, () => this.close()) || true;
    return focusNav(this.root, key, () => this.hooks.back()) || true;
  }

  private close(): void {
    this.modal = null;
    this.render();
  }

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el) return;
    if (el.dataset.cmd === 'closeModal' && el.classList.contains('screen') && e.target !== el) return;
    switch (el.dataset.cmd) {
      case 'map':
        this.pickMap(el.dataset.id!);
        break;
      case 'base':
        this.base = el.dataset.id as GameId;
        this.defaultCos();
        break;
      case 'who':
        this.ai[Number(el.dataset.player)] = el.dataset.id!.startsWith('computer');
        break;
      case 'rules':
      case 'settings':
        this.modal = el.dataset.cmd;
        break;
      case 'closeModal':
        this.modal = null;
        break;
      case 'mission':
        this.pickMission(el.dataset.id!);
        break;
      case 'myMap':
        this.pickMyMap(el.dataset.id!);
        break;
      case 'newMap':
        this.hooks.edit(null);
        return;
      case 'editMap':
        this.hooks.edit(this.map, this.mapId.startsWith('my:') ? this.mapId.slice(3) : undefined);
        return;
      case 'deleteMyMap': {
        const id = this.mapId.slice(3);
        if (!confirm(t('editor.confirmDelete'))) return;
        void this.hooks.removeMap(id).then(() => {
          this.myMaps = this.myMaps.filter((s) => s.id !== id);
          this.pickMap('island');
          this.render();
        });
        return;
      }
      case 'romGame':
        this.romGame = el.dataset.id as GameId;
        this.romGroup = 'campaign';
        break;
      case 'romGroup':
        this.romGroup = el.dataset.id as MissionGroup;
        break;
      case 'loadRom':
      case 'romAdd':
        this.root.querySelector<HTMLInputElement>('.romfile')?.click();
        return;
      case 'loadSave':
        this.root.querySelector<HTMLInputElement>('.savefile')?.click();
        return;
      case 'online':
        this.hooks.online();
        break;
      case 'back':
        this.hooks.back();
        return;
      case 'resume':
        this.hooks.resume();
        return;
      case 'play':
        this.hooks.start({ mapId: this.mapId, map: this.map, base: this.base, cos: this.cos, tagCos: this.tagCos, ai: this.ai, aiLevel: this.aiLevel, seed: (Math.random() * 2 ** 31) | 0 });
        return;
      default:
        if (this.modal === 'settings') this.hooks.onSettingsClick(el);
        else return;
    }
    const focusId = el.dataset.id ?? el.dataset.cmd;
    this.render();
    if (!this.modal) this.root.querySelector<HTMLElement>(`[data-id="${focusId}"], [data-cmd="${focusId}"]`)?.focus();
  };

  private onChange = (e: Event) => {
    const el = e.target as HTMLSelectElement;
    if (el instanceof HTMLInputElement && el.classList.contains('romfile')) {
      const file = el.files?.[0];
      if (file) void this.loadRom(file);
      return;
    }
    if (el instanceof HTMLInputElement && el.classList.contains('savefile')) {
      const file = el.files?.[0];
      if (file) void this.loadSave(file);
      return;
    }
    if (el.dataset.level !== undefined) {
      this.aiLevel[Number(el.dataset.level)] = el.value as AiLevel;
      return;
    }
    if (el.dataset.tag !== undefined) {
      this.tagCos[Number(el.dataset.tag)] = el.value || null;
      return;
    }
    if (el.dataset.player === undefined) return;
    this.cos[Number(el.dataset.player)] = el.value || null;
  };
}
