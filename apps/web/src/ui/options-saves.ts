import { t } from '../i18n/index.js';
import type { CloudStatus } from '../saves/sync.js';
import { esc } from './dom.js';
import type { ListRow } from './widgets/list.js';

/** The Save tab of Options: the cloud save's status, export and import of a save file, then Report a problem. */

/** What the tab shows: the cloud's status and the last export or import's message. */
export interface SavesView {
  status: CloudStatus;
  message: { text: string; error: boolean } | null;
}

/** The tab's rows, in order: A on the status tries the cloud again, the next two write or pick a save file, the last makes a problem report. */
export const SAVE_ROWS = ['saveSync', 'saveExport', 'saveImport', 'saveReport'] as const;
export type SaveRow = (typeof SAVE_ROWS)[number];
/** The rows the app serves itself (Import opens the screen's file picker). */
export type SaveCommand = Exclude<SaveRow, 'saveImport'>;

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

/** The preview of row `i`: what it does, what the status means now, and the last message. */
export function savePreview(i: number, v: SavesView): string {
  const row = SAVE_ROWS[i];
  if (!row) return '';
  const status = t(`saves.status.${v.status}`);
  const lines = [t(PREVIEW[row].about)];
  if (row === 'saveSync' && v.status === 'signedOut') lines.push(t('saves.signInHint'));
  if (row === 'saveSync' && v.status === 'unavailable') lines.push(t('saves.unavailableHint'));
  const msg = v.message ? `<p class="ew-ptext ew-status${v.message.error ? ' error' : ''}" role="status">${esc(v.message.text)}</p>` : '';
  const texts = lines.map((l) => `<p class="ew-ptext">${esc(l)}</p>`).join('');
  return `<p class="ew-pname">${esc(t(PREVIEW[row].name, { status }))}</p>${texts}${msg}`;
}
