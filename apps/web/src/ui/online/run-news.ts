/** The line the end window shows of a game on its way to a leaderboard. */
import { t } from '../../i18n/index.js';
import type { RunNews } from '../../online/run-sender.js';
import { onlineErrorText, rejectedText } from './text.js';

const KEPT = { signedOut: 'online.keptSignedOut', later: 'online.keptLater', pending: 'online.pending' } as const;

export function runNewsText(news: RunNews): string {
  switch (news.kind) {
    case 'sending':
      return t('online.submitting');
    case 'checking':
      return t('online.checking', { pct: Math.floor((100 * news.done) / news.total) });
    case 'verified':
      return news.place ? t('online.ranked_ok', { rank: news.place }) : t('online.checked');
    case 'refused':
      return news.reason === 'unverified' ? t('online.reasons.unverified') : rejectedText(news.reason);
    case 'failed':
      return onlineErrorText(news.error);
    case 'kept':
      return t(KEPT[news.why]);
  }
}
