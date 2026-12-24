/** Texts of the online screens that other screens use too (a ranked game's result). */
import { OnlineError } from '@awm/online';
import { BattleRefusal } from '../../game/device-map.js';
import { t } from '../../i18n/index.js';

/** Refusal codes of a battle's requests that a player cannot act on: told as one generic text. */
const TECHNICAL: ReadonlySet<string> = new Set(['request', 'op', 'match', 'seq', 'action', 'settings', 'map', 'base', 'seat', 'human', 'teams', 'own', 'out', 'forced', 'empty', 'order', 'size', 'log', 'incomplete', 'desync', 'illegal', 'setup', 'entry', 'ai', 'aiMismatch', 'noLimit', 'late', 'gap', 'unfinished', 'timeout']);

/** The player's words for a refusal code, when there are some. */
function knownReason(reason: string): string | null {
  const key = `online.reasons.${reason.replace(/\./g, '_')}`;
  const s = t(key);
  return s === key ? null : s;
}

/**
 * What a player is told of anything else: never the code, nor the server's or an exception's own
 * words, which `console.error` keeps for a problem report (`app/error-log.ts` reads it).
 */
function untold(raw: unknown, key: string): string {
  console.error('Online refusal told in general words:', raw);
  return t(key);
}

/** Text for an online error (refusals name the check that failed; a battle this device cannot play says why). */
export function onlineErrorText(e: unknown): string {
  if (e instanceof BattleRefusal) return t(e.key);
  if (!(e instanceof OnlineError)) return untold(e, 'online.errors.server');
  if (e.code !== 'invalid' || !e.reason) return t(`online.errors.${e.code}`);
  // The checks of a battle between devices that only a modified or outdated app can fail.
  return knownReason(e.reason) ?? (TECHNICAL.has(e.reason) ? t('online.reasons.technical') : untold(e.reason, 'online.errors.invalid'));
}

/** Text for a ranked game the server's replay did not accept. */
export function rejectedText(reason: string): string {
  return t('online.rejected', { why: knownReason(reason) ?? untold(reason, 'online.errors.invalid') });
}

/** A leaderboard line's figures, saying when the server never checked them. */
export const withVerification = (figures: string, verified: boolean): string => (verified ? figures : `${figures} · ${t('online.notVerified')}`);

/** 754000 ms → "12:34". */
export function formatTime(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
