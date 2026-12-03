/**
 * The unexpected errors of this visit, kept in memory for "Report a problem"
 * (`problem-report.ts`): uncaught errors and rejections, the failures the
 * guards already log with `console.error`, and the actions the engine refused.
 * Nothing is sent anywhere: the player chooses to send the report.
 */

export type ErrorKind = 'error' | 'rejection' | 'caught' | 'refused';

export interface ErrorRecord {
  /** When (ISO 8601). */
  at: string;
  /** The screen open then (`OpenScreens` key, `''` before the first one). */
  screen: string;
  kind: ErrorKind;
  message: string;
  stack?: string;
}

/** Errors kept: the oldest go first, so an error repeated every frame fills neither the memory nor the report. */
export const MAX_ERRORS = 50;
/** Longest message or stack kept, in characters. */
const MAX_TEXT = 2000;

const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s);

/** Readable text of anything thrown or logged (an object as JSON when it can be). */
function describe(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    // A cyclic object: its type is all there is to say.
    return String(v);
  }
}

export class ErrorLog {
  private entries: ErrorRecord[] = [];
  /** The screen open now (set by `watchErrors`). */
  where: () => string = () => '';

  constructor(
    private clock: () => number = Date.now,
    private limit = MAX_ERRORS,
  ) {}

  /** Keeps one error; `parts` are what was thrown or logged (several for a `console.error` line). */
  record(kind: ErrorKind, ...parts: unknown[]): void {
    const error = parts.find((p): p is Error => p instanceof Error);
    const entry: ErrorRecord = { at: new Date(this.clock()).toISOString(), screen: this.where(), kind, message: clip(parts.map(describe).join(' ')) };
    if (error?.stack) entry.stack = clip(error.stack);
    this.entries.push(entry);
    if (this.entries.length > this.limit) this.entries.splice(0, this.entries.length - this.limit);
  }

  /** The errors kept, oldest first. */
  list(): ErrorRecord[] {
    return this.entries.map((e) => ({ ...e }));
  }
}

/** The app's error log (one per page). */
export const errorLog = new ErrorLog();

/** The `error` and `unhandledrejection` events' fields read here (an `ErrorEvent`, a `PromiseRejectionEvent`). */
type ErrorFields = Event & { error?: unknown; message?: string; filename?: string; lineno?: number; reason?: unknown };

/**
 * Starts keeping the page's errors in `log`: uncaught errors and rejections of `target` (the
 * window), and every `console.error` line of `out` (the guards that catch a failure log it there).
 */
export function watchErrors(target: Pick<EventTarget, 'addEventListener'>, log: ErrorLog, where: () => string, out: Pick<Console, 'error'> = console): void {
  log.where = where;
  target.addEventListener('error', (e: Event) => {
    const f = e as ErrorFields;
    // A resource that failed to load (an image) has no error and no message: not a script error.
    if (f.error !== undefined) log.record('error', f.error);
    else if (f.message) log.record('error', `${f.message} (${f.filename ?? ''}:${f.lineno ?? 0})`);
  });
  target.addEventListener('unhandledrejection', (e: Event) => log.record('rejection', (e as ErrorFields).reason));
  const original = out.error.bind(out);
  out.error = (...args: unknown[]) => {
    log.record('caught', ...args);
    original(...args);
  };
}
