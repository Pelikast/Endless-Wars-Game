import type { Checked } from '@awm/online';
import type { Records } from '../records.js';
import type { SavedGame } from '../settings.js';
import { outgoingGame, PROGRESS_FORMAT, readRecords, readSavedGame } from './progress.js';

/**
 * Save files: the player's progress (game in progress, mission records) in a
 * `.json` file to keep or carry to another device. Never any ROM data: the
 * game leaves without the dialogue read from the ROM, as in the cloud. A file
 * is read only when its kind, version, size and checksum hold and every field checks.
 */

/** What a save file says it is (its first field). */
export const SAVE_FILE_KIND = 'endless-wars-save';
/** Largest save file read (a game at the action limit, plus records, is well below). */
export const MAX_SAVE_FILE_BYTES = 4_000_000;

export interface Progress {
  game: SavedGame | null;
  records: Records;
}

/** FNV-1a (32 bits) of the text: catches a file damaged or edited by hand, not an attack (the fields are checked anyway). */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

/** The checked part of a file, always in this order. */
const body = (version: unknown, exportedAt: string, game: unknown, records: unknown) => JSON.stringify({ kind: SAVE_FILE_KIND, version, exportedAt, game, records });

/** The file's text: indented JSON with its checksum. */
export function saveFileText(p: Progress, now: Date): string {
  const exportedAt = now.toISOString();
  const game = outgoingGame(p.game);
  const checksum = fnv1a(body(PROGRESS_FORMAT, exportedAt, game, p.records));
  return JSON.stringify({ kind: SAVE_FILE_KIND, version: PROGRESS_FORMAT, exportedAt, game, records: p.records, checksum }, null, 2);
}

/** `endless-wars-save-2026-11-04.json`. */
export const saveFileName = (now: Date) => `${SAVE_FILE_KIND}-${now.toISOString().slice(0, 10)}.json`;

/** A save file read back; the reason says what does not hold (`saves.errors.<reason>` in the texts). */
export function readSaveFile(text: string): Checked<Progress> {
  if (text.length > MAX_SAVE_FILE_BYTES) return { ok: false, reason: 'size' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'json' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'kind' };
  const f = raw as Record<string, unknown>;
  if (f.kind !== SAVE_FILE_KIND) return { ok: false, reason: 'kind' };
  const { version } = f;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return { ok: false, reason: 'version' };
  if (version > PROGRESS_FORMAT) return { ok: false, reason: 'newer' };
  if (typeof f.exportedAt !== 'string' || f.exportedAt.length > 40) return { ok: false, reason: 'kind' };
  if (fnv1a(body(version, f.exportedAt, f.game, f.records)) !== f.checksum) return { ok: false, reason: 'checksum' };
  const records = readRecords(f.records);
  const game = f.game === null ? ({ ok: true, value: null } as const) : readSavedGame(f.game);
  if (!records.ok || !game.ok) return { ok: false, reason: 'content' };
  return { ok: true, value: { game: game.value, records: records.value } };
}
