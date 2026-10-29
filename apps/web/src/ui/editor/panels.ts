import { AI_PROFILE_SET_COUNT, LANDSCAPES, WEATHERS, type MapDef, type MapIssue } from '@awm/engine';
import { ARMIES, MAX_SIZE, MIN_SIZE } from '../../editor/doc.js';
import type { Editor } from '../../editor/editor.js';
import type { SavedMap } from '../../editor/store.js';
import { t } from '../../i18n/index.js';
import { armyName, coLabel, unitName } from '../../names.js';
import { mapArmies } from '../../game/setup-draft.js';
import { esc } from '../dom.js';
import { toolsHtml } from './bars.js';
import { intOrNull, type EditorView } from './view.js';

/** The editor's menu (☰, gamepad Start): tools, panels, undo / redo, Try and Publish. */
export function menuHtml(view: EditorView): string {
  const ed = view.ed;
  const items = (['file', 'map', 'players', 'goals', 'talk', 'rules'] as const)
    .map((p) => `<button data-cmd="panel" data-id="${p}">${esc(t(`editor.panels.${p}`))}</button>`)
    .join('');
  return `<h2>${esc(t('editor.title'))}</h2>${toolsHtml(view)}
    <div class="ed-grid">${items}<button data-cmd="undo" ${ed.canUndo ? '' : 'disabled'}>${esc(t('editor.undo'))}</button><button data-cmd="redo" ${ed.canRedo ? '' : 'disabled'}>${esc(t('editor.redo'))}</button>
    <button class="primary" data-cmd="test">${esc(t('editor.test'))}</button><button data-cmd="publish">${esc(t('editor.publish'))}</button></div>
    <p class="small">${esc(t('editor.controlsHint'))}</p>`;
}

/**
 * File panel: save, export, import, publish, quit, a new map and the maps kept on this device.
 * `accept` is the file input's accept attribute (none on iOS, see `acceptAttr`).
 */
export function fileHtml(ed: Editor, saved: SavedMap[], status: string, accept: string): string {
  const m = ed.map;
  const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
  const list = saved.length
    ? saved
        .map(
          (s) => `<div class="ed-row"><button class="grow-btn" data-cmd="openMap" data-id="${esc(s.id)}"><b>${esc(s.map.name || t('editor.untitled'))}</b>
            <span class="small">${esc(t('home.size', { w: s.map.width, h: s.map.height }))} · ${esc(fmt.format(s.updated))}</span></button>
            <button data-cmd="deleteMap" data-id="${esc(s.id)}" aria-label="${esc(t('editor.delete'))}">✕</button></div>`,
        )
        .join('')
    : `<p class="small">${esc(t('editor.noMaps'))}</p>`;
  return `<h2>${esc(t('editor.panels.file'))}</h2>
    ${status ? `<p class="status" role="status">${esc(status)}</p>` : ''}
    <div class="ed-grid"><button data-cmd="save">${esc(t('editor.save'))}</button><button data-cmd="export">${esc(t('editor.export'))}</button>
    <button data-cmd="import">${esc(t('editor.import'))}</button><button data-cmd="publish">${esc(t('editor.publish'))}</button><button data-cmd="quit">${esc(t('editor.quit'))}</button></div>
    <input type="file" class="mapfile"${accept} hidden>
    <p class="small">${esc(t('editor.autosave'))}</p>
    <h3>${esc(t('editor.newMap'))}</h3>
    <div class="row"><label class="ed-field">${esc(t('editor.width'))} <input type="number" class="newW" min="${MIN_SIZE}" max="${MAX_SIZE}" value="${m.width}"></label>
    <label class="ed-field">${esc(t('editor.height'))} <input type="number" class="newH" min="${MIN_SIZE}" max="${MAX_SIZE}" value="${m.height}"></label>
    <button data-cmd="newMap">${esc(t('editor.create'))}</button></div>
    <h3>${esc(t('editor.myMaps'))}</h3>${list}`;
}

/** Map fields edited by number or text inputs (`data-map`). */
export type MapField = 'name' | 'startingFunds' | 'fundsPerProperty' | 'dayLimit' | 'captureLimit' | 'aiProfileSet';

function numberField(field: MapField, value: number | undefined, label: string, lo: number, hi: number, placeholder = ''): string {
  return `<label class="ed-field">${esc(label)} <input type="number" data-map="${field}" min="${lo}" max="${hi}" value="${value ?? ''}" placeholder="${esc(placeholder)}"></label>`;
}

/** Map panel: name, size, transforms, symmetry, fog, weather, landscape, funds, victory limits, the computer's profile set. */
export function mapHtml(ed: Editor): string {
  const m = ed.map;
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
    <div class="row">${numberField('startingFunds', m.startingFunds, t('editor.startingFunds'), 0, 999990, '0')}
    ${numberField('fundsPerProperty', m.fundsPerProperty, t('editor.fundsPerProperty'), 0, 99990, '1000')}</div>
    <h3>${esc(t('editor.victory'))}</h3>
    <div class="row">${numberField('dayLimit', m.dayLimit, t('editor.dayLimit'), 0, 99, '—')}
    ${numberField('captureLimit', m.captureLimit, t('editor.captureLimit'), 0, 99, '—')}</div>
    <p class="small">${esc(t('editor.victoryHint'))}</p>
    <h3>${esc(t('home.computer'))}</h3>
    <div class="row">${numberField('aiProfileSet', m.aiProfileSet, t('editor.aiProfileSet'), 0, AI_PROFILE_SET_COUNT - 1, '1')}</div>
    <p class="small">${esc(t('editor.aiProfileSetHint'))}</p>`;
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

/** Players panel: one card per army (army, team, CO, tag partner, funds, human or computer). */
export function playersHtml(view: EditorView): string {
  const ed = view.ed;
  const m = ed.map;
  const ai = mapArmies(m);
  const cards = m.players
    .map((p, i) => {
      const armies = ARMIES.map((a) => `<option value="${a}" ${p.army === a ? 'selected' : ''}>${esc(armyName(a))}</option>`).join('');
      const teams = Array.from({ length: 4 }, (_, k) => `<option value="${k}" ${(p.team ?? i) === k ? 'selected' : ''}>${esc(t('editor.team', { n: k + 1 }))}</option>`).join('');
      const who = (['human', 'computer'] as const)
        .map((k) => `<button class="chip${ai[i] === (k === 'computer') ? ' on' : ''}" data-cmd="who" data-player="${i}" data-id="${k}-${i}">${esc(t(`home.${k}`))}</button>`)
        .join('');
      return `<section class="player" style="--army:${view.color(i)}"><b>${esc(t('home.player', { n: i + 1 }))}</b>
        <label class="ed-field">${esc(t('editor.army'))} <select data-player="${i}" data-pf="army">${armies}</select></label>
        <label class="ed-field">${esc(t('editor.teamLabel'))} <select data-player="${i}" data-pf="team">${teams}</select></label>
        <label class="ed-field">CO <select data-player="${i}" data-pf="co">${coOptions(ed, p.co, false, t('home.noCo'))}</select></label>
        <label class="ed-field">${esc(t('home.tagCo'))} <select data-player="${i}" data-pf="tagCo">${coOptions(ed, p.tagCo, true, t('home.noTag'))}</select></label>
        <label class="ed-field">${esc(t('editor.playerFunds'))} <input type="number" data-player="${i}" data-pf="funds" min="0" max="999990" value="${p.funds ?? ''}" placeholder="${m.startingFunds ?? 0}"></label>
        <div class="chips">${who}</div>
        ${m.players.length > 2 ? `<button data-cmd="removePlayer" data-id="${i}">${esc(t('editor.removePlayer'))}</button>` : ''}</section>`;
    })
    .join('');
  return `<h2>${esc(t('editor.panels.players'))}</h2><p class="small">${esc(t('editor.playersHint'))}</p>${cards}
    ${m.players.length < 4 ? `<button data-cmd="addPlayer">${esc(t('editor.addPlayer'))}</button>` : ''}`;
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
      return `<li class="${i.blocking ? 'block' : ''}">${esc(text)}${i.detail ? `<br><span class="small">${esc(i.detail)}</span>` : ''}</li>`;
    })
    .join('');
  return `<h2>${esc(t('editor.panels.issues'))}</h2>${issues.length ? `<ul class="ed-issues">${lines}</ul>` : `<p>${esc(t('editor.noIssues'))}</p>`}`;
}
