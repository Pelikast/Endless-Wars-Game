/**
 * The palettes of the editor's bottom area as pictures: each terrain, building, unit and
 * structure drawn by the board's theme (`render/palette-art.ts`) in the chosen army's colour,
 * on buttons in one row that scrolls sideways. The strips are CSS variables of the area,
 * each button shows its cell of one.
 */
import { STRUCTURE_TYPES, type StructureType, type TerrainId, type UnitTypeId } from '@awm/engine';
import { BRUSH_TERRAINS, type Tool } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { terrainName, unitName } from '../../names.js';
import type { PictureStrip } from '../../render/palette-art.js';
import { esc } from '../dom.js';
import type { EditorView } from './view.js';

type Strips = { terrain: PictureStrip; unit: PictureStrip; structure: PictureStrip };

/** The three palettes' strips in the current owners' colours (none without pictures). */
function strips(view: EditorView): Strips | null {
  const { ed, art } = view;
  if (!art) return null;
  const ctx = { map: ed.map, rules: ed.rules() };
  try {
    return {
      terrain: art.terrains(BRUSH_TERRAINS, ed.owner, ctx),
      unit: art.units(ed.unitTypes(), ed.unitOwner, ctx),
      structure: art.structures(STRUCTURE_TYPES, ed.structureOwner, ctx),
    };
  } catch (e) {
    // A renderer that cannot read its pictures back: the palettes keep their names.
    console.error(e);
    return null;
  }
}

/** The CSS variables holding the strips, for the element around the palette and the tabs. */
export function stripStyle(view: EditorView): string {
  const s = strips(view);
  return s ? `--strip-terrain:url(${s.terrain.url});--strip-unit:url(${s.unit.url});--strip-structure:url(${s.structure.url})` : '';
}

/** One cell (or the `crop` of it, in pixels) of a strip, at one logical pixel per pixel. */
function cellHtml(kind: keyof Strips, strip: PictureStrip, count: number, i: number, crop = { x: 0, y: 0, w: strip.w, h: strip.h }): string {
  const vars = [`--img:var(--strip-${kind})`, `--x:${-(i * strip.w + crop.x)}`, `--y:${-crop.y}`, `--w:${crop.w}`, `--h:${crop.h}`, `--sw:${count * strip.w}`, `--sh:${strip.h}`];
  return `<i class="ed-cell" aria-hidden="true" style="${vars.join(';')}"></i>`;
}

interface Entry {
  id: string;
  name: string;
}

/** A row of picture buttons; the names alone without pictures. */
function rowHtml(view: EditorView, kind: keyof Strips, cmd: string, entries: Entry[], current: string): string {
  const s = strips(view)?.[kind];
  const buttons = entries
    .map((e, i) => {
      const on = e.id === current;
      const face = s ? cellHtml(kind, s, entries.length, i) : `<span>${esc(e.name)}</span>`;
      return `<button class="ed-pic${on ? ' on' : ''}${s ? '' : ' named'}" data-cmd="${cmd}" data-id="${esc(e.id)}" aria-pressed="${on}" aria-label="${esc(e.name)}" title="${esc(e.name)}">${face}</button>`;
    })
    .join('');
  return `<div class="ed-pics" role="group">${buttons}</div>`;
}

const terrainEntries = (): Entry[] => BRUSH_TERRAINS.map((id: TerrainId) => ({ id, name: terrainName(id) }));
const unitEntries = (list: UnitTypeId[]): Entry[] => list.map((id) => ({ id, name: unitName(id) }));
const structureEntries = (): Entry[] => STRUCTURE_TYPES.map((id: StructureType) => ({ id, name: t(`structures.${id}`) }));

/** The palette of the current tool (terrain, unit or structure); empty for the other tools. */
export function paletteHtml(view: EditorView): string {
  const ed = view.ed;
  if (ed.tool === 'terrain') return rowHtml(view, 'terrain', 'terrain', terrainEntries(), ed.terrain);
  if (ed.tool === 'unit') return rowHtml(view, 'unit', 'unitType', unitEntries(ed.unitTypes()), ed.unitType);
  if (ed.tool === 'structure') return rowHtml(view, 'structure', 'structure', structureEntries(), ed.structure);
  return '';
}

/**
 * The picture on a tool's tab: a wood for the terrains, an infantry for the units, a cannon for
 * the structures (16×16 pixels of their cells); null for the tools drawn as icons.
 */
export function toolPicture(view: EditorView, tool: Tool): string | null {
  const s = strips(view);
  if (!s) return null;
  if (tool === 'terrain') return cellHtml('terrain', s.terrain, BRUSH_TERRAINS.length, BRUSH_TERRAINS.indexOf('wood'), { x: 0, y: 8, w: 16, h: 16 });
  if (tool === 'unit') {
    const list = view.ed.unitTypes();
    return cellHtml('unit', s.unit, list.length, Math.max(0, list.indexOf('infantry')));
  }
  if (tool === 'structure') return cellHtml('structure', s.structure, STRUCTURE_TYPES.length, 0, { x: 4, y: 4, w: 16, h: 16 });
  return null;
}
