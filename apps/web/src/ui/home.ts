import { GAMES, type GameId } from '@awm/engine';
import { AI_LEVELS, type AiLevel } from '@awm/ai';
import { rulesFor, type GameSetup } from '../game/session.js';
import { t } from '../i18n/index.js';
import { DEMO_MAPS } from '../maps/index.js';
import { armyName, coLabel } from '../names.js';
import type { BoardTheme } from '../render/theme.js';
import { esc, focusNav, hex } from './dom.js';
import { rulesHtml } from './game-ui.js';

export interface HomeHooks {
  start(setup: GameSetup): void;
  resume(): void;
  hasSave(): boolean;
  settingsHtml(): string;
  onSettingsClick(el: HTMLElement): void;
}

/** CO keys a player can pick: every CO of every game ("aw2:andy", "awds:andy"...), base game first. */
function coChoices(base: GameId): string[] {
  const { rules } = rulesFor(DEMO_MAPS.island!, base);
  const order = (k: string) => (k.startsWith(`${base}:`) ? 0 : 1);
  return Object.keys(rules.cos).sort((a, b) => order(a) - order(b) || a.localeCompare(b));
}

/** Title screen: demo map, base game and COs, then Play. */
export class HomeScreen {
  private mapId = 'island';
  private base: GameId = 'awds';
  private cos: (string | null)[] = [];
  /** Who plays each army: the first is human, the others the computer, by default. */
  private ai: boolean[] = [];
  private aiLevel: AiLevel[] = [];
  private modal: 'rules' | 'settings' | null = null;

  constructor(
    private root: HTMLElement,
    private theme: BoardTheme,
    private hooks: HomeHooks,
  ) {
    this.pickMap('island');
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
  }

  destroy(): void {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.innerHTML = '';
  }

  private pickMap(id: string): void {
    this.mapId = id;
    const map = DEMO_MAPS[id]!;
    this.base = map.rules.base;
    this.ai = map.players.map((_, i) => i > 0);
    this.aiLevel = map.players.map((_, i) => this.aiLevel[i] ?? 'normal');
    this.defaultCos();
  }

  private defaultCos(): void {
    const defaults = ['andy', 'olaf', 'eagle', 'kanbei'];
    const choices = coChoices(this.base);
    this.cos = DEMO_MAPS[this.mapId]!.players.map((_, i) => choices.find((k) => k.endsWith(`:${defaults[i % 4]}`)) ?? null);
  }

  render(): void {
    const map = DEMO_MAPS[this.mapId]!;
    const custom = !!map.rules.custom;
    const maps = Object.entries(DEMO_MAPS)
      .map(([id, m]) => {
        const badges = [
          m.rules.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : '',
          m.fog ? `<span class="badge">${esc(t('home.fog'))}</span>` : '',
        ].join('');
        return `<button class="mapcard${id === this.mapId ? ' on' : ''}" data-cmd="map" data-id="${id}">
          <b>${esc(t(`maps.${id}`))}</b><span>${esc(t('home.size', { w: m.width, h: m.height }))} · ${esc(t(`gamesShort.${m.rules.base}`))}</span>${badges}</button>`;
      })
      .join('');
    const games = GAMES.map(
      (g) => `<button class="chip${g === this.base ? ' on' : ''}" data-cmd="base" data-id="${g}">${esc(t(`games.${g}`))}</button>`,
    ).join('');
    const choices = coChoices(this.base);
    const players = map.players
      .map((p, i) => {
        const opts = [`<option value="">${esc(t('home.noCo'))}</option>`]
          .concat(choices.map((k) => `<option value="${k}" ${this.cos[i] === k ? 'selected' : ''}>${esc(coLabel(k))}</option>`))
          .join('');
        const who = (['human', 'computer'] as const)
          .map((k) => `<button class="chip${this.ai[i] === (k === 'computer') ? ' on' : ''}" data-cmd="who" data-player="${i}" data-id="${k}-${i}">${esc(t(`home.${k}`))}</button>`)
          .join('');
        return `<div class="player" style="--army:${hex(this.theme.armyColor(p.army))}"><b>${esc(armyName(p.army))}</b>
          <div class="chips">${who}</div>${this.ai[i] ? this.levelHtml(i) : ''}<select data-player="${i}" aria-label="${esc(t('home.players'))}">${opts}</select></div>`;
      })
      .join('');
    let modal = '';
    if (this.modal === 'rules') {
      const { rules, exact } = rulesFor(map, this.base);
      modal = rulesHtml(rules, exact);
    } else if (this.modal === 'settings') {
      modal = this.hooks.settingsHtml();
    }
    this.root.innerHTML = `<div class="home"><div class="inner">
      <h1>${esc(t('app.title'))}</h1><p class="sub">${esc(t('app.subtitle'))}</p>
      ${this.hooks.hasSave() ? `<button class="primary wide" data-cmd="resume">${esc(t('home.continue'))}</button>` : ''}
      <h2>${esc(t('home.map'))}</h2><div class="maps">${maps}</div>
      <div class="row"><button data-cmd="rules">${esc(t('home.viewRules'))}</button>${custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : ''}</div>
      <h2>${esc(t('home.baseGame'))}</h2><div class="chips">${games}</div>
      <h2>${esc(t('home.players'))}</h2><div class="players">${players}</div>
      <div class="row end"><button data-cmd="settings">${esc(t('home.settings'))}</button><button class="primary big" data-cmd="play">${esc(t('home.play'))}</button></div>
    </div></div>${modal ? `<div class="modal"><div class="screen" data-cmd="closeModal"><div class="box sheet">${modal}</div></div></div>` : ''}`;
    if (modal) this.root.querySelector<HTMLElement>('.modal button')?.focus();
  }

  private levelHtml(i: number): string {
    const opts = AI_LEVELS.map((l) => `<option value="${l}" ${this.aiLevel[i] === l ? 'selected' : ''}>${esc(t(`aiLevels.${l}`))}</option>`).join('');
    return `<label class="level">${esc(t('home.level'))}<select data-level="${i}">${opts}</select></label>`;
  }

  /** Keyboard / gamepad on the title screen. */
  key(key: string): boolean {
    const modal = this.root.querySelector<HTMLElement>('.modal');
    if (modal) return focusNav(modal, key, () => this.close()) || true;
    return focusNav(this.root, key) || true;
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
      case 'resume':
        this.hooks.resume();
        return;
      case 'play':
        this.hooks.start({ mapId: this.mapId, map: DEMO_MAPS[this.mapId]!, base: this.base, cos: this.cos, ai: this.ai, aiLevel: this.aiLevel, seed: (Math.random() * 2 ** 31) | 0 });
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
    if (el.dataset.level !== undefined) {
      this.aiLevel[Number(el.dataset.level)] = el.value as AiLevel;
      return;
    }
    if (el.dataset.player === undefined) return;
    this.cos[Number(el.dataset.player)] = el.value || null;
  };
}
