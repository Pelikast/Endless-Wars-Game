/** The preview window of the pick screens (campaigns, editor maps): minimap, name, size, armies. */
import type { MapDef } from '@awm/engine';
import { t } from '../../i18n/index.js';
import { armyName } from '../../names.js';
import { minimapHtml } from '../../render/thumbnail.js';
import { esc, hex } from '../dom.js';
import { minimapTile } from './layout.js';

/** Room under the minimap for the name, the facts and the armies (two lines each at most). */
const TEXT_ROWS = 56;

export interface PreviewText {
  name: string;
  /** Line under the name (chapter, base game...). */
  sub?: string;
  /** Short marks after the facts (fog, custom rules, warnings), already translated. */
  marks?: string[];
  /** Lines under the armies, already translated. */
  lines?: string[];
}

/** Height of one line of `lines`. */
const LINE_ROWS = 10;

/** The line under a map's name: its chapter or base game, its size, its marks. */
export function factsHtml(map: Pick<MapDef, 'width' | 'height'>, { sub, marks = [] }: Pick<PreviewText, 'sub' | 'marks'>): string {
  const tail = marks.map((m) => `<span class="ew-mark">${esc(m)}</span>`).join('');
  return `<p class="ew-pfacts">${sub ? `<span>${esc(sub)}</span>` : ''}<span>${esc(t('home.size', { w: map.width, h: map.height }))}</span>${tail}</p>`;
}

/** The preview of a map sized for a window of `box` logical pixels (frame included). */
export function mapPreviewHtml(map: MapDef, text: PreviewText, box: { w: number; h: number }, armyColor: (army: string) => number): string {
  const lines = text.lines ?? [];
  const tile = minimapTile(map, { w: box.w - 16, h: box.h - 16 - TEXT_ROWS - LINE_ROWS * lines.length });
  const armies = map.players
    .map((p) => `<span class="ew-army" style="--army:${hex(armyColor(p.army))}">${esc(armyName(p.army))}</span>`)
    .join('');
  return `<div class="ew-mini">${minimapHtml(map, tile)}</div>
    <p class="ew-pname">${esc(text.name)}</p>
    ${factsHtml(map, text)}
    <p class="ew-armies">${armies}</p>${lines.map((l) => `<p class="ew-pline">${esc(l)}</p>`).join('')}`;
}
