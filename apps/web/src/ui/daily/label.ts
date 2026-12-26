/** A challenge's name, its date: never stored as text, written when shown, in the language of the moment. */
import { language, t } from '../../i18n/index.js';
import { formatDay } from './date.js';

export const challengeDate = (day: string): string => formatDay(day, language(), typeof navigator === 'undefined' ? [] : navigator.languages);

export const challengeName = (day: string): string => t('daily.name', { date: challengeDate(day) });
