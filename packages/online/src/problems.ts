import { isObject, type Checked } from './validate.js';

/**
 * Problem reports a player sends on request ("Report a problem", then "Send"): their short text and
 * the document the game made (app version, device, settings, errors, the game's setup and action
 * log; never ROM data). The `report-problem` edge function and the client check them the same way;
 * what the document holds is the client's business, this only bounds it.
 */

/** Longest document sent, in characters of JSON: room for a long game's action log. */
export const MAX_PROBLEM_CHARS = 256 * 1024;
/** Longest text from the player (the `problem_reports` table checks the same). */
export const MAX_PROBLEM_TEXT = 1000;
/** Longest app version kept (the table checks the same). */
const MAX_APP_VERSION = 40;

/** A problem report as checked, ready to store. */
export interface ProblemSubmission {
  /** The player's own words, trimmed (may be empty). */
  message: string;
  document: Record<string, unknown>;
  /** The game's version, read from the document's `app` field; null when it has none that fits. */
  appVersion: string | null;
}


/** A report as sent: a bounded text and a bounded JSON object. */
export function checkProblemReport(raw: unknown): Checked<ProblemSubmission> {
  if (!isObject(raw)) return { ok: false, reason: 'problemDocument' };
  const { message, document } = raw;
  if (typeof message !== 'string') return { ok: false, reason: 'problemText' };
  const text = message.trim();
  if (text.length > MAX_PROBLEM_TEXT) return { ok: false, reason: 'problemText' };
  if (!isObject(document)) return { ok: false, reason: 'problemDocument' };
  let chars: number;
  try {
    chars = JSON.stringify(document).length;
  } catch {
    // Not plain JSON (a cycle, a BigInt): nothing the game makes, nothing to send.
    return { ok: false, reason: 'problemDocument' };
  }
  if (chars > MAX_PROBLEM_CHARS) return { ok: false, reason: 'problemSize' };
  const app = document.app;
  const appVersion = typeof app === 'string' && app.length >= 1 && app.length <= MAX_APP_VERSION ? app : null;
  return { ok: true, value: { message: text, document, appVersion } };
}
