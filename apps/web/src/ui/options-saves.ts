import { t } from '../i18n/index.js';
import type { CloudStatus } from '../saves/sync.js';
import { esc } from './dom.js';
import type { ListRow } from './widgets/list.js';

/** The Save tab of Options: the cloud save's status, export and import of a save file, then Report a problem (also in a game's options sheet). */

/** What the player reads once a save file or a problem report left, or did not; null: nothing to say. */
export type ReportNews = { text: string; error: boolean } | null;

/** What the tab shows: the cloud's status and the last export, import or report's message. */
export interface SavesView {
  status: CloudStatus;
  message: ReportNews;
}

/** The tab's rows, in order: A on the status tries the cloud again (signed out, it opens the Account tab), the next two write or pick a save file, the last makes a problem report. */
export const SAVE_ROWS = ['saveSync', 'saveExport', 'saveImport', 'saveReport'] as const;
export type SaveRow = (typeof SAVE_ROWS)[number];
/** What the app serves itself (Import opens the screen's file picker): `saveReport` writes the report's file, `saveReportSend` sends it. */
export type SaveCommand = Exclude<SaveRow, 'saveImport'> | 'saveReportSend';

export function saveRows(v: SavesView): ListRow[] {
  return [
    { html: `<span class="ew-name">${esc(t('saves.cloud'))}</span><span class="ew-mark">${esc(t(`saves.status.${v.status}`))}</span>`, cmd: 'saveSync' },
    { html: `<span class="ew-name ew-action">${esc(t('saves.export'))}</span>`, cmd: 'saveExport' },
    { html: `<span class="ew-name ew-action">${esc(t('saves.import'))}</span>`, cmd: 'saveImport' },
    { html: `<span class="ew-name ew-action">${esc(t('report.entry'))}</span>`, cmd: 'saveReport' },
  ];
}

/** Each row's title and text in the preview (text keys). */
const PREVIEW: Record<SaveRow, { name: string; about: string }> = {
  saveSync: { name: 'saves.line', about: 'saves.hint' },
  saveExport: { name: 'saves.export', about: 'saves.exportHint' },
  saveImport: { name: 'saves.import', about: 'saves.importHint' },
  saveReport: { name: 'report.entry', about: 'report.hint' },
};

const statusHtml = (news: ReportNews) => (news ? `<p class="ew-ptext ew-status${news.error ? ' error' : ''}" role="status">${esc(news.text)}</p>` : '');

/** The preview of row `i`: the last message first (a phone's preview shows a few lines), then what the row does and what the status means now. */
export function savePreview(i: number, v: SavesView): string {
  const row = SAVE_ROWS[i];
  if (!row) return '';
  const status = t(`saves.status.${v.status}`);
  const lines = [t(PREVIEW[row].about)];
  // Signed out, A leads to the sign-in instead of trying again: said first, a phone shows a few lines.
  if (row === 'saveSync' && v.status === 'signedOut') lines.unshift(t('saves.signInHint'));
  else if (row === 'saveSync') lines.push(t('saves.retryHint'));
  if (row === 'saveSync' && v.status === 'unavailable') lines.push(t('saves.unavailableHint'));
  const texts = lines.map((l) => `<p class="ew-ptext">${esc(l)}</p>`).join('');
  return `<p class="ew-pname">${esc(t(PREVIEW[row].name, { status }))}</p>${statusHtml(v.message)}${texts}`;
}

/**
 * Report a problem in a game's options sheet: what the report holds, the last one's news, then
 * Send (where there is a server) and Save a file (`reportSend`, `reportFile`).
 */
export function reportSheetHtml(canSend: boolean, news: ReportNews): string {
  const button = (cmd: string, key: string) => `<button data-cmd="${cmd}">${esc(t(key))}</button>`;
  return `<h2>${esc(t('report.heading'))}</h2><p class="ew-ptext">${esc(t('report.hint'))}</p>${statusHtml(news)}
    <div class="ew-reportbar">${canSend ? button('reportSend', 'report.send') : ''}${button('reportFile', 'report.file')}</div>`;
}
