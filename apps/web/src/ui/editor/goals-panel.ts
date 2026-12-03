import { STRUCTURE_TYPES, UNIT_TYPES, WEATHERS, type MapDef, type MapEvent, type Objective } from '@awm/engine';
import type { Editor } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { unitName } from '../../names.js';
import { esc } from '../dom.js';
import { objectiveLines } from '../objectives.js';
import { pickPage, type PanelView } from './frame.js';
import { fieldHtml, numberInput } from './panels.js';
import { intOrNull, playerSelect, type EditorView } from './view.js';

export const OBJECTIVE_TYPES: Objective['type'][] = ['reach', 'capture', 'day', 'destroyStructures', 'destroySeams', 'protectUnit', 'eliminateType'];

/** Objectives whose tiles (or unit) are chosen on the map. */
export const PICKED_OBJECTIVES: readonly Objective['type'][] = ['reach', 'capture', 'protectUnit'];

/** One objective: its type and what it reads in the game, who it is for and its parameters. */
function objectiveHtml(view: EditorView, o: Objective, i: number): string {
  const ed = view.ed;
  const m = ed.map;
  const text = objectiveLines({ ...m, objectives: [o], events: [], captureLimit: undefined }, m.players[o.player]?.team ?? o.player)[1] ?? '';
  const select = (field: string, options: string) => `<select class="ed-select" data-obj="${i}" data-of="${field}">${options}</select>`;
  let params = '';
  if (o.type === 'day') params = fieldHtml(t('editor.day'), numberInput(`data-obj="${i}" data-of="day"`, o.day, 2, 99));
  else if (o.type === 'destroyStructures') {
    const kinds = [`<option value="">${esc(t('editor.anyStructure'))}</option>`]
      .concat(STRUCTURE_TYPES.map((k) => `<option value="${k}" ${o.kind === k ? 'selected' : ''}>${esc(t(`structures.${k}`))}</option>`))
      .join('');
    params = fieldHtml(t('editor.kind'), select('kind', kinds)) + fieldHtml(t('editor.count'), numberInput(`data-obj="${i}" data-of="count"`, o.count, 1, 99, t('editor.all')));
  } else if (o.type === 'eliminateType') {
    const units = UNIT_TYPES.map((u) => `<option value="${u}" ${o.unit === u ? 'selected' : ''}>${esc(unitName(u))}</option>`).join('');
    params = fieldHtml(t('editor.target'), playerSelect(ed, `data-obj="${i}" data-of="target"`, o.target)) + fieldHtml(t('info.unit'), select('unit', units));
  } else if (PICKED_OBJECTIVES.includes(o.type)) {
    params = `<button class="ed-chip" data-cmd="pick" data-id="${i}">${esc(t(o.type === 'protectUnit' ? 'editor.pickUnitBtn' : 'editor.pickTilesBtn'))}</button>`;
  }
  return `<section class="ed-card" style="--army:${view.color(o.player)}"><div class="ed-cardhead"><b>${esc(t(`editor.objectiveTypes.${o.type}`))}</b>
      <button class="ed-chip" data-cmd="removeObjective" data-id="${i}" aria-label="${esc(t('editor.delete'))}" title="${esc(t('editor.delete'))}">✕</button></div>
    <p class="ed-note">${esc(text)}</p>
    ${fieldHtml(t('editor.forPlayer'), playerSelect(ed, `data-obj="${i}" data-of="player"`, o.player))}${params}</section>`;
}

/** One scripted event: its day, whose turn, how often, weather, funds, and its reinforcements placed on the map. */
function eventHtml(view: EditorView, e: MapEvent, i: number): string {
  const ed = view.ed;
  const w = [`<option value="">${esc(t('editor.noChange'))}</option>`]
    .concat(WEATHERS.map((x) => `<option value="${x}" ${e.weather === x ? 'selected' : ''}>${esc(t(`editor.weathers.${x}`))}</option>`))
    .join('');
  const num = (field: string, value: number | undefined, lo: number, hi: number, placeholder = '') => numberInput(`data-ev="${i}" data-ef="${field}"`, value, lo, hi, placeholder);
  return `<section class="ed-card" style="--army:${view.color(e.player ?? 0)}"><div class="ed-cardhead"><b>${esc(t('editor.eventTitle', { day: e.day }))}</b>
      <button class="ed-chip" data-cmd="removeEvent" data-id="${i}" aria-label="${esc(t('editor.delete'))}" title="${esc(t('editor.delete'))}">✕</button></div>
    ${fieldHtml(t('editor.day'), num('day', e.day, 1, 99))}
    ${fieldHtml(t('editor.turnOf'), playerSelect(ed, `data-ev="${i}" data-ef="player"`, e.player ?? 0))}
    ${fieldHtml(t('editor.every'), num('every', e.every, 0, 30, '—'))}
    ${fieldHtml(t('editor.weather'), `<select class="ed-select" data-ev="${i}" data-ef="weather">${w}</select>`)}
    ${fieldHtml(t('editor.giveFunds'), num('funds', e.funds?.[0]?.amount, 0, 999990, '0'))}
    <button class="ed-chip" data-cmd="layer" data-id="${i}">${esc(t('editor.placeUnits', { n: e.units?.length ?? 0 }))}</button></section>`;
}

/** Goals panel, in two pages: the objectives (each with its parameters) and the scripted events. */
export function goalsHtml(view: EditorView, asked?: string): PanelView {
  const m = view.ed.map;
  const tabs = [
    { id: 'objectives', label: t('editor.panels.goals') },
    { id: 'events', label: t('editor.events') },
  ];
  const page = pickPage(tabs, asked);
  if (page === 'events') {
    const events = (m.events ?? []).map((e, i) => eventHtml(view, e, i)).join('');
    return { tabs, page, body: `<p class="ed-note">${esc(t('editor.eventsHint'))}</p>${events}<button class="ed-chip" data-cmd="addEvent">${esc(t('editor.addEvent'))}</button>` };
  }
  const objectives = (m.objectives ?? []).map((o, i) => objectiveHtml(view, o, i)).join('');
  const add = OBJECTIVE_TYPES.map((k) => `<button class="ed-chip" data-cmd="addObjective" data-id="${k}">${esc(t(`editor.objectiveTypes.${k}`))}</button>`).join('');
  return {
    tabs,
    page,
    body: `<p class="ed-note">${esc(t('objectives.default'))}</p>${objectives}<h3>${esc(t('editor.addObjective'))}</h3><div class="ed-chips">${add}</div>`,
  };
}


/** A new objective of this type for player 1 (against player 2 when it has a target), at the cursor for a tile. */
export function newObjective(ed: Editor, type: Objective['type']): Objective {
  const [x, y] = ed.cursor;
  const enemy = ed.map.players.length > 1 ? 1 : 0;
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
      return { type, player: 0, unit: Math.max(0, ed.map.units.findIndex((u) => u.owner === 0)) };
    case 'eliminateType':
      return { type, player: 0, target: enemy, unit: 'infantry' };
  }
}

/** Sets an objective field from its input (`data-of`); false when nothing changed. */
export function setObjectiveField(m: MapDef, index: number, field: string, value: string): boolean {
  const o = m.objectives?.[index] as Record<string, unknown> | undefined;
  if (!o) return false;
  const v = intOrNull(value);
  if (field === 'kind' || field === 'unit') {
    if (value) o[field] = value;
    else delete o[field];
  } else if (field === 'count' && (v === null || v <= 0)) delete o.count;
  else if (v !== null && !Number.isNaN(v)) o[field] = Math.max(field === 'day' ? 2 : 0, v);
  return true;
}

/** Sets an event field from its input (`data-ef`); false when the event is unknown. */
export function setEventField(m: MapDef, index: number, field: string, value: string): boolean {
  const ev = m.events?.[index];
  if (!ev) return false;
  const v = intOrNull(value);
  // Days as the input allows (a day past 999 would drop the event from the map file).
  if (field === 'day') ev.day = v === null || Number.isNaN(v) ? 1 : Math.max(1, Math.min(99, v));
  else if (field === 'player') {
    ev.player = Number(value);
    for (const f of ev.funds ?? []) f.player = ev.player;
  } else if (field === 'every') {
    if (!v || v <= 0) delete ev.every;
    else ev.every = v;
  } else if (field === 'weather') {
    if (value) ev.weather = value as typeof ev.weather;
    else delete ev.weather;
  } else if (field === 'funds') {
    if (!v || v <= 0) delete ev.funds;
    else ev.funds = [{ player: ev.player ?? 0, amount: Math.min(999990, v) }];
  }
  return true;
}
