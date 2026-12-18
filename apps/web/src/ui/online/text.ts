/** Texts of the online screens that other screens use too (a ranked game's result). */
import { OnlineError } from '@awm/online';
import { BattleRefusal } from '../../game/device-map.js';
import { t } from '../../i18n/index.js';

/** Refusal codes of a battle's requests that a player cannot act on: told as one generic text. */
const TECHNICAL: ReadonlySet<string> = new Set(['request', 'op', 'match', 'seq', 'action', 'settings', 'map', 'base', 'seat', 'human', 'teams', 'own', 'out', 'forced', 'empty', 'order', 'size', 'log', 'incomplete', 'desync', 'illegal', 'setup', 'entry', 'ai', 'aiMismatch', 'noLimit', 'late', 'gap', 'unfinished', 'timeout']);

/** Text for an online error (refusals name the check that failed; a battle this device cannot play says why). */
export function onlineErrorText(e: unknown): string {
  if (e instanceof BattleRefusal) return t(e.key);
  if (e instanceof OnlineError) {
    if (e.code === 'invalid' && e.reason) {
      const key = `online.reasons.${e.reason.replace(/\./g, '_')}`;
      const s = t(key);
      if (s !== key) return s;
      // The checks of a battle between devices that only a modified or outdated app can fail.
      return TECHNICAL.has(e.reason) ? t('online.reasons.technical') : t('online.errors.invalid', { why: e.reason });
    }
    return t(`online.errors.${e.code}`);
  }
  return t('online.errors.server');
}

/** 754000 ms → "12:34". */
export function formatTime(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
