import { GAMES, type GameId } from '@awm/engine';
import { t } from '../i18n/index.js';
import type { RomRecord } from '../rom/files.js';
import { esc } from './dom.js';
import { isIos, isStandalone } from './import-screen.js';

/** What the ROMs section of the options shows. */
export interface RomsView {
  records: RomRecord[];
  /** Games with kits from an older version but no ROM file. */
  legacy: GameId[];
  /** Kept ROMs whose file could not be read any more. */
  missing: GameId[];
  main: GameId | null;
  status: string;
}

/** Options > ROMs: the ROMs on this device, the main one, add, read again, remove. */
export function romsHtml(v: RomsView): string {
  const date = (ms: number) => new Date(ms).toLocaleDateString(document.documentElement.lang || undefined);
  const rows = GAMES.flatMap((g) => {
    const rec = v.records.find((r) => r.game === g);
    if (!rec && !v.legacy.includes(g)) return [];
    const note = !rec ? t('roms.legacy') : v.missing.includes(g) ? t('roms.missing') : `${rec.name} · ${t('roms.size', { mb: (rec.size / 1048576).toFixed(0) })} · ${t('roms.added', { date: date(rec.addedAt) })}`;
    const main = v.main === g;
    return [
      `<div class="romrow"><div><b>${esc(t(`gamesShort.${g}`))}</b> <span class="hint">${esc(note)}</span></div><div class="chips">
        <button class="chip${main ? ' on' : ''}" data-cmd="romMain" data-id="${g}" aria-pressed="${main}">${esc(t('roms.main'))}</button>
        ${rec ? `<button class="chip" data-cmd="romRe" data-id="${g}">${esc(t('roms.reextract'))}</button>` : ''}
        <button class="chip" data-cmd="romRemove" data-id="${g}">${esc(t('roms.remove'))}</button></div></div>`,
    ];
  }).join('');
  const ios = isIos() && !isStandalone() ? `<p class="hint">${esc(t('import.ios'))}</p>` : '';
  return `<h3>${esc(t('roms.title'))}</h3><p class="hint">${esc(t('roms.hint'))} ${esc(t('roms.mainHint'))}</p>
    ${rows || `<p class="hint">${esc(t('roms.none'))}</p>`}
    <div class="chips"><button class="chip" data-cmd="romAdd">${esc(t('roms.add'))}</button></div>
    ${v.status ? `<p class="status" role="status">${esc(v.status)}</p>` : ''}${ios}`;
}
