/**
 * What the editor's fields change, found by their data attributes: the unit brush (`data-set`),
 * map fields (`data-map`), players (`data-player` / `data-pf`), objectives (`data-obj` /
 * `data-of`), events (`data-ev` / `data-ef`), then the dialogue and rules panels' own fields.
 */
import type { Editor } from '../../editor/editor.js';
import { setEventField, setObjectiveField } from './goals-panel.js';
import { setMapField, setPlayerField, type MapField } from './panels.js';
import type { RulesPanel } from './rules-panel.js';
import type { TalkPanel } from './talk-panel.js';

/** Applies a changed field; false when it is no field of the editor's. */
export function onFieldChange(ed: Editor, el: HTMLInputElement | HTMLSelectElement, talk: TalkPanel, rules: RulesPanel): boolean {
  const d = el.dataset;
  const value = el.value;
  if (d.set === 'unitHp') ed.unitHp = Number(value);
  else if (d.set === 'unitOrder') ed.setUnitOrder(value === '' ? null : Number(value));
  else if (d.map) {
    const field = d.map as MapField;
    ed.edit((m) => setMapField(m, field, value));
  } else if (d.player !== undefined && d.pf) {
    const i = Number(d.player);
    const field = d.pf;
    ed.edit((m) => setPlayerField(m, i, field, value));
  } else if (d.obj !== undefined && d.of) {
    const i = Number(d.obj);
    const field = d.of;
    ed.edit((m) => setObjectiveField(m, i, field, value));
  } else if (d.ev !== undefined && d.ef) {
    const i = Number(d.ev);
    const field = d.ef;
    ed.edit((m) => setEventField(m, i, field, value));
  } else return talk.change(d, value, el instanceof HTMLInputElement && el.checked) || rules.change(d, value);
  return true;
}
