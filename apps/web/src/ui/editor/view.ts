import type { Ruleset } from '@awm/engine';
import type { Editor } from '../../editor/editor.js';
import { armyName } from '../../names.js';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';

/** What the editor's HTML is drawn from: the editor state, plus what the interface derives from the theme and rules. */
export interface EditorView {
  readonly ed: Editor;
  /** CSS colour of a player's army (grey for neutral). */
  color(player: number | null): string;
  /** The exact rules (no custom changes) of the map's base and unit choices: the "original value" column. */
  exact(): Ruleset;
}

/**
 * What a click handler did with a command: null when the command is not its own,
 * 'touch' when the interface must redraw (`Editor.touch`), 'done' when nothing more is needed.
 */
export type Handled = 'touch' | 'done' | null;

/** A number field's value: null when empty, NaN when not a number. */
export const intOrNull = (v: string): number | null => (v.trim() === '' ? null : Math.round(Number(v)));

/**
 * A selector that finds the same control after its panel is redrawn: its data attributes
 * (all of them, or only `keys`). Null when it has none of them.
 */
export function controlSelector(el: { dataset: DOMStringMap }, keys?: readonly string[]): string | null {
  const attrs = Object.entries(el.dataset)
    .filter(([k, v]) => v !== undefined && (!keys || keys.includes(k)))
    .map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${(v ?? '').replace(/["\\]/g, '\\$&')}"]`);
  return attrs.length ? attrs.join('') : null;
}

/** Owner chips: the map's armies, plus neutral when allowed. */
export function ownerChips(view: EditorView, cmd: string, current: number | null, neutral: boolean): string {
  const chips = view.ed.map.players.map(
    (p, i) =>
      `<button class="chip army${current === i ? ' on' : ''}" style="--army:${view.color(i)}" data-cmd="${cmd}" data-id="${i}">${esc(armyName(p.army))}</button>`,
  );
  if (neutral) chips.unshift(`<button class="chip${current === null ? ' on' : ''}" data-cmd="${cmd}" data-id="">${esc(t('info.neutral'))}</button>`);
  return chips.join('');
}

/** A select of the map's armies; `attr` carries the data attributes of the field. */
export function playerSelect(ed: Editor, attr: string, current: number): string {
  return `<select ${attr}>${ed.map.players
    .map((p, i) => `<option value="${i}" ${current === i ? 'selected' : ''}>${esc(armyName(p.army))}</option>`)
    .join('')}</select>`;
}
