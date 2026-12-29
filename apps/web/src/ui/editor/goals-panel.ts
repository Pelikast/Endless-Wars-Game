import { STRUCTURE_TYPES, UNIT_TYPES, WEATHERS, type MapEvent, type Objective } from '@awm/engine';
import type { Editor } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { unitName } from '../../names.js';
import { esc } from '../dom.js';
import { baseGoal, objectiveLines } from '../objectives.js';
import { pickPage, type PanelView } from './frame.js';
import { fieldHtml, numberInput } from './panels.js';
import { playerSelect, type EditorView } from './view.js';

/** The objectives the editor can add: a group of starting units only comes with a mission read from a ROM. */
export type AddableObjective = Exclude<Objective['type'], 'protectGroup'>;

const OBJECTIVE_TYPES: AddableObjective[] = ['reach', 'capture', 'day', 'destroyStructures', 'destroySeams', 'protectUnit', 'eliminateType', 'timeLimit'];

/** Objectives whose tiles (or unit) are chosen on the map. */
export const PICKED_OBJECTIVES: readonly Objective['type'][] = ['reach', 'capture', 'protectUnit'];

/** One objective: its type and what it reads in the game, who it is for and its parameters. */
function objectiveHtml(view: EditorView, o: Objective, i: number): string {
  const ed = view.ed;
  const m = ed.map;
  const text = objectiveLines({ ...m, objectives: [o], events: [], captureLimit: undefined, dayLimit: undefined }, m.players[o.player]?.team ?? o.player)[1] ?? '';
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
  } else if (o.type === 'timeLimit') {
    const minutes = numberInput(`data-obj="${i}" data-of="minutes"`, Math.round(o.seconds / 60), 1, 999);
    params = fieldHtml(t('editor.timedPlayer'), playerSelect(ed, `data-obj="${i}" data-of="timed"`, o.timed)) + fieldHtml(t('editor.minutes'), minutes);
  } else if (PICKED_OBJECTIVES.includes(o.type)) {
    params = `<button class="ed-chip" data-cmd="pick" data-id="${i}">${esc(t(o.type === 'protectUnit' ? 'editor.pickUnitBtn' : 'editor.pickTilesBtn'))}</button>`;
  }
  return `<section class="ed-card" style="--army:${view.color(o.player)}"><div class="ed-cardhead"><b>${esc(t(`editor.objectiveTypes.${o.type}`))}</b>
      <button class="ed-chip" data-cmd="removeObjective" data-id="${i}" aria-label="${esc(t('editor.delete'))}" title="${esc(t('editor.delete'))}">✕</button></div>
    <p class="ed-note">${esc(text)}</p>
    ${o.type === 'protectGroup' ? '' : fieldHtml(t('editor.forPlayer'), playerSelect(ed, `data-obj="${i}" data-of="player"`, o.player))}${params}</section>`;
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
    body: `<p class="ed-note">${esc(baseGoal(m))}</p>${objectives}<h3>${esc(t('editor.addObjective'))}</h3><div class="ed-chips">${add}</div>`,
  };
}


/** A new objective of this type for player 1 (against player 2 when it has a target), at the cursor for a tile. */
export function newObjective(ed: Editor, type: AddableObjective): Objective {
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
    case 'timeLimit':
      return { type, player: enemy, timed: 0, seconds: 30 * 60 };
  }
}
