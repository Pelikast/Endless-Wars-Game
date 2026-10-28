import {
  DIALOGUE_LIMITS,
  STATE_MOMENTS,
  FACINGS,
  GAME_RULES,
  GAMES,
  isProperty,
  MOVE_TYPES,
  resolveRuleset,
  STRUCTURE_TYPES,
  TERRAINS,
  UNIT_TYPES,
  WEATHERS,
  LANDSCAPES,
  type CustomRules,
  type DialogueLine,
  type DialogueWhen,
  type GameId,
  type MapDef,
  type Objective,
  type Ruleset,
  type StructureType,
  type UnitTypeId,
} from '@awm/engine';
import {
  addPlayer,
  ARMIES,
  lineToText,
  moveItem,
  newScene,
  textToLine,
  MAX_SIZE,
  MIN_SIZE,
  mapIssues,
  mirrorMap,
  newMap,
  removePlayer,
  resizeMap,
  transformMap,
  unitAt,
  type MapIssue,
  type MapTransform,
  type Symmetry,
} from '../editor/doc.js';
import { BRUSH_TERRAINS, TOOLS, type Editor, type Tool } from '../editor/editor.js';
import {
  CO_BLOCK_FIELDS,
  CO_FIELDS,
  changesUnder,
  exactValue,
  fieldValue,
  GENERAL_FIELDS,
  isChanged,
  presetActive,
  PRESETS,
  resetCard,
  resetField,
  setField,
  TERRAIN_FIELDS,
  togglePreset,
  UNIT_FIELDS,
  type FieldDef,
  type Preset,
  type RuleValue,
} from '../editor/rules-edit.js';
import type { SavedMap } from '../editor/store.js';
import { t } from '../i18n/index.js';
import { armyName, coLabel, terrainName, unitName } from '../names.js';
import type { BoardTheme } from '../render/theme.js';
import { ARMY_ORDER } from '@awm/rom';
import { tilePicture } from '../render/battle-scene.js';
import { DialogueBox, speakerName, type PortraitSource } from './dialogue-box.js';
import { esc, focusNav, hex, setHtml } from './dom.js';
import { objectiveLines } from './objectives.js';

export type EditorPanel = 'menu' | 'file' | 'map' | 'players' | 'goals' | 'talk' | 'rules' | 'issues' | null;
const MOMENTS: DialogueWhen['type'][] = ['start', 'turn', 'select', 'build', 'capture', 'endTurn', 'meter', 'power', 'fuel', 'hurt', 'end'];
type RulesTab = 'general' | 'units' | 'damage' | 'terrains' | 'moves' | 'cos';
const RULES_TABS: RulesTab[] = ['general', 'units', 'damage', 'terrains', 'moves', 'cos'];

export interface EditorUiHooks {
  /** Plays the map against the computer. */
  test(): void;
  quit(): void;
  save(): Promise<void>;
  maps(): Promise<SavedMap[]>;
  open(saved: SavedMap): void;
  remove(id: string): Promise<void>;
  /** A new map replaced the edited one (new, imported). */
  replace(map: MapDef): void;
  exportFile(): void;
  /** Shares the map online (after the same checks as Try). */
  publish(): void;
  importFile(file: File): Promise<string | null>;
  /** Map size changed: the camera refits. */
  resized(): void;
  /** Dialogue portraits from the kits read on this device. */
  portraits(): PortraitSource;
}

const OBJECTIVE_TYPES: Objective['type'][] = ['reach', 'capture', 'day', 'destroyStructures', 'destroySeams', 'protectUnit', 'eliminateType'];

/**
 * Interface of the map editor, in HTML above the board: top bar (file,
 * undo, panels, test), bottom bar (tools and the current brush), and the
 * panels (map, players, objectives and events, rules, problems).
 */
export class EditorUI {
  panel: EditorPanel = null;
  private els: Record<'top' | 'bar' | 'banner' | 'modal' | 'toast', HTMLElement>;
  private rulesTab: RulesTab = 'general';
  private unitCard: UnitTypeId = 'infantry';
  private damageUnit: UnitTypeId = 'tank';
  private damageWeapon: 'primary' | 'secondary' = 'primary';
  private terrainCard = 'city';
  private moveCard: (typeof MOVE_TYPES)[number] = 'foot';
  private coCard = '';
  private coBlock = 0;
  private saved: SavedMap[] = [];
  private status = '';
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private exactCache: { key: string; rules: Ruleset } | null = null;
  /** Dialogue panel: the scene opened, the line whose portrait is being chosen ("scene:line"). */
  private talkOpen = 0;
  private facePick: string | null = null;
  private faceSource: PortraitSource | null = null;
  private faceCache = new Map<string, string>();
  private previewing: { box: DialogueBox; raf: number } | null = null;

  constructor(
    private root: HTMLElement,
    private ed: Editor,
    private theme: BoardTheme,
    private hooks: EditorUiHooks,
  ) {
    root.innerHTML = `<header class="hud ed-top"></header><div class="ed-banner"></div><div class="ed-bar"></div><div class="modal"></div><div class="toast info"></div>`;
    const q = (c: string) => root.querySelector<HTMLElement>(`.${c}`)!;
    this.els = { top: q('ed-top'), bar: q('ed-bar'), banner: q('ed-banner'), modal: q('modal'), toast: q('toast') };
    root.addEventListener('click', this.onClick);
    root.addEventListener('change', this.onChange);
    root.addEventListener('input', this.onInput);
    root.addEventListener('focusin', this.onFocus);
    root.addEventListener('focusout', this.onFocus);
  }

  destroy(): void {
    this.stopPreview();
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('input', this.onInput);
    this.root.removeEventListener('focusin', this.onFocus);
    this.root.removeEventListener('focusout', this.onFocus);
    this.root.innerHTML = '';
  }

  insets(): { top: number; bottom: number } {
    return { top: this.els.top.offsetHeight + this.els.banner.offsetHeight, bottom: this.els.bar.offsetHeight };
  }

  toast(text: string): void {
    const el = this.els.toast;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  /** The exact rules (no custom changes) of the map's base and unit choices: the "original value" column. */
  private exact(): Ruleset {
    const choice = { ...this.ed.map.rules, custom: undefined };
    const key = JSON.stringify(choice);
    if (this.exactCache?.key !== key) this.exactCache = { key, rules: resolveRuleset(choice, GAME_RULES) };
    return this.exactCache.rules;
  }

  private color(player: number | null): string {
    return player === null ? '#8a8f9c' : hex(this.theme.armyColor(this.ed.map.players[player]?.army ?? ''));
  }

  issues(): MapIssue[] {
    return mapIssues(this.ed.map, this.ed.rules());
  }

  render(): void {
    this.renderTop();
    this.renderBanner();
    setHtml(this.els.bar, this.toolsHtml());
    this.renderModal();
  }

  private renderTop(): void {
    const ed = this.ed;
    const m = ed.map;
    const issues = this.issues();
    const blocking = issues.filter((i) => i.blocking).length;
    const panels = (['map', 'players', 'goals', 'talk', 'rules'] as const)
      .map((p) => `<button data-cmd="panel" data-id="${p}">${esc(t(`editor.panels.${p}`))}</button>`)
      .join('');
    setHtml(
      this.els.top,
      `<button data-cmd="panel" data-id="menu" aria-label="${esc(t('hud.menu'))}">☰</button>
      <div class="who ed-name"><b>${esc(m.name || t('editor.untitled'))}</b><span>${esc(t('home.size', { w: m.width, h: m.height }))}${ed.dirty ? ' · •' : ''}</span></div>
      <button data-cmd="undo" ${ed.canUndo ? '' : 'disabled'} aria-label="${esc(t('editor.undo'))}" title="${esc(t('editor.undo'))}">↶</button>
      <button data-cmd="redo" ${ed.canRedo ? '' : 'disabled'} aria-label="${esc(t('editor.redo'))}" title="${esc(t('editor.redo'))}">↷</button>
      <div class="ed-panels">${panels}</div>
      <div class="grow"></div>
      ${issues.length ? `<button class="${blocking ? 'warn' : ''}" data-cmd="panel" data-id="issues">⚠ ${issues.length}</button>` : ''}
      ${m.rules.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : ''}
      <button class="primary" data-cmd="test">${esc(t('editor.test'))}</button>`,
    );
  }

  private renderBanner(): void {
    const ed = this.ed;
    let html = '';
    if (ed.pick) {
      const o = ed.map.objectives?.[ed.pick.index];
      const key = o?.type === 'protectUnit' ? 'editor.pickUnit' : o?.type === 'capture' ? 'editor.pickTiles' : 'editor.pickTile';
      html = `<div><span>${esc(t(key))}</span><button class="primary" data-cmd="endPick">${esc(t('editor.done'))}</button></div>`;
    } else if (ed.layer !== null) {
      const e = ed.map.events?.[ed.layer];
      html = `<div><span>${esc(t('editor.layer', { day: e?.day ?? 0, army: armyName(ed.map.players[e?.player ?? 0]?.army ?? '') }))}</span><button class="primary" data-cmd="endLayer">${esc(t('editor.done'))}</button></div>`;
    }
    setHtml(this.els.banner, html);
    this.els.banner.style.top = `${this.els.top.offsetHeight}px`;
  }

  /** Owner chips: the map's armies, plus neutral when allowed. */
  private ownerChips(cmd: string, current: number | null, neutral: boolean): string {
    const chips = this.ed.map.players.map(
      (p, i) =>
        `<button class="chip army${current === i ? ' on' : ''}" style="--army:${this.color(i)}" data-cmd="${cmd}" data-id="${i}">${esc(armyName(p.army))}</button>`,
    );
    if (neutral) chips.unshift(`<button class="chip${current === null ? ' on' : ''}" data-cmd="${cmd}" data-id="">${esc(t('info.neutral'))}</button>`);
    return chips.join('');
  }

  /** Tools and the brush of the current tool (bottom bar, also in the gamepad menu). */
  private toolsHtml(): string {
    const ed = this.ed;
    const tools = TOOLS.map(
      (tool) => `<button class="chip${ed.tool === tool ? ' on' : ''}" data-cmd="tool" data-id="${tool}">${esc(t(`editor.tools.${tool}`))}</button>`,
    ).join('');
    let brush = '';
    let options = '';
    if (ed.tool === 'terrain') {
      brush = BRUSH_TERRAINS.map(
        (tr) => `<button class="chip${ed.terrain === tr ? ' on' : ''}" data-cmd="terrain" data-id="${tr}">${esc(terrainName(tr))}</button>`,
      ).join('');
      if (isProperty(ed.terrain)) options = this.ownerChips('owner', ed.owner, ed.terrain !== 'hq');
      options += `<button class="chip${ed.fill ? ' on' : ''}" data-cmd="fill">${esc(t('editor.fill'))}</button>`;
    } else if (ed.tool === 'unit') {
      brush = ed
        .unitTypes()
        .map((u) => `<button class="chip${ed.unitType === u ? ' on' : ''}" data-cmd="unitType" data-id="${u}">${esc(unitName(u))}</button>`)
        .join('');
      const hp = Array.from({ length: 10 }, (_, i) => 10 - i)
        .map((n) => `<option value="${n * 10}" ${ed.unitHp === n * 10 ? 'selected' : ''}>${n}</option>`)
        .join('');
      options = `${this.ownerChips('unitOwner', ed.unitOwner, false)}<label class="ed-field">${esc(t('info.hp'))} <select data-set="unitHp">${hp}</select></label>`;
      // The transport under the cursor: what is aboard, tap to take it out.
      const tr = unitAt(ed.map, ed.cursor[0], ed.cursor[1], ed.layer);
      if (tr && ed.rules().units[tr.type]?.carries) {
        const aboard = (tr.cargo ?? []).map(
          (c, i) => `<button class="chip" data-cmd="unload" data-id="${i}" title="${esc(t('editor.unload'))}">${esc(unitName(c.type))} ${Math.ceil((c.hp ?? 100) / 10)} ×</button>`,
        );
        options += `<span class="ed-field">${esc(t('editor.aboard'))}</span>${aboard.join('') || `<span class="ed-field">${esc(t('editor.aboardHint'))}</span>`}`;
      }
    } else if (ed.tool === 'structure') {
      brush = STRUCTURE_TYPES.map(
        (s) => `<button class="chip${ed.structure === s ? ' on' : ''}" data-cmd="structure" data-id="${s}">${esc(t(`structures.${s}`))}</button>`,
      ).join('');
      options = this.ownerChips('structureOwner', ed.structureOwner, true);
      if (ed.structure === 'minicannon' || ed.structure === 'blackCannon') {
        options += FACINGS.map(
          (f) => `<button class="chip${ed.facing === f ? ' on' : ''}" data-cmd="facing" data-id="${f}">${esc(t(`editor.facings.${f}`))}</button>`,
        ).join('');
      }
    }
    if (ed.tool === 'select') {
      const a = ed.area();
      const has = a ? '' : 'disabled';
      brush = `<button class="chip" data-cmd="copy" ${has}>${esc(t('editor.copy'))}</button><button class="chip" data-cmd="cut" ${has}>${esc(t('editor.cut'))}</button>
        <button class="chip${ed.pasting ? ' on' : ''}" data-cmd="paste" ${ed.clipboard ? '' : 'disabled'}>${esc(t('editor.paste'))}</button><button class="chip" data-cmd="clearArea" ${has}>${esc(t('editor.clearArea'))}</button>`;
      const hint = ed.pasting ? t('editor.pasteHint') : a ? t('editor.selected', { w: a.x1 - a.x0 + 1, h: a.y1 - a.y0 + 1 }) : t('editor.selectHint');
      options = `<span class="ed-field">${esc(hint)}</span>`;
    }
    const touch = `<button class="chip${ed.touchPaint ? ' on' : ''}" data-cmd="touchPaint" title="${esc(t('editor.touchPaintHint'))}">${esc(t('editor.touchPaint'))}</button>`;
    return `<div class="chips ed-tools">${tools}${touch}</div>${brush ? `<div class="chips ed-brush">${brush}</div>` : ''}${options ? `<div class="chips ed-brush">${options}</div>` : ''}`;
  }

  // ---- Panels ----

  open(panel: EditorPanel): void {
    this.panel = panel;
    this.status = '';
    if (panel === 'file') {
      void this.hooks.maps().then((list) => {
        this.saved = list;
        if (this.panel === 'file') this.renderModal(true);
      });
    }
    this.render();
    this.els.modal.querySelector<HTMLElement>('button, input, select')?.focus();
  }

  close(): void {
    this.panel = null;
    this.render();
  }

  private renderModal(force = false): void {
    if (!this.panel) {
      setHtml(this.els.modal, '');
      return;
    }
    const body = {
      menu: () => this.menuHtml(),
      file: () => this.fileHtml(),
      map: () => this.mapHtml(),
      players: () => this.playersHtml(),
      goals: () => this.goalsHtml(),
      talk: () => this.talkHtml(),
      rules: () => this.rulesHtml(),
      issues: () => this.issuesHtml(),
    }[this.panel]();
    const html = `<div class="screen" data-cmd="closeModal"><div class="box sheet ed-sheet">${body}<button data-cmd="closeModal">${esc(t('rules.close'))}</button></div></div>`;
    const sheet = this.els.modal.querySelector('.ed-sheet');
    const scroll = sheet?.scrollTop ?? 0;
    const active = document.activeElement as HTMLElement | null;
    const focusKey = active?.dataset.cmd ? `[data-cmd="${active.dataset.cmd}"]${active.dataset.id !== undefined ? `[data-id="${active.dataset.id}"]` : ''}` : null;
    if (force) (this.els.modal as HTMLElement & { _html?: string })._html = undefined;
    if (!setHtml(this.els.modal, html)) this.fillTexts(false);
    else {
      const s = this.els.modal.querySelector('.ed-sheet');
      this.fillTexts(true);
      if (s) s.scrollTop = scroll;
      if (focusKey) {
        try {
          this.els.modal.querySelector<HTMLElement>(focusKey)?.focus();
        } catch {
          // Unusual characters in the id: keep the default focus.
        }
      }
    }
  }

  private menuHtml(): string {
    const items = (['file', 'map', 'players', 'goals', 'talk', 'rules'] as const)
      .map((p) => `<button data-cmd="panel" data-id="${p}">${esc(t(`editor.panels.${p}`))}</button>`)
      .join('');
    return `<h2>${esc(t('editor.title'))}</h2>${this.toolsHtml()}
      <div class="ed-grid">${items}<button data-cmd="undo" ${this.ed.canUndo ? '' : 'disabled'}>${esc(t('editor.undo'))}</button><button data-cmd="redo" ${this.ed.canRedo ? '' : 'disabled'}>${esc(t('editor.redo'))}</button>
      <button class="primary" data-cmd="test">${esc(t('editor.test'))}</button><button data-cmd="publish">${esc(t('editor.publish'))}</button></div>
      <p class="small">${esc(t('editor.controlsHint'))}</p>`;
  }

  private fileHtml(): string {
    const m = this.ed.map;
    const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
    const list = this.saved.length
      ? this.saved
          .map(
            (s) => `<div class="ed-row"><button class="grow-btn" data-cmd="openMap" data-id="${esc(s.id)}"><b>${esc(s.map.name || t('editor.untitled'))}</b>
              <span class="small">${esc(t('home.size', { w: s.map.width, h: s.map.height }))} · ${esc(fmt.format(s.updated))}</span></button>
              <button data-cmd="deleteMap" data-id="${esc(s.id)}" aria-label="${esc(t('editor.delete'))}">✕</button></div>`,
          )
          .join('')
      : `<p class="small">${esc(t('editor.noMaps'))}</p>`;
    return `<h2>${esc(t('editor.panels.file'))}</h2>
      ${this.status ? `<p class="status" role="status">${esc(this.status)}</p>` : ''}
      <div class="ed-grid"><button data-cmd="save">${esc(t('editor.save'))}</button><button data-cmd="export">${esc(t('editor.export'))}</button>
      <button data-cmd="import">${esc(t('editor.import'))}</button><button data-cmd="publish">${esc(t('editor.publish'))}</button><button data-cmd="quit">${esc(t('editor.quit'))}</button></div>
      <input type="file" class="mapfile" accept=".json,application/json" hidden>
      <p class="small">${esc(t('editor.autosave'))}</p>
      <h3>${esc(t('editor.newMap'))}</h3>
      <div class="row"><label class="ed-field">${esc(t('editor.width'))} <input type="number" class="newW" min="${MIN_SIZE}" max="${MAX_SIZE}" value="${m.width}"></label>
      <label class="ed-field">${esc(t('editor.height'))} <input type="number" class="newH" min="${MIN_SIZE}" max="${MAX_SIZE}" value="${m.height}"></label>
      <button data-cmd="newMap">${esc(t('editor.create'))}</button></div>
      <h3>${esc(t('editor.myMaps'))}</h3>${list}`;
  }

  private num(path: string, value: number | undefined, label: string, lo: number, hi: number, placeholder = ''): string {
    return `<label class="ed-field">${esc(label)} <input type="number" data-map="${path}" min="${lo}" max="${hi}" value="${value ?? ''}" placeholder="${esc(placeholder)}"></label>`;
  }

  private mapHtml(): string {
    const m = this.ed.map;
    const weather = WEATHERS.map(
      (w) => `<button class="chip${(m.weather ?? 'clear') === w ? ' on' : ''}" data-cmd="weather" data-id="${w}">${esc(t(`editor.weathers.${w}`))}</button>`,
    ).join('');
    return `<h2>${esc(t('editor.panels.map'))}</h2>
      <label class="ed-field wide">${esc(t('editor.name'))} <input type="text" data-map="name" maxlength="60" value="${esc(m.name)}"></label>
      <h3>${esc(t('editor.size'))}</h3>
      <div class="row"><label class="ed-field">${esc(t('editor.width'))} <input type="number" class="resW" min="${MIN_SIZE}" max="${MAX_SIZE}" value="${m.width}"></label>
      <label class="ed-field">${esc(t('editor.height'))} <input type="number" class="resH" min="${MIN_SIZE}" max="${MAX_SIZE}" value="${m.height}"></label>
      <button data-cmd="resize">${esc(t('editor.resize'))}</button></div>
      <h3>${esc(t('editor.transform'))}</h3>
      <div class="chips">${(['flipH', 'flipV', 'rotate180', 'rotateCW'] as const).map((op) => `<button class="chip" data-cmd="transform" data-id="${op}">${esc(t(`editor.${op}`))}</button>`).join('')}</div>
      <h3>${esc(t('editor.symmetry'))}</h3>
      <div class="chips">${(['h', 'v', 'point'] as const).map((sym) => `<button class="chip" data-cmd="mirror" data-id="${sym}">${esc(t(`editor.sym${sym === 'point' ? 'Point' : sym.toUpperCase()}`))}</button>`).join('')}</div>
      <p class="small">${esc(t('editor.symmetryHint'))}</p>
      <h3>${esc(t('editor.conditions'))}</h3>
      <div class="chips"><button class="chip${m.fog ? ' on' : ''}" data-cmd="fog">${esc(t('home.fog'))}</button></div>
      <h3>${esc(t('editor.weather'))}</h3><div class="chips">${weather}</div>
      <h3>${esc(t('editor.landscape'))}</h3><div class="chips">${LANDSCAPES.map(
        (l) => `<button class="chip${(m.landscape ?? 'normal') === l ? ' on' : ''}" data-cmd="landscape" data-id="${l}">${esc(t(`editor.landscapes.${l}`))}</button>`,
      ).join('')}</div>
      <h3>${esc(t('editor.funds'))}</h3>
      <div class="row">${this.num('startingFunds', m.startingFunds, t('editor.startingFunds'), 0, 999990, '0')}
      ${this.num('fundsPerProperty', m.fundsPerProperty, t('editor.fundsPerProperty'), 0, 99990, '1000')}</div>
      <h3>${esc(t('editor.victory'))}</h3>
      <div class="row">${this.num('dayLimit', m.dayLimit, t('editor.dayLimit'), 0, 99, '—')}
      ${this.num('captureLimit', m.captureLimit, t('editor.captureLimit'), 0, 99, '—')}</div>
      <p class="small">${esc(t('editor.victoryHint'))}</p>`;
  }

  private coOptions(current: string | undefined, dsOnly: boolean, none: string): string {
    const base = this.ed.map.rules.base;
    const keys = Object.keys(this.ed.rules().cos)
      .filter((k) => !dsOnly || k.startsWith('awds:'))
      .sort((a, b) => Number(!a.startsWith(`${base}:`)) - Number(!b.startsWith(`${base}:`)) || a.localeCompare(b));
    return [`<option value="">${esc(none)}</option>`]
      .concat(keys.map((k) => `<option value="${k}" ${current === k ? 'selected' : ''}>${esc(coLabel(k))}</option>`))
      .join('');
  }

  private playersHtml(): string {
    const m = this.ed.map;
    const cards = m.players
      .map((p, i) => {
        const armies = ARMIES.map((a) => `<option value="${a}" ${p.army === a ? 'selected' : ''}>${esc(armyName(a))}</option>`).join('');
        const teams = Array.from({ length: 4 }, (_, k) => `<option value="${k}" ${(p.team ?? i) === k ? 'selected' : ''}>${esc(t('editor.team', { n: k + 1 }))}</option>`).join('');
        const who = (['human', 'computer'] as const)
          .map((k) => `<button class="chip${!!p.ai === (k === 'computer') ? ' on' : ''}" data-cmd="who" data-player="${i}" data-id="${k}-${i}">${esc(t(`home.${k}`))}</button>`)
          .join('');
        return `<section class="player" style="--army:${this.color(i)}"><b>${esc(t('home.player', { n: i + 1 }))}</b>
          <label class="ed-field">${esc(t('editor.army'))} <select data-player="${i}" data-pf="army">${armies}</select></label>
          <label class="ed-field">${esc(t('editor.teamLabel'))} <select data-player="${i}" data-pf="team">${teams}</select></label>
          <label class="ed-field">CO <select data-player="${i}" data-pf="co">${this.coOptions(p.co, false, t('home.noCo'))}</select></label>
          <label class="ed-field">${esc(t('home.tagCo'))} <select data-player="${i}" data-pf="tagCo">${this.coOptions(p.tagCo, true, t('home.noTag'))}</select></label>
          <label class="ed-field">${esc(t('editor.playerFunds'))} <input type="number" data-player="${i}" data-pf="funds" min="0" max="999990" value="${p.funds ?? ''}" placeholder="${m.startingFunds ?? 0}"></label>
          <div class="chips">${who}</div>
          ${m.players.length > 2 ? `<button data-cmd="removePlayer" data-id="${i}">${esc(t('editor.removePlayer'))}</button>` : ''}</section>`;
      })
      .join('');
    return `<h2>${esc(t('editor.panels.players'))}</h2><p class="small">${esc(t('editor.playersHint'))}</p>${cards}
      ${m.players.length < 4 ? `<button data-cmd="addPlayer">${esc(t('editor.addPlayer'))}</button>` : ''}`;
  }

  private playerSelect(attr: string, current: number, extra = ''): string {
    return `<select ${attr}>${extra}${this.ed.map.players
      .map((p, i) => `<option value="${i}" ${current === i ? 'selected' : ''}>${esc(armyName(p.army))}</option>`)
      .join('')}</select>`;
  }

  private goalsHtml(): string {
    const m = this.ed.map;
    const teamOf = (p: number) => m.players[p]?.team ?? p;
    const objectives = (m.objectives ?? [])
      .map((o, i) => {
        const text = objectiveLines({ ...m, objectives: [o], events: [], captureLimit: undefined }, teamOf(o.player))[1] ?? '';
        let params = '';
        if (o.type === 'day') params = `<label class="ed-field">${esc(t('editor.day'))} <input type="number" data-obj="${i}" data-of="day" min="2" max="99" value="${o.day}"></label>`;
        else if (o.type === 'destroyStructures') {
          const kinds = [`<option value="">${esc(t('editor.anyStructure'))}</option>`]
            .concat(STRUCTURE_TYPES.map((k) => `<option value="${k}" ${o.kind === k ? 'selected' : ''}>${esc(t(`structures.${k}`))}</option>`))
            .join('');
          params = `<label class="ed-field">${esc(t('editor.kind'))} <select data-obj="${i}" data-of="kind">${kinds}</select></label>
            <label class="ed-field">${esc(t('editor.count'))} <input type="number" data-obj="${i}" data-of="count" min="1" max="99" value="${o.count ?? ''}" placeholder="${esc(t('editor.all'))}"></label>`;
        } else if (o.type === 'eliminateType') {
          const units = UNIT_TYPES.map((u) => `<option value="${u}" ${o.unit === u ? 'selected' : ''}>${esc(unitName(u))}</option>`).join('');
          params = `<label class="ed-field">${esc(t('editor.target'))} ${this.playerSelect(`data-obj="${i}" data-of="target"`, o.target)}</label>
            <label class="ed-field">${esc(t('info.unit'))} <select data-obj="${i}" data-of="unit">${units}</select></label>`;
        } else if (o.type === 'reach' || o.type === 'capture' || o.type === 'protectUnit') {
          params = `<button data-cmd="pick" data-id="${i}">${esc(t(o.type === 'protectUnit' ? 'editor.pickUnitBtn' : 'editor.pickTilesBtn'))}</button>`;
        }
        return `<section class="ed-item" style="--army:${this.color(o.player)}"><b>${esc(t(`editor.objectiveTypes.${o.type}`))}</b>
          <p class="small">${esc(text)}</p>
          <div class="row"><label class="ed-field">${esc(t('editor.forPlayer'))} ${this.playerSelect(`data-obj="${i}" data-of="player"`, o.player)}</label>${params}
          <button data-cmd="removeObjective" data-id="${i}">✕</button></div></section>`;
      })
      .join('');
    const addObj = OBJECTIVE_TYPES.map((k) => `<button class="chip" data-cmd="addObjective" data-id="${k}">${esc(t(`editor.objectiveTypes.${k}`))}</button>`).join('');
    const events = (m.events ?? [])
      .map((e, i) => {
        const w = [`<option value="">${esc(t('editor.noChange'))}</option>`]
          .concat(WEATHERS.map((x) => `<option value="${x}" ${e.weather === x ? 'selected' : ''}>${esc(t(`editor.weathers.${x}`))}</option>`))
          .join('');
        const funds = e.funds?.[0]?.amount;
        return `<section class="ed-item" style="--army:${this.color(e.player ?? 0)}"><b>${esc(t('editor.eventTitle', { day: e.day }))}</b>
          <div class="row"><label class="ed-field">${esc(t('editor.day'))} <input type="number" data-ev="${i}" data-ef="day" min="1" max="99" value="${e.day}"></label>
          <label class="ed-field">${esc(t('editor.turnOf'))} ${this.playerSelect(`data-ev="${i}" data-ef="player"`, e.player ?? 0)}</label>
          <label class="ed-field">${esc(t('editor.every'))} <input type="number" data-ev="${i}" data-ef="every" min="0" max="30" value="${e.every ?? ''}" placeholder="—"></label>
          <label class="ed-field">${esc(t('editor.weather'))} <select data-ev="${i}" data-ef="weather">${w}</select></label>
          <label class="ed-field">${esc(t('editor.giveFunds'))} <input type="number" data-ev="${i}" data-ef="funds" min="0" max="999990" value="${funds ?? ''}" placeholder="0"></label></div>
          <div class="row"><button data-cmd="layer" data-id="${i}">${esc(t('editor.placeUnits', { n: e.units?.length ?? 0 }))}</button>
          <button data-cmd="removeEvent" data-id="${i}">✕</button></div></section>`;
      })
      .join('');
    return `<h2>${esc(t('editor.panels.goals'))}</h2><p class="small">${esc(t('objectives.default'))}</p>
      ${objectives}<h3>${esc(t('editor.addObjective'))}</h3><div class="chips">${addObj}</div>
      <h3>${esc(t('editor.events'))}</h3><p class="small">${esc(t('editor.eventsHint'))}</p>${events}
      <button data-cmd="addEvent">${esc(t('editor.addEvent'))}</button>`;
  }

  // ---- Dialogue ----

  private portraits(): PortraitSource {
    return (this.faceSource ??= this.hooks.portraits());
  }

  /** A face as a small picture (the portrait read from the player's ROM, else its initial). */
  private faceImg(face: string, mood = 0, right = false): string {
    const key = `${face}|${mood}|${right}`;
    let url = this.faceCache.get(key);
    if (url === undefined) {
      url = '';
      const p = this.portraits()(face);
      const pic = p ? (p.moods[mood] ?? p.moods[0]) : undefined;
      if (p && pic) url = tilePicture(pic, 6, 6, p.palette, right).toDataURL();
      this.faceCache.set(key, url);
    }
    return url ? `<img class="talk-face" src="${url}" alt="">` : `<span class="talk-face">${esc(speakerName(face).slice(0, 1))}</span>`;
  }

  /** Faces to choose from: the COs of the map's game first, then the other games, then soldiers. */
  private faceGroups(): { title: string; faces: string[] }[] {
    const base = this.ed.map.rules.base;
    const cos = Object.keys(this.ed.rules().cos);
    const games = [base, ...GAMES.filter((g) => g !== base)];
    return games
      .map((g) => ({ title: t(`games.${g}`), faces: cos.filter((k) => k.startsWith(`${g}:`)).sort() }))
      .concat({ title: t('editor.talk.soldiers'), faces: ARMY_ORDER.map((a) => `soldier:${a}`) })
      .filter((g) => g.faces.length);
  }

  /** Face of a new scene's first line: the first player's CO. */
  private defaultFace(player = 0): string {
    const m = this.ed.map;
    return m.players[player]?.co ?? Object.keys(this.ed.rules().cos).find((k) => k.startsWith(`${m.rules.base}:`)) ?? 'aw2:andy';
  }

  private momentLabel(w: DialogueWhen): string {
    const parts = [t(`editor.talk.moments.${w.type}`)];
    if ((w.type === 'select' || w.type === 'build' || w.type === 'fuel' || w.type === 'hurt') && w.unit) parts.push(unitName(w.unit));
    if (w.type === 'meter' && w.full !== undefined) parts.push(t(w.full ? 'editor.talk.meterFull' : 'editor.talk.meterCharging'));
    if ((w.type === 'meter' || w.type === 'power') && w.of !== undefined) parts.push(`${t('editor.talk.of')} ${armyName(this.ed.map.players[w.of]?.army ?? '')}`);
    if (w.type !== 'start' && w.type !== 'end' && w.day !== undefined) parts.push(`${t('editor.day')} ${w.day}`);
    if (w.type !== 'start' && w.type !== 'end' && w.player !== undefined) parts.push(armyName(this.ed.map.players[w.player]?.army ?? ''));
    if (w.type === 'end' && w.winner !== undefined) parts.push(t('editor.talk.winnerIs', { army: armyName(this.ed.map.players[w.winner]?.army ?? '') }));
    return parts.join(' · ');
  }

  private talkHtml(): string {
    const scenes = this.ed.map.dialogues ?? [];
    const lineCount = scenes.reduce((n, d) => n + d.lines.length, 0);
    const list = scenes
      .map((d, i) => {
        if (i !== this.talkOpen) {
          const first = d.lines[0];
          const snippet = first ? `${speakerName(first.face)} : ${first.text.replace(/\s+/g, ' ').slice(0, 60)}` : '';
          return `<div class="ed-row"><button class="grow-btn" data-cmd="talkOpen" data-id="${i}"><b>${esc(this.momentLabel(d.when))}${d.rom ? ' · ROM' : ''}</b>
            <span class="small">${esc(t('editor.talk.lines', { n: d.lines.length }))} — ${esc(snippet)}</span></button></div>`;
        }
        return this.sceneHtml(i);
      })
      .join('');
    const full = scenes.length >= DIALOGUE_LIMITS.scenes;
    return `<h2>${esc(t('editor.panels.talk'))}</h2><p class="small">${esc(t('editor.talk.hint'))}</p>
      ${list || `<p class="small">${esc(t('editor.talk.none'))}</p>`}
      <button data-cmd="talkAdd" ${full || lineCount >= DIALOGUE_LIMITS.lines ? 'disabled' : ''}>${esc(t('editor.talk.add'))}</button>`;
  }

  private sceneHtml(i: number): string {
    const m = this.ed.map;
    const d = m.dialogues![i]!;
    const w = d.when;
    const tools = `<div class="row"><button data-cmd="talkScene" data-id="${i}">▶ ${esc(t('editor.talk.preview'))}</button>
      <button data-cmd="talkUp" data-id="${i}" ${i > 0 ? '' : 'disabled'} aria-label="▲">▲</button>
      <button data-cmd="talkDown" data-id="${i}" ${i + 1 < m.dialogues!.length ? '' : 'disabled'} aria-label="▼">▼</button>
      <button data-cmd="talkDel" data-id="${i}">${esc(t('editor.talk.remove'))}</button></div>`;
    const head = `<button class="ed-fold" data-cmd="talkOpen" data-id="${i}"><b>▾ ${esc(this.momentLabel(w))}</b></button>`;
    if (d.rom) {
      const lines = d.lines
        .map((l) => `<div class="talk-line${l.right ? ' right' : ''}">${this.faceImg(l.face, l.mood ?? 0, !!l.right)}<div class="talk-main"><b>${esc(speakerName(l.face))}</b>
          <p class="small">${esc(l.text.replace(/\f/g, '\n'))}</p></div></div>`)
        .join('');
      return `<section class="ed-item talk-scene">${head}<p class="small">${esc(t('editor.talk.rom'))}</p>${lines}${tools}</section>`;
    }
    const opt = (v: string | number, label: string, on: boolean) => `<option value="${v}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
    const playerOpts = (cur: number | undefined, none: string) =>
      opt('', none, cur === undefined) + m.players.map((p, k) => opt(k, armyName(p.army), cur === k)).join('');
    let params = `<label class="ed-field">${esc(t('editor.talk.moment'))} <select data-talk="${i}" data-tf="type">${MOMENTS.map((k) => opt(k, t(`editor.talk.moments.${k}`), w.type === k)).join('')}</select></label>`;
    if (w.type === 'meter') {
      const v = w.full === undefined ? '' : String(w.full);
      params += `<label class="ed-field">${esc(t('editor.talk.moments.meter'))} <select data-talk="${i}" data-tf="full">${opt('', t('editor.talk.meterAny'), v === '')}${opt('true', t('editor.talk.meterFull'), v === 'true')}${opt('false', t('editor.talk.meterCharging'), v === 'false')}</select></label>`;
    }
    if (w.type === 'meter' || w.type === 'power') {
      params += `<label class="ed-field">${esc(t('editor.talk.of'))} <select data-talk="${i}" data-tf="of">${playerOpts(w.of, t('editor.talk.ofTurn'))}</select></label>`;
    }
    if (w.type === 'fuel') params += `<label class="ed-field"><input type="checkbox" data-talk="${i}" data-tf="half" ${w.half ? 'checked' : ''}> ${esc(t('editor.talk.half'))}</label>`;
    if (w.type === 'select' || w.type === 'build' || w.type === 'hurt' || (w.type === 'fuel' && w.half)) {
      const units = Object.keys(this.ed.rules().units) as UnitTypeId[];
      const any = w.type !== 'select' ? opt('', t('editor.talk.anyUnit'), !w.unit) : '';
      params += `<label class="ed-field">${esc(t('info.unit'))} <select data-talk="${i}" data-tf="unit">${any}${units.map((u) => opt(u, unitName(u), w.unit === u)).join('')}</select></label>`;
    }
    if (w.type !== 'start' && w.type !== 'end') {
      params += `<label class="ed-field">${esc(t('editor.day'))} <input type="number" data-talk="${i}" data-tf="day" min="1" max="99" value="${w.day ?? ''}" placeholder="${esc(t('editor.talk.anyDay'))}"></label>
        <label class="ed-field">${esc(t(w.type === 'turn' ? 'editor.turnOf' : 'editor.forPlayer'))} <select data-talk="${i}" data-tf="player">${playerOpts(w.player, t('editor.talk.anyPlayer'))}</select></label>
        <label class="ed-field"><input type="checkbox" data-talk="${i}" data-tf="repeat" ${d.repeat ? 'checked' : ''}> ${esc(t('editor.talk.repeat'))}</label>`;
    }
    if (STATE_MOMENTS.includes(w.type)) {
      const on = (w as { onTurn?: boolean }).onTurn;
      params += `<label class="ed-field"><input type="checkbox" data-talk="${i}" data-tf="onTurn" ${on ? 'checked' : ''}> ${esc(t('editor.talk.onTurn'))}</label>
        <p class="small">${esc(t('editor.talk.stateHint'))}</p>`;
    }
    if (w.type === 'end') params += `<label class="ed-field">${esc(t('editor.talk.winner'))} <select data-talk="${i}" data-tf="winner">${playerOpts(w.winner, t('editor.talk.anyWinner'))}</select></label>`;
    const total = m.dialogues!.reduce((n, x) => n + x.lines.length, 0);
    const lines = d.lines.map((l, j) => this.lineHtml(i, j, l, d.lines.length)).join('');
    return `<section class="ed-item talk-scene">${head}<div class="row">${params}</div>${lines}
      <button data-cmd="talkLineAdd" data-id="${i}" ${total >= DIALOGUE_LIMITS.lines ? 'disabled' : ''}>${esc(t('editor.talk.addLine'))}</button>${tools}</section>`;
  }

  private lineHtml(i: number, j: number, l: DialogueLine, n: number): string {
    const id = `${i}:${j}`;
    const moods = Math.max(3, this.portraits()(l.face)?.moods.length ?? 0, (l.mood ?? 0) + 1);
    const moodOpts = Array.from({ length: Math.min(5, moods) }, (_, k) => `<option value="${k}" ${(l.mood ?? 0) === k ? 'selected' : ''}>${esc(t(`editor.talk.moods.m${k}`))}</option>`).join('');
    let picker = '';
    if (this.facePick === id) {
      picker = this.faceGroups()
        .map((g) => `<h4>${esc(g.title)}</h4><div class="talk-faces">${g.faces
          .map((f) => `<button class="talk-pick${f === l.face ? ' on' : ''}" data-cmd="talkFaceSet" data-id="${id}" data-face="${esc(f)}" title="${esc(speakerName(f))}">${this.faceImg(f)}<span>${esc(speakerName(f))}</span></button>`)
          .join('')}</div>`)
        .join('');
      picker = `<div class="talk-picker">${picker}</div>`;
    }
    return `<div class="talk-line${l.right ? ' right' : ''}">
      <button class="talk-pick" data-cmd="talkFace" data-id="${id}" title="${esc(t('editor.talk.face'))}">${this.faceImg(l.face, l.mood ?? 0, !!l.right)}</button>
      <div class="talk-main"><div class="row"><b>${esc(speakerName(l.face))}</b>
        <select data-tl="${id}" data-lf="mood" aria-label="${esc(t('editor.talk.mood'))}">${moodOpts}</select>
        <button class="chip" data-cmd="talkSide" data-id="${id}">${esc(t(l.right ? 'editor.talk.right' : 'editor.talk.left'))}</button>
        <button data-cmd="talkPlay" data-id="${id}" aria-label="${esc(t('editor.talk.preview'))}">▶</button>
        <button data-cmd="talkLineUp" data-id="${id}" ${j > 0 ? '' : 'disabled'} aria-label="▲">▲</button>
        <button data-cmd="talkLineDown" data-id="${id}" ${j + 1 < n ? '' : 'disabled'} aria-label="▼">▼</button>
        <button data-cmd="talkLineDel" data-id="${id}" aria-label="✕">✕</button></div>
        <textarea data-tl="${id}" data-lf="text" data-focus rows="3" maxlength="${DIALOGUE_LIMITS.text}" placeholder="${esc(t('editor.talk.text'))}"></textarea></div></div>${picker}`;
  }

  /**
   * Line texts are written into their boxes after drawing (not in the HTML), so typing never
   * redraws the panel; boxes not being typed in follow the map (undo).
   */
  private fillTexts(all: boolean): void {
    for (const ta of this.els.modal.querySelectorAll<HTMLTextAreaElement>('textarea[data-tl]')) {
      if (!all && ta === document.activeElement) continue;
      const [i, j] = ta.dataset.tl!.split(':').map(Number);
      const v = lineToText(this.ed.map.dialogues?.[i!]?.lines[j!]?.text ?? '');
      if (ta.value !== v && (all || textToLine(ta.value) !== textToLine(v))) ta.value = v;
    }
  }

  /** Shows a scene (from one of its lines) in the game's dialogue window. */
  private preview(scene: number, from = 0): void {
    const lines = (this.ed.map.dialogues?.[scene]?.lines ?? []).slice(from).filter((l) => l.text.trim());
    if (!lines.length) return;
    this.stopPreview();
    let k = 0;
    const box = new DialogueBox(this.portraits(), {
      next: () => (++k < lines.length ? box.show(lines[k]!) : this.stopPreview()),
      skip: () => this.stopPreview(),
    });
    box.el.classList.add('ed-preview');
    this.root.appendChild(box.el);
    box.show(lines[0]!);
    let last = performance.now();
    const tick = (now: number) => {
      if (this.previewing?.box !== box) return;
      box.update(now - last);
      last = now;
      this.previewing.raf = requestAnimationFrame(tick);
    };
    this.previewing = { box, raf: requestAnimationFrame(tick) };
  }

  private stopPreview(): void {
    if (!this.previewing) return;
    cancelAnimationFrame(this.previewing.raf);
    this.previewing.box.el.remove();
    this.previewing = null;
  }

  private talkClick(cmd: string, id: string, el: HTMLElement): boolean {
    const ed = this.ed;
    const [i = 0, j = 0] = id.split(':').map(Number);
    const scene = () => ed.map.dialogues![i]!;
    switch (cmd) {
      case 'talkOpen':
        this.talkOpen = this.talkOpen === i ? -1 : i;
        this.facePick = null;
        return true;
      case 'talkAdd':
        ed.edit((m) => {
          (m.dialogues ??= []).push(newScene(this.defaultFace()));
        });
        this.talkOpen = ed.map.dialogues!.length - 1;
        return true;
      case 'talkDel':
        ed.edit((m) => {
          m.dialogues!.splice(i, 1);
          if (!m.dialogues!.length) delete m.dialogues;
        });
        this.talkOpen = -1;
        return true;
      case 'talkUp':
      case 'talkDown':
        if (ed.edit((m) => moveItem(m.dialogues!, i, cmd === 'talkUp' ? -1 : 1))) this.talkOpen = i + (cmd === 'talkUp' ? -1 : 1);
        return true;
      case 'talkScene':
        this.preview(i);
        return true;
      case 'talkPlay':
        this.preview(i, j);
        return true;
      case 'talkLineAdd':
        ed.edit(() => {
          const lines = scene().lines;
          const n = lines.length;
          // Speakers take turns: the line before last's speaker, or the other army's CO facing them.
          const like = n >= 2 ? lines[n - 2]! : null;
          const last = lines[n - 1];
          lines.push({
            face: like?.face ?? (last ? this.defaultFace(1) : this.defaultFace()),
            ...((like ? like.right : last ? !last.right : false) ? { right: true } : {}),
            text: '',
          });
        });
        this.facePick = null;
        return true;
      case 'talkLineDel':
        ed.edit((m) => {
          scene().lines.splice(j, 1);
          if (!scene().lines.length) {
            m.dialogues!.splice(i, 1);
            if (!m.dialogues!.length) delete m.dialogues;
          }
        });
        this.facePick = null;
        return true;
      case 'talkLineUp':
      case 'talkLineDown':
        ed.edit(() => moveItem(scene().lines, j, cmd === 'talkLineUp' ? -1 : 1));
        this.facePick = null;
        return true;
      case 'talkSide':
        ed.edit(() => {
          const l = scene().lines[j]!;
          if (l.right) delete l.right;
          else l.right = true;
        });
        return true;
      case 'talkFace':
        this.facePick = this.facePick === id ? null : id;
        return true;
      case 'talkFaceSet': {
        const face = el.dataset.face ?? '';
        ed.edit(() => {
          const l = scene().lines[j]!;
          l.face = face;
          const moods = this.portraits()(face)?.moods.length ?? 3;
          if ((l.mood ?? 0) >= Math.max(3, moods)) delete l.mood;
        });
        this.facePick = null;
        return true;
      }
    }
    return false;
  }

  /** Typing a line: the map follows each key, one undo step per box (see `onFocus`). */
  private onInput = (e: Event) => {
    const el = e.target as HTMLTextAreaElement;
    if (el.tagName !== 'TEXTAREA' || !el.dataset.tl) return;
    const [i, j] = el.dataset.tl.split(':').map(Number);
    const text = textToLine(el.value);
    this.ed.edit((m) => {
      const l = m.dialogues?.[i!]?.lines[j!];
      if (!l || l.text === text) return false;
      l.text = text;
    });
  };

  private onFocus = (e: FocusEvent) => {
    const el = e.target as HTMLElement;
    if (el.tagName !== 'TEXTAREA' || !el.dataset.tl) return;
    if (e.type === 'focusin') this.ed.strokeStart();
    else this.ed.strokeEnd();
  };

  // ---- Rules ----

  /** One editable rule: value, the exact game's value next to it, reset button, highlighted when changed. */
  private field(path: string, f: FieldDef, label: string): string {
    const c = this.ed.map.rules.custom;
    const exact = this.exact();
    const orig = exactValue(exact, path);
    const v = fieldValue(c, exact, path);
    const changed = isChanged(c, path);
    const show = (x: RuleValue) =>
      x === null ? t(path === 'general.luck' ? 'rules.coLuck' : 'rules.byDefault') : typeof x === 'boolean' ? t(x ? 'rules.yes' : 'rules.no') : f.kind === 'moveType' ? t(`moveTypes.${x}`) : String(x);
    let input: string;
    if (f.kind === 'bool') {
      input = `<select data-rule="${esc(path)}" data-kind="bool"><option value="1" ${v === true ? 'selected' : ''}>${esc(t('rules.yes'))}</option><option value="0" ${v === false ? 'selected' : ''}>${esc(t('rules.no'))}</option></select>`;
    } else if (f.kind === 'moveType') {
      input = `<select data-rule="${esc(path)}" data-kind="moveType">${MOVE_TYPES.map((mt) => `<option value="${mt}" ${v === mt ? 'selected' : ''}>${esc(t(`moveTypes.${mt}`))}</option>`).join('')}</select>`;
    } else {
      const [lo, hi] = f.limits ?? [0, 99];
      input = `<input type="number" data-rule="${esc(path)}" data-lo="${lo}" data-hi="${hi}" min="${lo}" max="${hi}" value="${v ?? ''}" placeholder="${esc(show(orig))}">`;
    }
    return `<div class="rule${changed ? ' changed' : ''}"><span class="rl">${esc(label)}</span>${input}
      <span class="orig" title="${esc(t('editor.original'))}">${esc(show(orig))}</span>
      <button class="reset" data-cmd="resetRule" data-id="${esc(path)}" ${changed ? '' : 'disabled'} aria-label="${esc(t('editor.reset'))}" title="${esc(t('editor.reset'))}">↺</button></div>`;
  }

  private card(prefix: string, title: string, body: string): string {
    const n = changesUnder(this.ed.map.rules.custom, prefix);
    return `<div class="rulecard${n ? ' changed' : ''}"><div class="row"><b>${esc(title)}</b>${n ? `<span class="badge custom">${n}</span>` : ''}
      <button data-cmd="resetCard" data-id="${esc(prefix)}" ${n ? '' : 'disabled'}>${esc(t('editor.resetCard'))}</button></div>${body}</div>`;
  }

  private pickChips(cmd: string, list: readonly string[], current: string, label: (k: string) => string, prefix: (k: string) => string): string {
    const c = this.ed.map.rules.custom;
    return `<div class="chips">${list
      .map((k) => `<button class="chip${k === current ? ' on' : ''}${changesUnder(c, prefix(k)) ? ' mod' : ''}" data-cmd="${cmd}" data-id="${esc(k)}">${esc(label(k))}</button>`)
      .join('')}</div>`;
  }

  /** Compact picker for long lists (units, terrains); • marks the ones with changes. */
  private pickSelect(set: string, list: readonly string[], current: string, label: (k: string) => string, prefix: (k: string) => string): string {
    const c = this.ed.map.rules.custom;
    return `<select class="ed-pick" data-set="${set}">${list
      .map((k) => `<option value="${esc(k)}" ${k === current ? 'selected' : ''}>${esc(label(k))}${changesUnder(c, prefix(k)) ? ' •' : ''}</option>`)
      .join('')}</select>`;
  }

  private rulesHtml(): string {
    const m = this.ed.map;
    const exact = this.exact();
    const custom = !!m.rules.custom;
    const games = GAMES.map((g) => `<button class="chip${m.rules.base === g ? ' on' : ''}" data-cmd="base" data-id="${g}">${esc(t(`games.${g}`))}</button>`).join('');
    const origin = UNIT_TYPES.filter((u) => GAMES.some((g) => GAME_RULES[g]?.units[u]))
      .map((u) => {
        const own = m.rules.units?.[u];
        const opts = [`<option value="">${esc(t('editor.fromBase'))}</option>`]
          .concat(GAMES.filter((g) => GAME_RULES[g]?.units[u]).map((g) => `<option value="${g}" ${own === g ? 'selected' : ''}>${esc(t(`gamesShort.${g}`))}</option>`))
          .join('');
        const banned = m.rules.bannedUnits?.includes(u);
        return `<div class="rule${own || banned ? ' changed' : ''}"><span class="rl">${esc(unitName(u))}</span><select data-origin="${u}">${opts}</select>
          <button class="chip${banned ? ' on' : ''}" data-cmd="ban" data-id="${u}">${esc(t('editor.banned'))}</button></div>`;
      })
      .join('');
    let body = '';
    if (custom) {
      const c = m.rules.custom!;
      const presets = (Object.keys(PRESETS) as Preset[])
        .map((p) => `<button class="chip${presetActive(c, p) ? ' on' : ''}" data-cmd="preset" data-id="${p}">${esc(t(`editor.presets.${p}`))}</button>`)
        .join('');
      const tabs = RULES_TABS.map((tab) => `<button class="chip${this.rulesTab === tab ? ' on' : ''}" data-cmd="rulesTab" data-id="${tab}">${esc(t(`editor.rulesTabs.${tab}`))}</button>`).join('');
      const units = UNIT_TYPES.filter((u) => exact.units[u]);
      let tab = '';
      switch (this.rulesTab) {
        case 'general':
          tab = this.card('general', t('rules.sections.general'), GENERAL_FIELDS.map((f) => this.field(`general.${f.key}`, f, t(`rules.general.${f.key}`))).join(''));
          break;
        case 'units': {
          if (!exact.units[this.unitCard]) this.unitCard = units[0]!;
          const u = this.unitCard;
          const fields = UNIT_FIELDS.filter((f) => f.key !== 'capacity' || exact.units[u]?.carries).map((f) => this.field(`units.${u}.${f.key}`, f, t(`rules.unitField.${f.key}`)));
          tab = this.pickSelect('unitCard', units, u, unitName, (k) => `units.${k}`) + this.card(`units.${u}`, unitName(u), fields.join(''));
          break;
        }
        case 'damage': {
          if (!exact.units[this.damageUnit]) this.damageUnit = units[0]!;
          const u = this.damageUnit;
          const w = this.damageWeapon;
          const weapons = (['primary', 'secondary'] as const)
            .map((x) => `<button class="chip${w === x ? ' on' : ''}" data-cmd="weapon" data-id="${x}">${esc(t(`rules.${x}`))}</button>`)
            .join('');
          const grid = units.map((target) => this.field(`units.${u}.${w}.${target}`, { key: target, kind: 'number', limits: [0, 255] }, unitName(target))).join('');
          tab =
            this.pickSelect('damageUnit', units, u, unitName, (k) => `units.${k}.primary`) +
            `<div class="chips">${weapons}</div><p class="small">${esc(t('editor.damageHint'))}</p>` +
            this.card(`units.${u}.${w}`, `${unitName(u)} — ${t(`rules.${w}`)}`, `<div class="rulegrid">${grid}</div>`);
          break;
        }
        case 'terrains': {
          const list = TERRAINS.filter((x) => x !== 'structure');
          const tr = this.terrainCard;
          const fields = TERRAIN_FIELDS.filter((f) => f.key !== 'income' || isProperty(tr as never)).map((f) => this.field(`terrains.${tr}.${f.key}`, f, t(`rules.terrainField.${f.key}`)));
          tab = this.pickSelect('terrainCard', list, tr, terrainName, (k) => `terrains.${k}`) + this.card(`terrains.${tr}`, terrainName(tr), fields.join(''));
          break;
        }
        case 'moves': {
          const mt = this.moveCard;
          const grid = TERRAINS.filter((x) => x !== 'structure')
            .map((tr) => this.field(`moveCosts.${mt}.${tr}`, { key: tr, kind: 'number', limits: [-1, 15] }, terrainName(tr)))
            .join('');
          tab =
            this.pickChips('moveCard', MOVE_TYPES, mt, (k) => t(`moveTypes.${k}`), (k) => `moveCosts.${k}`) +
            `<p class="small">${esc(t('editor.moveHint'))}</p>` +
            this.card(`moveCosts.${mt}`, t(`moveTypes.${mt}`), `<div class="rulegrid">${grid}</div>`);
          break;
        }
        case 'cos': {
          const cos = Object.keys(exact.cos).sort();
          if (!exact.cos[this.coCard]) this.coCard = cos.find((k) => k.startsWith(`${m.rules.base}:`)) ?? cos[0]!;
          const id = this.coCard;
          const blocks = [0, 1, 2]
            .map((b) => `<button class="chip${this.coBlock === b ? ' on' : ''}" data-cmd="coBlock" data-id="${b}">${esc(t(`rules.blocks.${b}`))}</button>`)
            .join('');
          const fields = CO_FIELDS.map((f) => this.field(`cos.${id}.${f.key}`, f, t(`rules.coField.${f.key}`))).join('');
          const block = CO_BLOCK_FIELDS.map((f) => {
            const key = f.key.startsWith('stats.') ? f.key.split('.')[2]! : f.key;
            return this.field(`cos.${id}.blocks.${this.coBlock}.${f.key}`, f, t(`rules.coField.${key}`) + (f.key.startsWith('stats.') ? ` (${t('unitClasses.all')})` : ''));
          }).join('');
          const opts = cos.map((k) => `<option value="${k}" ${k === id ? 'selected' : ''}>${esc(coLabel(k))}${changesUnder(m.rules.custom, `cos.${k}`) ? ' •' : ''}</option>`).join('');
          tab = `<label class="ed-field">CO <select data-set="coCard">${opts}</select></label>` + this.card(`cos.${id}`, coLabel(id), fields + `<div class="chips">${blocks}</div>` + block);
          break;
        }
      }
      body = `<h3>${esc(t('editor.presetsTitle'))}</h3><div class="chips">${presets}</div>
        <h3>${esc(t('editor.cards'))}</h3><div class="chips">${tabs}</div>${tab}`;
    }
    return `<h2>${esc(t('editor.panels.rules'))}</h2>
      <h3>${esc(t('home.baseGame'))}</h3><div class="chips">${games}</div>
      <div class="chips switch"><button class="chip${custom ? '' : ' on'}" data-cmd="custom" data-id="off">${esc(t('home.exactRules'))}</button>
      <button class="chip${custom ? ' on' : ''}" data-cmd="custom" data-id="on">${esc(t('home.customBadge'))}</button></div>
      <p class="small">${esc(t(custom ? 'editor.customHint' : 'editor.exactHint', { game: t(`games.${m.rules.base}`) }))}</p>
      ${body}
      <details><summary>${esc(t('editor.unitOrigin'))}</summary><p class="small">${esc(t('editor.unitOriginHint'))}</p>${origin}</details>`;
  }

  private issuesHtml(): string {
    const list = this.issues();
    const m = this.ed.map;
    const lines = list
      .map((i) => {
        const text = t(`editor.issues.${i.code}`, {
          army: i.player !== undefined ? armyName(m.players[i.player]?.army ?? '') : '',
          unit: i.unit ? unitName(i.unit) : '',
          x: (i.x ?? 0) + 1,
          y: (i.y ?? 0) + 1,
        });
        return `<li class="${i.blocking ? 'block' : ''}">${esc(text)}${i.detail ? `<br><span class="small">${esc(i.detail)}</span>` : ''}</li>`;
      })
      .join('');
    return `<h2>${esc(t('editor.panels.issues'))}</h2>${list.length ? `<ul class="ed-issues">${lines}</ul>` : `<p>${esc(t('editor.noIssues'))}</p>`}`;
  }

  /** Keys while a panel is open (arrows move between controls, Escape closes); digits pick tools on the board. */
  key(key: string): boolean {
    if (this.previewing) return this.previewing.box.key(key);
    if (this.panel) {
      const modal = this.els.modal;
      const el = document.activeElement as HTMLElement | null;
      // Typing in a field: only Escape leaves it.
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && key !== 'Escape') return true;
      return focusNav(modal, key, () => this.close()) || true;
    }
    const tool = TOOLS[Number(key) - 1];
    if (tool) {
      this.ed.setTool(tool);
      return true;
    }
    if (key === 'Delete' && this.ed.tool === 'select') {
      this.ed.clearSelection();
      return true;
    }
    if (key === 'f') {
      this.ed.fill = !this.ed.fill;
      this.ed.touch();
      return true;
    }
    return false;
  }

  // ---- Events ----

  private customRules(): CustomRules {
    return (this.ed.map.rules.custom ??= {});
  }

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el || (el as HTMLButtonElement).disabled) return;
    if (el.dataset.cmd === 'closeModal' && el.classList.contains('screen') && e.target !== el) return;
    const ed = this.ed;
    const id = el.dataset.id ?? '';
    const num = Number(id);
    const owner = id === '' ? null : num;
    if (el.dataset.cmd!.startsWith('talk') && this.talkClick(el.dataset.cmd!, id, el)) {
      ed.touch();
      return;
    }
    switch (el.dataset.cmd) {
      case 'panel':
        this.open(id as EditorPanel);
        return;
      case 'closeModal':
        this.close();
        return;
      case 'undo':
        ed.undo();
        break;
      case 'redo':
        ed.redo();
        break;
      case 'test':
        this.close();
        this.hooks.test();
        return;
      case 'tool':
        ed.setTool(id as Tool);
        break;
      case 'terrain':
        ed.terrain = id as typeof ed.terrain;
        if (ed.terrain === 'hq' && ed.owner === null) ed.owner = 0;
        break;
      case 'owner':
        ed.owner = owner;
        break;
      case 'fill':
        ed.fill = !ed.fill;
        break;
      case 'touchPaint':
        ed.touchPaint = !ed.touchPaint;
        break;
      case 'copy':
        ed.copy();
        return;
      case 'cut':
        ed.cut();
        return;
      case 'paste':
        if (ed.pasting) ed.cancel();
        else ed.startPaste();
        return;
      case 'clearArea':
        ed.clearSelection();
        return;
      case 'unitType':
        ed.unitType = id as UnitTypeId;
        break;
      case 'unitOwner':
        ed.unitOwner = num;
        break;
      case 'structure':
        ed.structure = id as StructureType;
        break;
      case 'structureOwner':
        ed.structureOwner = owner;
        break;
      case 'facing':
        ed.facing = id as typeof ed.facing;
        break;
      case 'endPick':
        ed.pick = null;
        this.open('goals');
        return;
      case 'endLayer':
        ed.layer = null;
        this.open('goals');
        return;
      // File
      case 'save':
        void this.hooks.save().then(() => {
          this.status = t('editor.saved');
          this.open('file');
          this.status = t('editor.saved');
          this.renderModal(true);
        });
        return;
      case 'export':
        this.hooks.exportFile();
        return;
      case 'publish':
        this.close();
        this.hooks.publish();
        return;
      case 'import':
        this.root.querySelector<HTMLInputElement>('.mapfile')?.click();
        return;
      case 'quit':
        this.hooks.quit();
        return;
      case 'newMap': {
        const w = Number(this.root.querySelector<HTMLInputElement>('.newW')?.value);
        const h = Number(this.root.querySelector<HTMLInputElement>('.newH')?.value);
        this.hooks.replace(newMap(w, h));
        this.close();
        return;
      }
      case 'openMap': {
        const s = this.saved.find((x) => x.id === id);
        if (s) this.hooks.open(s);
        this.close();
        return;
      }
      case 'deleteMap':
        if (!confirm(t('editor.confirmDelete'))) return;
        void this.hooks.remove(id).then(() => this.open('file'));
        return;
      // Map
      case 'resize': {
        const w = Number(this.root.querySelector<HTMLInputElement>('.resW')?.value);
        const h = Number(this.root.querySelector<HTMLInputElement>('.resH')?.value);
        if (ed.edit((m) => (w !== m.width || h !== m.height ? resizeMap(m, w, h) : false))) this.hooks.resized();
        break;
      }
      case 'transform':
        ed.edit((m) => transformMap(m, id as MapTransform));
        if (id === 'rotateCW') this.hooks.resized();
        break;
      case 'mirror':
        ed.edit((m) => mirrorMap(m, id as Symmetry));
        break;
      case 'fog':
        ed.edit((m) => {
          m.fog = !m.fog;
        });
        break;
      case 'landscape':
        ed.edit((m) => {
          if (id === 'normal') delete m.landscape;
          else m.landscape = id as typeof m.landscape;
        });
        break;
      case 'weather':
        ed.edit((m) => {
          if (id === 'clear') delete m.weather;
          else m.weather = id as typeof m.weather;
        });
        break;
      // Players
      case 'who': {
        const p = Number(el.dataset.player);
        ed.edit((m) => {
          m.players[p]!.ai = id.startsWith('computer');
        });
        break;
      }
      case 'addPlayer':
        ed.edit(addPlayer);
        break;
      case 'removePlayer':
        if (!confirm(t('editor.confirmRemovePlayer'))) return;
        ed.edit((m) => removePlayer(m, num));
        if (ed.unitOwner >= ed.map.players.length) ed.unitOwner = 0;
        break;
      // Objectives and events
      case 'addObjective':
        ed.edit((m) => {
          const o = this.newObjective(id as Objective['type']);
          (m.objectives ??= []).push(o);
        });
        if (id === 'reach' || id === 'capture' || id === 'protectUnit') {
          ed.pick = { kind: 'objective', index: ed.map.objectives!.length - 1 };
          this.close();
          return;
        }
        break;
      case 'removeObjective':
        ed.edit((m) => {
          m.objectives!.splice(num, 1);
          if (!m.objectives!.length) delete m.objectives;
        });
        break;
      case 'pick':
        ed.pick = { kind: 'objective', index: num };
        this.close();
        return;
      case 'addEvent':
        ed.edit((m) => {
          (m.events ??= []).push({ day: 2, player: 0, kind: 'reinforcements' });
        });
        break;
      case 'removeEvent':
        ed.edit((m) => {
          m.events!.splice(num, 1);
          if (!m.events!.length) delete m.events;
        });
        ed.layer = null;
        break;
      case 'unload':
        ed.unload(num);
        return;
      case 'layer':
        ed.layer = num;
        ed.setTool('unit');
        this.close();
        ed.touch();
        return;
      // Rules
      case 'base':
        ed.edit((m) => {
          if (m.rules.base === id) return false;
          m.rules.base = id as GameId;
          // COs keep their game ("aw2:andy"); custom fields stay as written.
        });
        break;
      case 'custom':
        ed.edit((m) => {
          if ((id === 'on') === !!m.rules.custom) return false;
          if (id === 'on') m.rules.custom = {};
          else if (!Object.keys(m.rules.custom ?? {}).length || confirm(t('editor.confirmExact'))) delete m.rules.custom;
          else return false;
        });
        break;
      case 'preset':
        ed.edit(() => togglePreset(this.customRules(), this.exact(), id as Preset));
        break;
      case 'resetRule':
        ed.edit(() => resetField(this.customRules(), id));
        break;
      case 'resetCard':
        ed.edit(() => resetCard(this.customRules(), id));
        break;
      case 'ban':
        ed.edit((m) => {
          const list = new Set(m.rules.bannedUnits ?? []);
          if (list.has(id as UnitTypeId)) list.delete(id as UnitTypeId);
          else list.add(id as UnitTypeId);
          if (list.size) m.rules.bannedUnits = [...list];
          else delete m.rules.bannedUnits;
        });
        break;
      case 'rulesTab':
        this.rulesTab = id as RulesTab;
        break;
      case 'weapon':
        this.damageWeapon = id as 'primary' | 'secondary';
        break;
      case 'moveCard':
        this.moveCard = id as typeof this.moveCard;
        break;
      case 'coBlock':
        this.coBlock = num;
        break;
      default:
        return;
    }
    ed.touch();
  };

  private newObjective(type: Objective['type']): Objective {
    const [x, y] = this.ed.cursor;
    const enemy = this.ed.map.players.length > 1 ? 1 : 0;
    switch (type) {
      case 'reach':
        return { type, player: 0, x, y };
      case 'capture':
        return { type, player: 0, tiles: [] };
      case 'day':
        return { type, player: enemy, day: 10 };
      case 'destroyStructures':
        return { type, player: 0 };
      case 'destroySeams':
        return { type, player: 0 };
      case 'protectUnit':
        return { type, player: 0, unit: Math.max(0, this.ed.map.units.findIndex((u) => u.owner === 0)) };
      case 'eliminateType':
        return { type, player: 0, target: enemy, unit: 'infantry' };
    }
  }

  private onChange = (e: Event) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const ed = this.ed;
    const d = el.dataset;
    if (el instanceof HTMLInputElement && el.classList.contains('mapfile')) {
      const file = el.files?.[0];
      if (file) {
        void this.hooks.importFile(file).then((err) => {
          if (err) {
            this.status = err;
            this.open('file');
            this.status = err;
            this.renderModal(true);
          } else {
            this.close();
          }
        });
      }
      return;
    }
    const intOrNull = (v: string) => (v.trim() === '' ? null : Math.round(Number(v)));
    if (d.set === 'unitHp') ed.unitHp = Number(el.value);
    else if (d.set === 'coCard') this.coCard = el.value;
    else if (d.set === 'unitCard') this.unitCard = el.value as UnitTypeId;
    else if (d.set === 'damageUnit') this.damageUnit = el.value as UnitTypeId;
    else if (d.set === 'terrainCard') this.terrainCard = el.value;
    else if (d.map) {
      const key = d.map as 'name' | 'startingFunds' | 'fundsPerProperty' | 'dayLimit' | 'captureLimit';
      ed.edit((m) => {
        if (key === 'name') {
          m.name = el.value.slice(0, 60);
          return;
        }
        const v = intOrNull(el.value);
        if (v === null || Number.isNaN(v) || (v <= 0 && (key === 'dayLimit' || key === 'captureLimit'))) delete m[key];
        else m[key] = Math.max(0, Math.min(999990, v));
      });
    } else if (d.player !== undefined && d.pf) {
      const i = Number(d.player);
      ed.edit((m) => {
        const p = m.players[i]!;
        if (d.pf === 'army') p.army = el.value;
        else if (d.pf === 'team') p.team = Number(el.value);
        else if (d.pf === 'co' || d.pf === 'tagCo') {
          if (el.value) p[d.pf] = el.value;
          else delete p[d.pf];
        } else if (d.pf === 'funds') {
          const v = intOrNull(el.value);
          if (v === null || Number.isNaN(v)) delete p.funds;
          else p.funds = Math.max(0, Math.min(999990, v));
        }
      });
    } else if (d.obj !== undefined && d.of) {
      const i = Number(d.obj);
      ed.edit((m) => {
        const o = m.objectives![i]! as Record<string, unknown>;
        const v = intOrNull(el.value);
        if (d.of === 'kind' || d.of === 'unit') {
          if (el.value) o[d.of] = el.value;
          else delete o[d.of];
        } else if (d.of === 'count' && (v === null || v <= 0)) delete o.count;
        else if (v !== null && !Number.isNaN(v)) o[d.of!] = Math.max(d.of === 'day' ? 2 : 0, v);
      });
    } else if (d.ev !== undefined && d.ef) {
      const i = Number(d.ev);
      ed.edit((m) => {
        const ev = m.events![i]!;
        const v = intOrNull(el.value);
        if (d.ef === 'day') ev.day = Math.max(1, v ?? 1);
        else if (d.ef === 'player') {
          ev.player = Number(el.value);
          for (const f of ev.funds ?? []) f.player = ev.player;
        } else if (d.ef === 'every') {
          if (!v || v <= 0) delete ev.every;
          else ev.every = v;
        } else if (d.ef === 'weather') {
          if (el.value) ev.weather = el.value as typeof ev.weather;
          else delete ev.weather;
        } else if (d.ef === 'funds') {
          if (!v || v <= 0) delete ev.funds;
          else ev.funds = [{ player: ev.player ?? 0, amount: Math.min(999990, v) }];
        }
      });
    } else if (d.talk !== undefined && d.tf) {
      const i = Number(d.talk);
      ed.edit((m) => {
        const sc = m.dialogues![i]!;
        const w = sc.when;
        const v = intOrNull(el.value);
        if (d.tf === 'type') {
          const type = el.value as DialogueWhen['type'];
          if (type === w.type) return false;
          sc.when =
            type === 'turn' ? { type, day: 1, player: 0 }
            : type === 'select' ? { type, unit: 'infantry', player: 0 }
            : type === 'end' ? { type, winner: 0 }
            : type === 'start' ? { type }
            : { type, player: 0 };
          if (type === 'start' || type === 'end') delete sc.repeat;
        } else if (d.tf === 'repeat') {
          if ((el as HTMLInputElement).checked) sc.repeat = true;
          else delete sc.repeat;
        } else if (d.tf === 'unit' && w.type === 'select') w.unit = el.value as UnitTypeId;
        else if (d.tf === 'full' && w.type === 'meter') {
          if (el.value) w.full = el.value === 'true';
          else delete w.full;
        } else if (d.tf === 'of' && (w.type === 'meter' || w.type === 'power')) {
          if (v === null || Number.isNaN(v)) delete w.of;
          else w.of = v;
        } else if ((d.tf === 'half' || d.tf === 'onTurn') && (w.type === 'meter' || w.type === 'power' || w.type === 'fuel' || w.type === 'hurt')) {
          const on = (el as HTMLInputElement).checked;
          if (d.tf === 'half' && w.type === 'fuel') {
            if (on) w.half = true;
            else {
              delete w.half;
              delete w.unit;
            }
          } else if (d.tf === 'onTurn') {
            if (on) w.onTurn = true;
            else delete w.onTurn;
          } else return false;
        } else if (d.tf === 'unit' && (w.type === 'build' || w.type === 'hurt' || w.type === 'fuel')) {
          if (el.value) w.unit = el.value as UnitTypeId;
          else delete w.unit;
        } else if ((d.tf === 'day' || d.tf === 'player') && w.type !== 'start' && w.type !== 'end') {
          if (v === null || Number.isNaN(v) || v < (d.tf === 'day' ? 1 : 0)) delete w[d.tf];
          else w[d.tf] = Math.min(d.tf === 'day' ? 99 : m.players.length - 1, v);
        } else if (d.tf === 'winner' && w.type === 'end') {
          if (v === null || Number.isNaN(v)) delete w.winner;
          else w.winner = v;
        } else return false;
      });
    } else if (d.tl !== undefined && d.lf === 'mood') {
      const [i, j] = d.tl.split(':').map(Number);
      ed.edit((m) => {
        const l = m.dialogues![i!]!.lines[j!]!;
        const v = Number(el.value);
        if (v > 0) l.mood = v;
        else delete l.mood;
      });
    } else if (d.tl !== undefined) {
      return;
    } else if (d.rule) {
      const path = d.rule;
      let value: RuleValue;
      if (d.kind === 'bool') value = el.value === '1';
      else if (d.kind === 'moveType') value = el.value;
      else value = intOrNull(el.value);
      const limits = d.lo !== undefined ? ([Number(d.lo), Number(d.hi)] as const) : undefined;
      // Movement costs: 0 is not allowed (impassable is -1).
      if (path.startsWith('moveCosts.') && value === 0) value = 1;
      ed.edit(() => setField(this.customRules(), this.exact(), path, value, limits));
    } else if (d.origin) {
      ed.edit((m) => {
        const units = { ...m.rules.units };
        if (el.value) units[d.origin as UnitTypeId] = el.value as GameId;
        else delete units[d.origin as UnitTypeId];
        if (Object.keys(units).length) m.rules.units = units;
        else delete m.rules.units;
      });
    } else {
      return;
    }
    ed.touch();
  };
}
