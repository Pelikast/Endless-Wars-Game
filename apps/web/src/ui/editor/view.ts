import type { Ruleset } from '@awm/engine';
import type { Editor } from '../../editor/editor.js';
import type { PaletteArt } from '../../render/palette-art.js';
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
  /** Pictures of the palettes drawn by the board's theme; without them (tests) the palettes show names. */
  readonly art?: PaletteArt;
  /** The command waiting for its second press (two-step confirmation, `confirmKey`), if any. */
  readonly asking?: string | null;
}

/** The key of a command that asks again before acting ("removePlayer:2"). */
export const confirmKey = (cmd: string, id: string): string => `${cmd}:${id}`;

/**
 * What a click handler did with a command: null when the command is not its own,
 * 'touch' when the interface must redraw (`Editor.touch`), 'done' when nothing more is needed.
 */
export type Handled = 'touch' | 'done' | null;


/** A width or a height typed before a button applies it: a new map's, the resized map's. */
export type SizeField = 'newW' | 'newH' | 'resW' | 'resH';

/**
 * The attribute a size field is found by when its button is pressed. Not a class: the field
 * already has its own, and the parser drops a second `class` attribute.
 */
export const sizeAttr = (field: SizeField): string => `data-size="${field}"`;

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

/**
 * Owner swatches (the map's armies in their colours, plus neutral when allowed): one tap picks
 * the owner of what is painted; the name is read out and shown as a tooltip.
 */
export function ownerSwatches(view: EditorView, cmd: string, current: number | null, neutral: boolean): string {
  const swatch = (id: string, on: boolean, colour: string, name: string) =>
    `<button class="ed-own${on ? ' on' : ''}" style="--army:${colour}" data-cmd="${cmd}" data-id="${id}" aria-pressed="${on}" aria-label="${esc(name)}" title="${esc(name)}"></button>`;
  const list = view.ed.map.players.map((p, i) => swatch(String(i), current === i, view.color(i), armyName(p.army)));
  if (neutral) list.unshift(swatch('', current === null, view.color(null), t('info.neutral')));
  return `<span class="ed-owners" role="group" aria-label="${esc(t('editor.army'))}">${list.join('')}</span>`;
}

/** A select of the map's armies; `attr` carries the data attributes of the field. */
export function playerSelect(ed: Editor, attr: string, current: number): string {
  return `<select class="ed-select" ${attr}>${ed.map.players
    .map((p, i) => `<option value="${i}" ${current === i ? 'selected' : ''}>${esc(armyName(p.army))}</option>`)
    .join('')}</select>`;
}
