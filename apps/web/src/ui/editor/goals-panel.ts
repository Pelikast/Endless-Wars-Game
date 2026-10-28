import { STRUCTURE_TYPES, UNIT_TYPES, WEATHERS, type MapDef, type Objective } from '@awm/engine';
import type { Editor } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { unitName } from '../../names.js';
import { esc } from '../dom.js';
import { objectiveLines } from '../objectives.js';
import { intOrNull, playerSelect, type EditorView } from './view.js';

export const OBJECTIVE_TYPES: Objective['type'][] = ['reach', 'capture', 'day', 'destroyStructures', 'destroySeams', 'protectUnit', 'eliminateType'];

/** Objectives whose tiles (or unit) are chosen on the map. */
export const PICKED_OBJECTIVES: readonly Objective['type'][] = ['reach', 'capture', 'protectUnit'];

/** Goals panel: the objectives (each with its parameters) and the scripted events. */
export function goalsHtml(view: EditorView): string {
  const ed = view.ed;
  const m = ed.map;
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
        params = `<label class="ed-field">${esc(t('editor.target'))} ${playerSelect(ed, `data-obj="${i}" data-of="target"`, o.target)}</label>
          <label class="ed-field">${esc(t('info.unit'))} <select data-obj="${i}" data-of="unit">${units}</select></label>`;
      } else if (PICKED_OBJECTIVES.includes(o.type)) {
        params = `<button data-cmd="pick" data-id="${i}">${esc(t(o.type === 'protectUnit' ? 'editor.pickUnitBtn' : 'editor.pickTilesBtn'))}</button>`;
      }
      return `<section class="ed-item" style="--army:${view.color(o.player)}"><b>${esc(t(`editor.objectiveTypes.${o.type}`))}</b>
        <p class="small">${esc(text)}</p>
        <div class="row"><label class="ed-field">${esc(t('editor.forPlayer'))} ${playerSelect(ed, `data-obj="${i}" data-of="player"`, o.player)}</label>${params}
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
      return `<section class="ed-item" style="--army:${view.color(e.player ?? 0)}"><b>${esc(t('editor.eventTitle', { day: e.day }))}</b>
        <div class="row"><label class="ed-field">${esc(t('editor.day'))} <input type="number" data-ev="${i}" data-ef="day" min="1" max="99" value="${e.day}"></label>
        <label class="ed-field">${esc(t('editor.turnOf'))} ${playerSelect(ed, `data-ev="${i}" data-ef="player"`, e.player ?? 0)}</label>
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
