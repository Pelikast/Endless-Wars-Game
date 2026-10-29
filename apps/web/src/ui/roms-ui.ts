import { GAMES, type GameId } from '@awm/engine';
import { t } from '../i18n/index.js';
import type { RomRecord } from '../rom/files.js';

/** What the ROMs tab of the options shows. */
export interface RomsView {
  records: RomRecord[];
  /** Games with kits from an older version but no ROM file. */
  legacy: GameId[];
  /** Kept ROMs whose file could not be read any more. */
  missing: GameId[];
  main: GameId | null;
  status: string;
}

/** One game of Options > ROMs. */
export interface RomEntry {
  game: GameId;
  /** File, size and date, or why there is no file to read. */
  note: string;
  main: boolean;
  /** The ROM's file is kept: it can be read again. */
  kept: boolean;
}

/** The games on this device, in the games' order: kept ROMs and kits left by an older version. */
export function romEntries(v: RomsView): RomEntry[] {
  const date = (ms: number) => new Date(ms).toLocaleDateString(document.documentElement.lang || undefined);
  return GAMES.flatMap((game) => {
    const rec = v.records.find((r) => r.game === game);
    if (!rec && !v.legacy.includes(game)) return [];
    const note = !rec
      ? t('roms.legacy')
      : v.missing.includes(game)
        ? t('roms.missing')
        : `${rec.name} · ${t('roms.size', { mb: (rec.size / 1048576).toFixed(0) })} · ${t('roms.added', { date: date(rec.addedAt) })}`;
    return [{ game, note, main: v.main === game, kept: !!rec }];
  });
}
