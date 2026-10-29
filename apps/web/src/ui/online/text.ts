/** Texts of the online screens that other screens use too (a ranked game's result). */
import { OnlineError } from '@awm/online';
import { t } from '../../i18n/index.js';

/** Text for an online error (refusals name the check that failed). */
export function onlineErrorText(e: unknown): string {
  if (e instanceof OnlineError) {
    if (e.code === 'invalid' && e.reason) {
      const key = `online.reasons.${e.reason.replace(/\./g, '_')}`;
      const s = t(key);
      return s === key ? t('online.errors.invalid', { why: e.reason }) : s;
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
