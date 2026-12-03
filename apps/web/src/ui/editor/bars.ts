import { AI_ORDER_COUNT, aiOrderHasTarget, FACINGS, isProperty, type MapIssue, type MapUnitPlacement } from '@awm/engine';
import { unitAt } from '../../editor/doc.js';
import { TOOLS, type Editor, type Tool } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { armyName, terrainName, unitName } from '../../names.js';
import { esc } from '../dom.js';
import { iconHtml, type IconName } from './icons.js';
import { paletteHtml, stripStyle, toolPicture } from './palette.js';
import { ownerSwatches, type EditorView } from './view.js';

/** A plate button of the bars: an icon (or text), its name read out and shown as a tooltip. */
function plate(cmd: string, label: string, face: string, attrs = '', cls = ''): string {
  return `<button class="ed-btn${cls ? ` ${cls}` : ''}" data-cmd="${cmd}" ${attrs} aria-label="${esc(label)}" title="${esc(label)}">${face}</button>`;
}

/** Top bar: back to the menu, the map's name (opens the ☰ menu), undo / redo, problems, Try. */
export function topBarHtml(ed: Editor, issues: MapIssue[]): string {
  const m = ed.map;
  const blocking = issues.some((i) => i.blocking);
  const name = m.name || t('editor.untitled');
  const problems = issues.length
    ? plate('panel', t('editor.panels.issues'), `${iconHtml('issues')}<span>${issues.length}</span>`, 'data-id="issues"', `ed-issues${blocking ? ' warn' : ''}`)
    : '';
  return `${plate('quit', t('editor.quit'), '<i class="ew-arr l"></i>', '', 'ed-back')}
    ${plate('panel', `${t('hud.menu')} · ${name}`, `${iconHtml('menu')}<span class="ed-name">${esc(name)}</span>${ed.dirty ? '<span class="ed-dirty">•</span>' : ''}`, 'data-id="menu"', 'ed-title')}
    ${plate('undo', t('editor.undo'), iconHtml('undo'), ed.canUndo ? '' : 'disabled')}
    ${plate('redo', t('editor.redo'), iconHtml('redo'), ed.canRedo ? '' : 'disabled')}
    ${problems}
    <button class="ed-btn primary ed-test" data-cmd="test">${esc(t('editor.test'))}</button>`;
}

/** Banner under the top bar while picking objective tiles or placing an event's units. */
export function bannerHtml(ed: Editor): string {
  let text: string | null = null;
  let cmd = 'endPick';
  if (ed.pick?.kind === 'aiTarget') text = t('editor.pickAiTarget');
  else if (ed.pick) {
    const o = ed.map.objectives?.[ed.pick.index];
    text = t(o?.type === 'protectUnit' ? 'editor.pickUnit' : o?.type === 'capture' ? 'editor.pickTiles' : 'editor.pickTile');
  } else if (ed.layer !== null) {
    const e = ed.map.events?.[ed.layer];
    text = t('editor.layer', { day: e?.day ?? 0, army: armyName(ed.map.players[e?.player ?? 0]?.army ?? '') });
    cmd = 'endLayer';
  }
  return text === null ? '' : `<div class="ew-box ed-bannerbox"><span>${esc(text)}</span><button class="ed-btn primary" data-cmd="${cmd}">${esc(t('editor.done'))}</button></div>`;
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
    ? `<button class="ed-chip" data-cmd="aiTarget">${esc(t('editor.aiTarget', { x: (u.aiTarget?.x ?? u.x) + 1, y: (u.aiTarget?.y ?? u.y) + 1 }))}</button>`
    : '';
  return `<label class="ed-opt">${esc(t('editor.aiOrder'))} <select class="ed-select" data-set="unitOrder">${orders}</select></label>${target}`;
}

/** The unit brush's options: owner, health, and for the unit under the cursor its order and cargo (tap one to take it out). */
function unitOptions(view: EditorView): string {
  const ed = view.ed;
  const hp = Array.from({ length: 10 }, (_, i) => 10 - i)
    .map((n) => `<option value="${n * 10}" ${ed.unitHp === n * 10 ? 'selected' : ''}>${n}</option>`)
    .join('');
  let html = `${ownerSwatches(view, 'unitOwner', ed.unitOwner, false)}<label class="ed-opt">${esc(t('info.hp'))} <select class="ed-select" data-set="unitHp">${hp}</select></label>`;
  const tr = unitAt(ed.map, ed.cursor[0], ed.cursor[1], ed.layer);
  if (tr) html += orderField(tr);
  if (tr && ed.rules().units[tr.type]?.carries) {
    const aboard = (tr.cargo ?? []).map(
      (c, i) => `<button class="ed-chip" data-cmd="unload" data-id="${i}" title="${esc(t('editor.unload'))}">${esc(unitName(c.type))} ${Math.ceil((c.hp ?? 100) / 10)} ×</button>`,
    );
    html += `<span class="ed-opt">${esc(t('editor.aboard'))}</span>${aboard.join('') || `<span class="ed-opt">${esc(t('editor.aboardHint'))}</span>`}`;
  }
  return html;
}

const FACING_ARROW = { down: 'd', up: 'u', left: 'l', right: '' } as const;

/** What the current tool paints (its name, shown once) and its options (owner, health, facing...). */
function brushInfo(view: EditorView): { name: string; options: string } {
  const ed = view.ed;
  switch (ed.tool) {
    case 'terrain':
      return { name: terrainName(ed.terrain), options: isProperty(ed.terrain) ? ownerSwatches(view, 'owner', ed.owner, ed.terrain !== 'hq') : '' };
    case 'unit':
      return { name: unitName(ed.unitType), options: unitOptions(view) };
    case 'structure': {
      let options = ownerSwatches(view, 'structureOwner', ed.structureOwner, true);
      if (ed.structure === 'minicannon' || ed.structure === 'blackCannon') {
        options += `<span class="ed-facings" role="group">${FACINGS.map((f) => {
          const label = t(`editor.facings.${f}`);
          return `<button class="ed-btn ed-facing${ed.facing === f ? ' on' : ''}" data-cmd="facing" data-id="${f}" aria-pressed="${ed.facing === f}" aria-label="${esc(label)}" title="${esc(label)}"><i class="ew-arr ${FACING_ARROW[f]}"></i></button>`;
        }).join('')}</span>`;
      }
      return { name: t(`structures.${ed.structure}`), options };
    }
    case 'erase':
      return { name: t('editor.tools.erase'), options: '' };
    case 'select': {
      const a = ed.area();
      const hint = ed.pasting ? t('editor.pasteHint') : a ? t('editor.selected', { w: a.x1 - a.x0 + 1, h: a.y1 - a.y0 + 1 }) : t('editor.selectHint');
      return { name: t('editor.tools.select'), options: `<span class="ed-opt ed-hint">${esc(hint)}</span>` };
    }
  }
}

/** The selection's commands, in the palette's place. */
function selectionHtml(ed: Editor): string {
  const has = ed.area() ? '' : 'disabled';
  return `<div class="ed-pics ed-cmds"><button class="ed-chip" data-cmd="copy" ${has}>${esc(t('editor.copy'))}</button><button class="ed-chip" data-cmd="cut" ${has}>${esc(t('editor.cut'))}</button>
    <button class="ed-chip${ed.pasting ? ' on' : ''}" data-cmd="paste" ${ed.clipboard ? '' : 'disabled'}>${esc(t('editor.paste'))}</button><button class="ed-chip" data-cmd="clearArea" ${has}>${esc(t('editor.clearArea'))}</button></div>`;
}

const TOOL_ICON: Partial<Record<Tool, IconName>> = { erase: 'erase', select: 'select' };

/** The tool tabs: each tool as a picture, its name read out and shown as a tooltip (the brush's name is shown beside). */
function toolTabs(view: EditorView): string {
  return TOOLS.map((tool) => {
    const on = view.ed.tool === tool;
    const label = t(`editor.tools.${tool}`);
    const icon = TOOL_ICON[tool];
    const face = icon ? iconHtml(icon) : (toolPicture(view, tool) ?? '');
    return `<button class="ed-tool${on ? ' on' : ''}" role="tab" aria-selected="${on}" data-cmd="tool" data-id="${tool}" aria-label="${esc(label)}" title="${esc(label)}">${face}</button>`;
  }).join('');
}

/** Bottom area: what the brush paints and its options, the palette in pictures, the tool tabs and the two painting switches. */
export function toolsHtml(view: EditorView): string {
  const ed = view.ed;
  const { name, options } = brushInfo(view);
  const palette = ed.tool === 'select' ? selectionHtml(ed) : ed.tool === 'erase' ? `<p class="ed-pics ed-hint">${esc(t('editor.ui.eraseHint'))}</p>` : paletteHtml(view);
  const toggle = (cmd: string, on: boolean, icon: IconName, label: string, hint = label) =>
    `<button class="ed-btn ed-toggle${on ? ' on' : ''}" data-cmd="${cmd}" aria-pressed="${on}" aria-label="${esc(label)}" title="${esc(hint)}">${iconHtml(icon)}</button>`;
  const fill = ed.tool === 'terrain' ? toggle('fill', ed.fill, 'fill', t('editor.fill')) : '';
  return `<div class="ed-barin" style="${stripStyle(view)}">
    <div class="ed-info"><b class="ed-brushname">${esc(name)}</b>${options ? `<span class="ed-opts">${options}</span>` : ''}</div>
    ${palette}
    <div class="ed-toolrow"><div class="ed-tooltabs" role="tablist">${toolTabs(view)}</div>
    <div class="ed-toggles">${fill}${toggle('touchPaint', ed.touchPaint, 'drag', t('editor.touchPaint'), t('editor.touchPaintHint'))}</div></div></div>`;
}
