import { AI_PROFILE_SET_COUNT, LANDSCAPES, WEATHERS, type MapDef, type MapIssue } from '@awm/engine';
import { ARMIES, MAX_SIZE, MIN_SIZE } from '../../editor/doc.js';
import type { Editor } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { armyName, coLabel, unitName } from '../../names.js';
import { mapArmies } from '../../game/setup-draft.js';
import { esc } from '../dom.js';
import { askHtml, pickPage, type PanelView } from './frame.js';
import { confirmKey, intOrNull, type EditorView } from './view.js';

/** Map fields edited by number or text inputs (`data-map`). */
export type MapField = 'name' | 'startingFunds' | 'fundsPerProperty' | 'dayLimit' | 'captureLimit' | 'aiProfileSet';

/** A number field a phone can type into: the numeric keyboard, text large enough not to zoom. */
export function numberInput(attrs: string, value: number | undefined, lo: number, hi: number, placeholder = ''): string {
  return `<input type="number" class="ew-input ed-num" inputmode="numeric" enterkeyhint="done" ${attrs} min="${lo}" max="${hi}" value="${value ?? ''}" placeholder="${esc(placeholder)}">`;
}

/** A labelled field: the label, then its control. */
export const fieldHtml = (label: string, control: string, cls = ''): string => `<label class="ed-field${cls ? ` ${cls}` : ''}"><span>${esc(label)}</span>${control}</label>`;

function numberField(field: MapField, value: number | undefined, label: string, lo: number, hi: number, placeholder = ''): string {
  return fieldHtml(label, numberInput(`data-map="${field}"`, value, lo, hi, placeholder));
}

/** Buttons of one choice, the current one lit. */
export function chipsHtml(cmd: string, list: readonly string[], current: string | null, label: (id: string) => string): string {
  return `<div class="ed-chips">${list
    .map((id) => `<button class="ed-chip${id === current ? ' on' : ''}" data-cmd="${cmd}" data-id="${esc(id)}" aria-pressed="${id === current}">${esc(label(id))}</button>`)
    .join('')}</div>`;
}

const MAP_PAGES = ['general', 'conditions', 'victory'] as const;

/** Map panel, in three pages: name, size, transforms and symmetry; fog, weather and landscape; funds, victory limits and the computer's profile set. */
export function mapHtml(ed: Editor, asked?: string): PanelView {
  const m = ed.map;
  const tabs = MAP_PAGES.map((id) => ({ id, label: t(id === 'general' ? 'editor.ui.general' : `editor.${id}`) }));
  const page = pickPage(tabs, asked);
  let body: string;
  if (page === 'conditions') {
    body = `<h3>${esc(t('editor.conditions'))}</h3>${chipsHtml('fog', ['fog'], m.fog ? 'fog' : null, () => t('home.fog'))}
      <h3>${esc(t('editor.weather'))}</h3>${chipsHtml('weather', WEATHERS, m.weather ?? 'clear', (w) => t(`editor.weathers.${w}`))}
      <h3>${esc(t('editor.landscape'))}</h3>${chipsHtml('landscape', LANDSCAPES, m.landscape ?? 'normal', (l) => t(`editor.landscapes.${l}`))}`;
  } else if (page === 'victory') {
    body = `<h3>${esc(t('editor.funds'))}</h3>
      ${numberField('startingFunds', m.startingFunds, t('editor.startingFunds'), 0, 999990, '0')}
      ${numberField('fundsPerProperty', m.fundsPerProperty, t('editor.fundsPerProperty'), 0, 99990, '1000')}
      <h3>${esc(t('editor.victory'))}</h3>
      ${numberField('dayLimit', m.dayLimit, t('editor.dayLimit'), 0, 99, '—')}
      ${numberField('captureLimit', m.captureLimit, t('editor.captureLimit'), 0, 99, '—')}
      <p class="ed-note">${esc(t('editor.victoryHint'))}</p>
      <h3>${esc(t('home.computer'))}</h3>
      ${numberField('aiProfileSet', m.aiProfileSet, t('editor.aiProfileSet'), 0, AI_PROFILE_SET_COUNT - 1, '1')}
      <p class="ed-note">${esc(t('editor.aiProfileSetHint'))}</p>`;
  } else {
    body = `${fieldHtml(t('editor.name'), `<input type="text" class="ew-input" data-map="name" maxlength="60" enterkeyhint="done" value="${esc(m.name)}">`, 'wide')}
      <h3>${esc(t('editor.size'))}</h3>
      <div class="ed-line">${fieldHtml(t('editor.width'), numberInput('class="resW"', m.width, MIN_SIZE, MAX_SIZE))}
      ${fieldHtml(t('editor.height'), numberInput('class="resH"', m.height, MIN_SIZE, MAX_SIZE))}
      <button class="ed-chip" data-cmd="resize">${esc(t('editor.resize'))}</button></div>
      <h3>${esc(t('editor.transform'))}</h3>${chipsHtml('transform', ['flipH', 'flipV', 'rotate180', 'rotateCW'], null, (op) => t(`editor.${op}`))}
      <h3>${esc(t('editor.symmetry'))}</h3>${chipsHtml('mirror', ['h', 'v', 'point'], null, (sym) => t(`editor.sym${sym === 'point' ? 'Point' : sym.toUpperCase()}`))}
      <p class="ed-note">${esc(t('editor.symmetryHint'))}</p>`;
  }
  return { tabs, page, body };
}

/** Sets a map field from its input: empty (or no limit, for the victory limits) removes it. */
export function setMapField(m: MapDef, field: MapField, value: string): void {
  if (field === 'name') {
    m.name = value.slice(0, 60);
    return;
  }
  const v = intOrNull(value);
  const max = field === 'aiProfileSet' ? AI_PROFILE_SET_COUNT - 1 : 999990;
  if (v === null || Number.isNaN(v) || (v <= 0 && (field === 'dayLimit' || field === 'captureLimit'))) delete m[field];
  else m[field] = Math.max(0, Math.min(max, v));
}

/** CO options: the map's game first, then the others; `dsOnly` for tag partners. */
function coOptions(ed: Editor, current: string | undefined, dsOnly: boolean, none: string): string {
  const base = ed.map.rules.base;
  const keys = Object.keys(ed.rules().cos)
    .filter((k) => !dsOnly || k.startsWith('awds:'))
    .sort((a, b) => Number(!a.startsWith(`${base}:`)) - Number(!b.startsWith(`${base}:`)) || a.localeCompare(b));
  return [`<option value="">${esc(none)}</option>`]
    .concat(keys.map((k) => `<option value="${k}" ${current === k ? 'selected' : ''}>${esc(coLabel(k))}</option>`))
    .join('');
}

/** Players panel: a page per army (army, team, CO, tag partner, funds, human or computer, removal asked twice), adding one at the end. */
export function playersHtml(view: EditorView, asked?: string): PanelView {
  const ed = view.ed;
  const m = ed.map;
  const tabs = m.players.map((_, i) => ({ id: String(i), label: t('home.player', { n: i + 1 }) }));
  const page = pickPage(tabs, asked);
  const i = Number(page);
  const p = m.players[i];
  if (!p) return { tabs, page, body: '' };
  const ai = mapArmies(m);
  const select = (pf: string, options: string) => `<select class="ed-select" data-player="${i}" data-pf="${pf}">${options}</select>`;
  const armies = ARMIES.map((a) => `<option value="${a}" ${p.army === a ? 'selected' : ''}>${esc(armyName(a))}</option>`).join('');
  const teams = Array.from({ length: 4 }, (_, k) => `<option value="${k}" ${(p.team ?? i) === k ? 'selected' : ''}>${esc(t('editor.team', { n: k + 1 }))}</option>`).join('');
  const who = (['human', 'computer'] as const)
    .map((k) => `<button class="ed-chip${ai[i] === (k === 'computer') ? ' on' : ''}" data-cmd="who" data-player="${i}" data-id="${k}-${i}">${esc(t(`home.${k}`))}</button>`)
    .join('');
  const remove =
    m.players.length > 2
      ? askHtml('removePlayer', String(i), t('editor.removePlayer'), view.asking === confirmKey('removePlayer', String(i)), t('editor.confirmRemovePlayer'), t('editor.ui.yesRemove'))
      : '';
  const body = `<section class="ed-card" style="--army:${view.color(i)}">
      ${fieldHtml(t('editor.army'), select('army', armies))}
      ${fieldHtml(t('editor.teamLabel'), select('team', teams))}
      ${fieldHtml('CO', select('co', coOptions(ed, p.co, false, t('home.noCo'))))}
      ${fieldHtml(t('home.tagCo'), select('tagCo', coOptions(ed, p.tagCo, true, t('home.noTag'))))}
      ${fieldHtml(t('editor.playerFunds'), numberInput(`data-player="${i}" data-pf="funds"`, p.funds, 0, 999990, String(m.startingFunds ?? 0)))}
      <div class="ed-chips">${who}</div>${remove}</section>
    ${m.players.length < 4 ? `<button class="ed-chip" data-cmd="addPlayer">${esc(t('editor.addPlayer'))}</button>` : ''}
    <p class="ed-note">${esc(t('editor.playersHint'))}</p>`;
  return { tabs, page, body };
}

/** Sets a player field from its input (`data-pf`); false when the player or field is unknown. */
export function setPlayerField(m: MapDef, index: number, field: string, value: string): boolean {
  const p = m.players[index];
  if (!p) return false;
  if (field === 'army') p.army = value;
  else if (field === 'team') p.team = Number(value);
  else if (field === 'co' || field === 'tagCo') {
    if (value) p[field] = value;
    else delete p[field];
  } else if (field === 'funds') {
    const v = intOrNull(value);
    if (v === null || Number.isNaN(v)) delete p.funds;
    else p.funds = Math.max(0, Math.min(999990, v));
  } else return false;
  return true;
}

/** Problems panel: what `mapIssues` found, blocking ones marked. */
export function issuesHtml(ed: Editor, issues: MapIssue[]): string {
  const m = ed.map;
  const lines = issues
    .map((i) => {
      const text = t(`editor.issues.${i.code}`, {
        army: i.player !== undefined ? armyName(m.players[i.player]?.army ?? '') : '',
        unit: i.unit ? unitName(i.unit) : '',
        x: (i.x ?? 0) + 1,
        y: (i.y ?? 0) + 1,
      });
      return `<li class="${i.blocking ? 'block' : ''}">${esc(text)}${i.detail ? `<br><span class="ed-note">${esc(i.detail)}</span>` : ''}</li>`;
    })
    .join('');
  return issues.length ? `<ul class="ed-issues">${lines}</ul>` : `<p>${esc(t('editor.noIssues'))}</p>`;
}
