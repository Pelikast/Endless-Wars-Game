/**
 * Reads a changelog file as data of unknown origin: the page asking for it runs older code than the
 * one that wrote it, so each field is checked and what is unknown is ignored.
 */

export interface Release {
  version: string;
  /** Year-month-day, or empty when the file's date cannot be read. */
  date: string;
  lines: string[];
}

const VERSION = /^\d+\.\d+\.\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Versions compared number by number (0.1.10 comes after 0.1.9): positive when `a` is the newer. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) {
    const diff = (x?.[i] ?? 0) - (y?.[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {});

function linesOf(notes: unknown): string[] {
  return Array.isArray(notes) ? notes.filter((l): l is string => typeof l === 'string' && l.trim() !== '') : [];
}

/** The releases of a file in `lang` (English where it lacks), newest first; damaged entries are left out. */
export function readReleases(data: unknown, lang: string): Release[] {
  const list = record(data).releases;
  if (!Array.isArray(list)) return [];
  const releases: Release[] = [];
  for (const entry of list) {
    const { version, date, notes } = record(entry);
    if (typeof version !== 'string' || !VERSION.test(version)) continue;
    const own = linesOf(record(notes)[lang]);
    const lines = own.length ? own : linesOf(record(notes).en);
    if (lines.length) releases.push({ version, date: typeof date === 'string' && DATE.test(date) ? date : '', lines });
  }
  return releases.sort((a, b) => compareVersions(b.version, a.version));
}

/** The releases after `running`; none when the running version is unknown (the development server). */
export function newerThan(releases: Release[], running: string): Release[] {
  return VERSION.test(running) ? releases.filter((r) => compareVersions(r.version, running) > 0) : [];
}
