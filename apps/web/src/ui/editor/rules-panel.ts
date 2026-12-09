import { GAME_RULES, GAMES, isProperty, MOVE_TYPES, TERRAINS, UNIT_TYPES, type CustomRules, type GameId, type UnitTypeId } from '@awm/engine';
import type { Editor } from '../../editor/editor.js';
import { intOrNull } from '../../editor/form.js';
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
} from '../../editor/rules-edit.js';
import { t } from '../../i18n/index.js';
import { coLabel, terrainName, unitName } from '../../names.js';
import { esc } from '../dom.js';
import { askHtml, pickPage, type PanelView } from './frame.js';
import { confirmKey, type EditorView, type Handled } from './view.js';

type RulesTab = 'general' | 'units' | 'damage' | 'terrains' | 'moves' | 'cos';
const RULES_TABS: RulesTab[] = ['general', 'units', 'damage', 'terrains', 'moves', 'cos'];

/**
 * Rules panel: base game, exact or custom rules, presets, then cards per subject (general,
 * a unit, a unit's damage grid, a terrain, a movement type, a CO) with each field's original
 * value, a reset per field and per card, and changes highlighted; also where each unit comes
 * from and the banned units. Keeps which card is open while the panel is redrawn.
 */
export class RulesPanel {
  private unitCard: UnitTypeId = 'infantry';
  private damageUnit: UnitTypeId = 'tank';
  private damageWeapon: 'primary' | 'secondary' = 'primary';
  private terrainCard = 'city';
  private moveCard: (typeof MOVE_TYPES)[number] = 'foot';
  private coCard = '';
  private coBlock = 0;

  constructor(private view: EditorView) {}

  private get ed(): Editor {
    return this.view.ed;
  }

  /** The map's custom rules, created (empty) when missing. */
  private customRules(): CustomRules {
    return (this.ed.map.rules.custom ??= {});
  }

  /** One editable rule: value, the exact game's value next to it, reset button, highlighted when changed. */
  private field(path: string, f: FieldDef, label: string): string {
    const c = this.ed.map.rules.custom;
    const exact = this.view.exact();
    const orig = exactValue(exact, path);
    const v = fieldValue(c, exact, path);
    const changed = isChanged(c, path);
    const show = (x: RuleValue) =>
      x === null ? t(path === 'general.luck' ? 'rules.coLuck' : 'rules.byDefault') : typeof x === 'boolean' ? t(x ? 'rules.yes' : 'rules.no') : f.kind === 'moveType' ? t(`moveTypes.${x}`) : String(x);
    let input: string;
    if (f.kind === 'bool') {
      input = `<select class="ed-select" data-rule="${esc(path)}" data-kind="bool"><option value="1" ${v === true ? 'selected' : ''}>${esc(t('rules.yes'))}</option><option value="0" ${v === false ? 'selected' : ''}>${esc(t('rules.no'))}</option></select>`;
    } else if (f.kind === 'moveType') {
      input = `<select class="ed-select" data-rule="${esc(path)}" data-kind="moveType">${MOVE_TYPES.map((mt) => `<option value="${mt}" ${v === mt ? 'selected' : ''}>${esc(t(`moveTypes.${mt}`))}</option>`).join('')}</select>`;
    } else {
      const [lo, hi] = f.limits ?? [0, 99];
      input = `<input type="number" class="ew-input ed-num" ${lo < 0 ? '' : 'inputmode="numeric"'} enterkeyhint="done" data-rule="${esc(path)}" data-lo="${lo}" data-hi="${hi}" min="${lo}" max="${hi}" value="${v ?? ''}" placeholder="${esc(show(orig))}">`;
    }
    return `<div class="rule${changed ? ' changed' : ''}"><span class="rl">${esc(label)}</span>${input}
      <span class="orig" title="${esc(t('editor.original'))}">${esc(show(orig))}</span>
      <button class="ed-chip reset" data-cmd="resetRule" data-id="${esc(path)}" ${changed ? '' : 'disabled'} aria-label="${esc(t('editor.reset'))}" title="${esc(t('editor.reset'))}">↺</button></div>`;
  }

  private card(prefix: string, title: string, body: string): string {
    const n = changesUnder(this.ed.map.rules.custom, prefix);
    return `<div class="rulecard${n ? ' changed' : ''}"><div class="ed-line"><b>${esc(title)}</b>${n ? `<span class="ed-badge">${n}</span>` : ''}
      <button class="ed-chip" data-cmd="resetCard" data-id="${esc(prefix)}" ${n ? '' : 'disabled'}>${esc(t('editor.resetCard'))}</button></div>${body}</div>`;
  }

  private pickChips(cmd: string, list: readonly string[], current: string, label: (k: string) => string, prefix: (k: string) => string): string {
    const c = this.ed.map.rules.custom;
    return `<div class="ed-chips">${list
      .map((k) => `<button class="ed-chip${k === current ? ' on' : ''}${changesUnder(c, prefix(k)) ? ' mod' : ''}" data-cmd="${cmd}" data-id="${esc(k)}">${esc(label(k))}</button>`)
      .join('')}</div>`;
  }

  /** Compact picker for long lists (units, terrains, COs); • marks the ones with changes. */
  private pickSelect(set: string, list: readonly string[], current: string, label: (k: string) => string, prefix: (k: string) => string): string {
    const c = this.ed.map.rules.custom;
    return `<select class="ed-select ed-pick" data-set="${set}">${list
      .map((k) => `<option value="${esc(k)}" ${k === current ? 'selected' : ''}>${esc(label(k))}${changesUnder(c, prefix(k)) ? ' •' : ''}</option>`)
      .join('')}</select>`;
  }

  /** Where each unit comes from (the base game or another) and whether it is banned. */
  private originHtml(): string {
    const m = this.ed.map;
    return UNIT_TYPES.filter((u) => GAMES.some((g) => GAME_RULES[g]?.units[u]))
      .map((u) => {
        const own = m.rules.units?.[u];
        const opts = [`<option value="">${esc(t('editor.fromBase'))}</option>`]
          .concat(GAMES.filter((g) => GAME_RULES[g]?.units[u]).map((g) => `<option value="${g}" ${own === g ? 'selected' : ''}>${esc(t(`gamesShort.${g}`))}</option>`))
          .join('');
        const banned = m.rules.bannedUnits?.includes(u);
        return `<div class="rule${own || banned ? ' changed' : ''}"><span class="rl">${esc(unitName(u))}</span><select class="ed-select" data-origin="${u}">${opts}</select>
          <button class="ed-chip${banned ? ' on' : ''}" data-cmd="ban" data-id="${u}">${esc(t('editor.banned'))}</button></div>`;
      })
      .join('');
  }

  /** The open card's fields. */
  private tabHtml(tab: RulesTab): string {
    const m = this.ed.map;
    const exact = this.view.exact();
    const units = UNIT_TYPES.filter((u) => exact.units[u]);
    switch (tab) {
      case 'general':
        return this.card('general', t('rules.sections.general'), GENERAL_FIELDS.map((f) => this.field(`general.${f.key}`, f, t(`rules.general.${f.key}`))).join(''));
      case 'units': {
        if (!exact.units[this.unitCard] && units[0]) this.unitCard = units[0];
        const u = this.unitCard;
        const fields = UNIT_FIELDS.filter((f) => f.key !== 'capacity' || exact.units[u]?.carries).map((f) => this.field(`units.${u}.${f.key}`, f, t(`rules.unitField.${f.key}`)));
        return this.pickSelect('unitCard', units, u, unitName, (k) => `units.${k}`) + this.card(`units.${u}`, unitName(u), fields.join(''));
      }
      case 'damage': {
        if (!exact.units[this.damageUnit] && units[0]) this.damageUnit = units[0];
        const u = this.damageUnit;
        const w = this.damageWeapon;
        const weapons = (['primary', 'secondary'] as const)
          .map((x) => `<button class="ed-chip${w === x ? ' on' : ''}" data-cmd="weapon" data-id="${x}">${esc(t(`rules.${x}`))}</button>`)
          .join('');
        const grid = units.map((target) => this.field(`units.${u}.${w}.${target}`, { key: target, kind: 'number', limits: [0, 255] }, unitName(target))).join('');
        return (
          this.pickSelect('damageUnit', units, u, unitName, (k) => `units.${k}.primary`) +
          `<div class="ed-chips">${weapons}</div><p class="ed-note">${esc(t('editor.damageHint'))}</p>` +
          this.card(`units.${u}.${w}`, `${unitName(u)} — ${t(`rules.${w}`)}`, `<div class="rulegrid">${grid}</div>`)
        );
      }
      case 'terrains': {
        const list = TERRAINS.filter((x) => x !== 'structure');
        const tr = this.terrainCard;
        const fields = TERRAIN_FIELDS.filter((f) => f.key !== 'income' || isProperty(tr as never)).map((f) => this.field(`terrains.${tr}.${f.key}`, f, t(`rules.terrainField.${f.key}`)));
        return this.pickSelect('terrainCard', list, tr, terrainName, (k) => `terrains.${k}`) + this.card(`terrains.${tr}`, terrainName(tr), fields.join(''));
      }
      case 'moves': {
        const mt = this.moveCard;
        const grid = TERRAINS.filter((x) => x !== 'structure')
          .map((tr) => this.field(`moveCosts.${mt}.${tr}`, { key: tr, kind: 'number', limits: [-1, 15] }, terrainName(tr)))
          .join('');
        return (
          this.pickChips('moveCard', MOVE_TYPES, mt, (k) => t(`moveTypes.${k}`), (k) => `moveCosts.${k}`) +
          `<p class="ed-note">${esc(t('editor.moveHint'))}</p>` +
          this.card(`moveCosts.${mt}`, t(`moveTypes.${mt}`), `<div class="rulegrid">${grid}</div>`)
        );
      }
      case 'cos': {
        const cos = Object.keys(exact.cos).sort();
        if (!exact.cos[this.coCard]) this.coCard = cos.find((k) => k.startsWith(`${m.rules.base}:`)) ?? cos[0] ?? '';
        const id = this.coCard;
        const blocks = [0, 1, 2]
          .map((b) => `<button class="ed-chip${this.coBlock === b ? ' on' : ''}" data-cmd="coBlock" data-id="${b}">${esc(t(`rules.blocks.${b}`))}</button>`)
          .join('');
        const fields = CO_FIELDS.map((f) => this.field(`cos.${id}.${f.key}`, f, t(`rules.coField.${f.key}`))).join('');
        const block = CO_BLOCK_FIELDS.map((f) => {
          const stat = f.key.startsWith('stats.');
          const key = stat ? (f.key.split('.')[2] ?? f.key) : f.key;
          return this.field(`cos.${id}.blocks.${this.coBlock}.${f.key}`, f, t(`rules.coField.${key}`) + (stat ? ` (${t('unitClasses.all')})` : ''));
        }).join('');
        const opts = cos.map((k) => `<option value="${k}" ${k === id ? 'selected' : ''}>${esc(coLabel(k))}${changesUnder(m.rules.custom, `cos.${k}`) ? ' •' : ''}</option>`).join('');
        return `<label class="ed-field"><span>CO</span><select class="ed-select" data-set="coCard">${opts}</select></label>` + this.card(`cos.${id}`, coLabel(id), fields + `<div class="ed-chips">${blocks}</div>` + block);
      }
    }
  }

  /** First page: the base game, exact or custom rules (dropping changes asks twice), the quick presets. */
  private gameHtml(): string {
    const m = this.ed.map;
    const c = m.rules.custom;
    const games = GAMES.map((g) => `<button class="ed-chip${m.rules.base === g ? ' on' : ''}" data-cmd="base" data-id="${g}">${esc(t(`games.${g}`))}</button>`).join('');
    const asking = this.view.asking === confirmKey('custom', 'off');
    const ask = asking ? askHtml('custom', 'off', '', true, t('editor.confirmExact'), t('editor.ui.yesExact')) : '';
    const presets = c
      ? `<h3>${esc(t('editor.presetsTitle'))}</h3><div class="ed-chips">${(Object.keys(PRESETS) as Preset[])
          .map((p) => `<button class="ed-chip${presetActive(c, p) ? ' on' : ''}" data-cmd="preset" data-id="${p}">${esc(t(`editor.presets.${p}`))}</button>`)
          .join('')}</div>`
      : '';
    return `<h3>${esc(t('home.baseGame'))}</h3><div class="ed-chips">${games}</div>
      <div class="ed-chips"><button class="ed-chip${c ? '' : ' on'}" data-cmd="custom" data-id="off">${esc(t('home.exactRules'))}</button>
      <button class="ed-chip${c ? ' on' : ''}" data-cmd="custom" data-id="on">${esc(t('home.customBadge'))}</button></div>${ask}
      <p class="ed-note">${esc(t(c ? 'editor.customHint' : 'editor.exactHint', { game: t(`games.${m.rules.base}`) }))}</p>${presets}`;
  }

  /**
   * The panel's pages: the game and its rules, the cards of custom rules (general, units, damage,
   * terrains, movement, COs) when the rules are custom, and where each unit comes from.
   */
  html(asked?: string): PanelView {
    const custom = !!this.ed.map.rules.custom;
    const ids = ['game', ...(custom ? RULES_TABS : []), 'origin'];
    const tabs = ids.map((id) => ({ id, label: id === 'game' ? t('editor.ui.game') : id === 'origin' ? t('editor.ui.origin') : t(`editor.rulesTabs.${id}`) }));
    const page = pickPage(tabs, asked);
    let body: string;
    if (page === 'game') body = this.gameHtml();
    else if (page === 'origin') body = `<p class="ed-note">${esc(t('editor.unitOriginHint'))}</p>${this.originHtml()}`;
    else body = this.tabHtml(page as RulesTab);
    return { tabs, page, body };
  }

  /** The panel's buttons. */
  click(cmd: string, id: string): Handled {
    const ed = this.ed;
    switch (cmd) {
      case 'base':
        ed.edit((m) => {
          if (m.rules.base === id) return false;
          m.rules.base = id as GameId;
          // COs keep their game ("aw2:andy"); custom fields stay as written.
        });
        return 'touch';
      case 'custom':
        ed.edit((m) => {
          if ((id === 'on') === !!m.rules.custom) return false;
          if (id === 'on') m.rules.custom = {};
          else delete m.rules.custom;
        });
        return 'touch';
      case 'customYes':
        ed.edit((m) => {
          delete m.rules.custom;
        });
        return 'touch';
      case 'preset':
        ed.edit(() => togglePreset(this.customRules(), this.view.exact(), id as Preset));
        return 'touch';
      case 'resetRule':
        ed.edit(() => resetField(this.customRules(), id));
        return 'touch';
      case 'resetCard':
        ed.edit(() => resetCard(this.customRules(), id));
        return 'touch';
      case 'ban':
        ed.edit((m) => {
          const list = new Set(m.rules.bannedUnits ?? []);
          if (list.has(id as UnitTypeId)) list.delete(id as UnitTypeId);
          else list.add(id as UnitTypeId);
          if (list.size) m.rules.bannedUnits = [...list];
          else delete m.rules.bannedUnits;
        });
        return 'touch';
      case 'weapon':
        this.damageWeapon = id as 'primary' | 'secondary';
        return 'touch';
      case 'moveCard':
        this.moveCard = id as typeof this.moveCard;
        return 'touch';
      case 'coBlock':
        this.coBlock = Number(id);
        return 'touch';
    }
    return null;
  }

  /** The panel's fields (card pickers, rule values, unit origins); false when the field is not the panel's. */
  change(d: DOMStringMap, value: string): boolean {
    const ed = this.ed;
    if (d.set === 'coCard') this.coCard = value;
    else if (d.set === 'unitCard') this.unitCard = value as UnitTypeId;
    else if (d.set === 'damageUnit') this.damageUnit = value as UnitTypeId;
    else if (d.set === 'terrainCard') this.terrainCard = value;
    else if (d.rule) {
      const path = d.rule;
      let rv: RuleValue;
      if (d.kind === 'bool') rv = value === '1';
      else if (d.kind === 'moveType') rv = value;
      else rv = intOrNull(value);
      const limits = d.lo !== undefined ? ([Number(d.lo), Number(d.hi)] as const) : undefined;
      // Movement costs: 0 is not allowed (impassable is -1).
      if (path.startsWith('moveCosts.') && rv === 0) rv = 1;
      ed.edit(() => setField(this.customRules(), this.view.exact(), path, rv, limits));
    } else if (d.origin) {
      const unit = d.origin as UnitTypeId;
      ed.edit((m) => {
        const units = { ...m.rules.units };
        if (value) units[unit] = value as GameId;
        else delete units[unit];
        if (Object.keys(units).length) m.rules.units = units;
        else delete m.rules.units;
      });
    } else return false;
    return true;
  }
}
