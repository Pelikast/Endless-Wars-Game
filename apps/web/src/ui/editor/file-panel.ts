import type { Editor } from '../../editor/editor.js';
import { MAX_SIZE, MIN_SIZE } from '../../editor/doc.js';
import type { SavedMap } from '../../editor/store.js';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';
import { askHtml, pickPage, type PanelView } from './frame.js';
import { fieldHtml, numberInput } from './panels.js';
import { confirmKey, sizeAttr } from './view.js';

/**
 * File panel, in two pages: a new map of a chosen size, and the maps kept on this device
 * (open one, or delete it after a second press). The other file actions are in the ☰ menu.
 */
export function fileHtml(ed: Editor, saved: SavedMap[], status: string, asking: string | null | undefined, asked?: string): PanelView {
  const tabs = [
    { id: 'new', label: t('editor.newMap') },
    { id: 'maps', label: t('editor.myMaps') },
  ];
  const page = pickPage(tabs, asked);
  const head = status ? `<p class="ed-status" role="status">${esc(status)}</p>` : '';
  if (page === 'new') {
    const m = ed.map;
    return {
      tabs,
      page,
      body: `${head}<div class="ed-line">${fieldHtml(t('editor.width'), numberInput(sizeAttr('newW'), m.width, MIN_SIZE, MAX_SIZE))}
        ${fieldHtml(t('editor.height'), numberInput(sizeAttr('newH'), m.height, MIN_SIZE, MAX_SIZE))}</div>
        <button class="ed-chip primary" data-cmd="newMap">${esc(t('editor.create'))}</button><p class="ed-note">${esc(t('editor.autosave'))}</p>`,
    };
  }
  const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' });
  const list = saved.length
    ? `<ul class="ed-maps">${saved
        .map((s) => {
          const remove = askHtml('deleteMap', s.id, t('editor.delete'), asking === confirmKey('deleteMap', s.id), t('editor.confirmDelete'), t('editor.ui.yesDelete'));
          return `<li><button class="ed-entry" data-cmd="openMap" data-id="${esc(s.id)}"><span class="ed-entryname">${esc(s.map.name || t('editor.untitled'))}</span>
            <span class="ed-mark">${esc(t('home.size', { w: s.map.width, h: s.map.height }))} · ${esc(fmt.format(s.updated))}</span></button>${remove}</li>`;
        })
        .join('')}</ul>`
    : `<p class="ed-note">${esc(t('editor.noMaps'))}</p>`;
  return { tabs, page, body: head + list };
}
