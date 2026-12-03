/**
 * The editor's windows in the menus' console style: a nine-slice window over the board with
 * ◀ to close it, its title, the tabs of its short pages (`tabsHtml`: `data-cmd="tab"`), and
 * the page; the ☰ menu listing the panels and the file actions once; the second step of a
 * command that asks again before acting.
 */
import type { MapIssue } from '@awm/engine';
import type { Editor } from '../../editor/editor.js';
import { t } from '../../i18n/index.js';
import { esc } from '../dom.js';
import { tabsHtml } from '../widgets/parts.js';

/** A page tab of a panel. */
export interface PageTab {
  id: string;
  label: string;
}

/** What a panel shows: its page tabs (none for a one-page panel) and the open page. */
export interface PanelView {
  tabs?: PageTab[];
  /** The open page's id (one of `tabs`). */
  page?: string;
  body: string;
  /** A list rather than a form: a narrower window. */
  narrow?: boolean;
}

/** The open page: the one asked for when it is one of `tabs`, else the first. */
export function pickPage(tabs: readonly PageTab[], asked: string | undefined): string {
  return tabs.find((p) => p.id === asked)?.id ?? tabs[0]?.id ?? '';
}

/** The window around a panel. */
export function windowHtml(title: string, view: PanelView): string {
  const tabs = view.tabs?.length ? `<div class="ed-wintabs">${tabsHtml(view.tabs, view.page ?? '')}</div>` : '';
  return `<section class="ew-box ed-win${view.narrow ? ' narrow' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="ed-winhead"><button class="ed-btn ed-back" data-cmd="closeModal" aria-label="${esc(t('rules.close'))}" title="${esc(t('rules.close'))}"><i class="ew-arr l"></i></button>
    <h2 class="ed-wintitle">${esc(title)}</h2></div>${tabs}<div class="ed-winbody">${view.body}</div></section>`;
}

/** One line of the ☰ menu. */
function entry(cmd: string, label: string, attrs = '', mark = ''): string {
  return `<li><button class="ed-entry" data-cmd="${cmd}" ${attrs}><span class="ed-entryname">${esc(label)}</span>${mark}</button></li>`;
}

/** The ☰ menu (also the gamepad's Start): the panels, then the file actions. */
export function menuHtml(ed: Editor, issues: MapIssue[]): PanelView {
  const m = ed.map;
  const mark = (text: string, cls = '') => `<span class="ed-mark${cls ? ` ${cls}` : ''}">${esc(text)}</span>`;
  const panels = (['map', 'players', 'goals', 'talk', 'rules'] as const)
    .map((p) => entry('panel', t(`editor.panels.${p}`), `data-id="${p}"`, p === 'rules' && m.rules.custom ? mark(t('home.customBadge'), 'custom') : ''))
    .join('');
  const problems = entry('panel', t('editor.panels.issues'), 'data-id="issues"', issues.length ? mark(String(issues.length), issues.some((i) => i.blocking) ? 'warn' : '') : '');
  const file = [
    entry('save', t('editor.save')),
    entry('panel', t('editor.newMap'), 'data-id="file" data-page="new"'),
    entry('panel', t('editor.myMaps'), 'data-id="file" data-page="maps"'),
    entry('import', t('editor.import')),
    entry('export', t('editor.export')),
    entry('publish', t('editor.publish')),
    entry('quit', t('editor.quit')),
  ].join('');
  return {
    narrow: true,
    body: `<p class="ed-note">${esc(m.name || t('editor.untitled'))} · ${esc(t('home.size', { w: m.width, h: m.height }))}</p>
      <ul class="ed-menu">${panels}${problems}</ul><h3>${esc(t('editor.panels.file'))}</h3><ul class="ed-menu">${file}</ul>
      <p class="ed-note">${esc(t('editor.autosave'))}</p><p class="ed-note">${esc(t('editor.controlsHint'))}</p>`,
  };
}

/**
 * A command that asks again (remove an army, delete a map, drop the custom rules): its button,
 * or once pressed (`asking`) the question with "yes" (`<cmd>Yes`) and "no" in its place.
 */
export function askHtml(cmd: string, id: string, label: string, asking: boolean, question: string, yes: string): string {
  if (!asking) return `<button class="ed-chip" data-cmd="${cmd}" data-id="${esc(id)}">${esc(label)}</button>`;
  return `<div class="ed-ask" role="group"><span>${esc(question)}</span><button class="ed-chip danger" data-cmd="${cmd}Yes" data-id="${esc(id)}">${esc(yes)}</button>
    <button class="ed-chip" data-cmd="askNo">${esc(t('editor.ui.no'))}</button></div>`;
}
