import { AI_ORDER_COUNT, aiOrderHasTarget, FACINGS, isProperty, STRUCTURE_TYPES, type MapIssue, type MapUnitPlacement } from '@awm/engine';
import { unitAt } from '../../editor/doc.js';
import { BRUSH_TERRAINS, TOOLS, type Editor } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { armyName, terrainName, unitName } from '../../names.js';
import { esc } from '../dom.js';
import { ownerChips, type EditorView } from './view.js';

/** Top bar: menu, map name and size, undo / redo, panels, problems, custom badge, Try. */
export function topBarHtml(ed: Editor, issues: MapIssue[]): string {
  const m = ed.map;
  const blocking = issues.filter((i) => i.blocking).length;
  const panels = (['map', 'players', 'goals', 'talk', 'rules'] as const)
    .map((p) => `<button data-cmd="panel" data-id="${p}">${esc(t(`editor.panels.${p}`))}</button>`)
    .join('');
  return `<button data-cmd="panel" data-id="menu" aria-label="${esc(t('hud.menu'))}">☰</button>
    <div class="who ed-name"><b>${esc(m.name || t('editor.untitled'))}</b><span>${esc(t('home.size', { w: m.width, h: m.height }))}${ed.dirty ? ' · •' : ''}</span></div>
    <button data-cmd="undo" ${ed.canUndo ? '' : 'disabled'} aria-label="${esc(t('editor.undo'))}" title="${esc(t('editor.undo'))}">↶</button>
    <button data-cmd="redo" ${ed.canRedo ? '' : 'disabled'} aria-label="${esc(t('editor.redo'))}" title="${esc(t('editor.redo'))}">↷</button>
    <div class="ed-panels">${panels}</div>
    <div class="grow"></div>
    ${issues.length ? `<button class="${blocking ? 'warn' : ''}" data-cmd="panel" data-id="issues">⚠ ${issues.length}</button>` : ''}
    ${m.rules.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : ''}
    <button class="primary" data-cmd="test">${esc(t('editor.test'))}</button>`;
}

/** Banner under the top bar while picking objective tiles or placing an event's units. */
export function bannerHtml(ed: Editor): string {
  if (ed.pick?.kind === 'aiTarget') return `<div><span>${esc(t('editor.pickAiTarget'))}</span><button class="primary" data-cmd="endPick">${esc(t('editor.done'))}</button></div>`;
  if (ed.pick) {
    const o = ed.map.objectives?.[ed.pick.index];
    const key = o?.type === 'protectUnit' ? 'editor.pickUnit' : o?.type === 'capture' ? 'editor.pickTiles' : 'editor.pickTile';
    return `<div><span>${esc(t(key))}</span><button class="primary" data-cmd="endPick">${esc(t('editor.done'))}</button></div>`;
  }
  if (ed.layer !== null) {
    const e = ed.map.events?.[ed.layer];
    return `<div><span>${esc(t('editor.layer', { day: e?.day ?? 0, army: armyName(ed.map.players[e?.player ?? 0]?.army ?? '') }))}</span><button class="primary" data-cmd="endLayer">${esc(t('editor.done'))}</button></div>`;
  }
  return '';
}

/**
 * The standing order of a placed unit (Dual Strike's AI orders 0-10, "auto":
 * drawn by the computer), and for orders 8-10 the button that picks its target.
 */
function orderField(u: MapUnitPlacement): string {
  const orders = [`<option value="" ${u.aiOrder === undefined ? 'selected' : ''}>${esc(t('editor.aiOrders.auto'))}</option>`]
    .concat(Array.from({ length: AI_ORDER_COUNT }, (_, i) => `<option value="${i}" ${u.aiOrder === i ? 'selected' : ''}>${esc(t(`editor.aiOrders.o${i}`))}</option>`))
    .join('');
  const target = aiOrderHasTarget(u.aiOrder)
    ? `<button class="chip" data-cmd="aiTarget">${esc(t('editor.aiTarget', { x: (u.aiTarget?.x ?? u.x) + 1, y: (u.aiTarget?.y ?? u.y) + 1 }))}</button>`
    : '';
  return `<label class="ed-field">${esc(t('editor.aiOrder'))} <select data-set="unitOrder">${orders}</select></label>${target}`;
}

/** Tools and the brush of the current tool (bottom bar, also in the gamepad menu). */
export function toolsHtml(view: EditorView): string {
  const ed = view.ed;
  const tools = TOOLS.map(
    (tool) => `<button class="chip${ed.tool === tool ? ' on' : ''}" data-cmd="tool" data-id="${tool}">${esc(t(`editor.tools.${tool}`))}</button>`,
  ).join('');
  let brush = '';
  let options = '';
  if (ed.tool === 'terrain') {
    brush = BRUSH_TERRAINS.map(
      (tr) => `<button class="chip${ed.terrain === tr ? ' on' : ''}" data-cmd="terrain" data-id="${tr}">${esc(terrainName(tr))}</button>`,
    ).join('');
    if (isProperty(ed.terrain)) options = ownerChips(view, 'owner', ed.owner, ed.terrain !== 'hq');
    options += `<button class="chip${ed.fill ? ' on' : ''}" data-cmd="fill">${esc(t('editor.fill'))}</button>`;
  } else if (ed.tool === 'unit') {
    brush = ed
      .unitTypes()
      .map((u) => `<button class="chip${ed.unitType === u ? ' on' : ''}" data-cmd="unitType" data-id="${u}">${esc(unitName(u))}</button>`)
      .join('');
    const hp = Array.from({ length: 10 }, (_, i) => 10 - i)
      .map((n) => `<option value="${n * 10}" ${ed.unitHp === n * 10 ? 'selected' : ''}>${n}</option>`)
      .join('');
    options = `${ownerChips(view, 'unitOwner', ed.unitOwner, false)}<label class="ed-field">${esc(t('info.hp'))} <select data-set="unitHp">${hp}</select></label>`;
    // The unit under the cursor: its standing order for the computer, and what is aboard a transport (tap to take it out).
    const tr = unitAt(ed.map, ed.cursor[0], ed.cursor[1], ed.layer);
    if (tr) options += orderField(tr);
    if (tr && ed.rules().units[tr.type]?.carries) {
      const aboard = (tr.cargo ?? []).map(
        (c, i) => `<button class="chip" data-cmd="unload" data-id="${i}" title="${esc(t('editor.unload'))}">${esc(unitName(c.type))} ${Math.ceil((c.hp ?? 100) / 10)} ×</button>`,
      );
      options += `<span class="ed-field">${esc(t('editor.aboard'))}</span>${aboard.join('') || `<span class="ed-field">${esc(t('editor.aboardHint'))}</span>`}`;
    }
  } else if (ed.tool === 'structure') {
    brush = STRUCTURE_TYPES.map(
      (s) => `<button class="chip${ed.structure === s ? ' on' : ''}" data-cmd="structure" data-id="${s}">${esc(t(`structures.${s}`))}</button>`,
    ).join('');
    options = ownerChips(view, 'structureOwner', ed.structureOwner, true);
    if (ed.structure === 'minicannon' || ed.structure === 'blackCannon') {
      options += FACINGS.map(
        (f) => `<button class="chip${ed.facing === f ? ' on' : ''}" data-cmd="facing" data-id="${f}">${esc(t(`editor.facings.${f}`))}</button>`,
      ).join('');
    }
  } else if (ed.tool === 'select') {
    const a = ed.area();
    const has = a ? '' : 'disabled';
    brush = `<button class="chip" data-cmd="copy" ${has}>${esc(t('editor.copy'))}</button><button class="chip" data-cmd="cut" ${has}>${esc(t('editor.cut'))}</button>
      <button class="chip${ed.pasting ? ' on' : ''}" data-cmd="paste" ${ed.clipboard ? '' : 'disabled'}>${esc(t('editor.paste'))}</button><button class="chip" data-cmd="clearArea" ${has}>${esc(t('editor.clearArea'))}</button>`;
    const hint = ed.pasting ? t('editor.pasteHint') : a ? t('editor.selected', { w: a.x1 - a.x0 + 1, h: a.y1 - a.y0 + 1 }) : t('editor.selectHint');
    options = `<span class="ed-field">${esc(hint)}</span>`;
  }
  const touch = `<button class="chip${ed.touchPaint ? ' on' : ''}" data-cmd="touchPaint" title="${esc(t('editor.touchPaintHint'))}">${esc(t('editor.touchPaint'))}</button>`;
  return `<div class="chips ed-tools">${tools}${touch}</div>${brush ? `<div class="chips ed-brush">${brush}</div>` : ''}${options ? `<div class="chips ed-brush">${options}</div>` : ''}`;
}
