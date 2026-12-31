/** A leaderboard's podium, and how the previews ask for what they show. */
import type { MissionLeaderboardEntry } from '@awm/online';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/i18n/index.js';
import { boardListHtml } from '../src/ui/board-list.js';
import { esc } from '../src/ui/dom.js';
import { challengePodium, missionPodium, podiumHtml } from '../src/ui/podium.js';
import { RestedAnswers } from '../src/ui/rested.js';

const entry = (position: number, over: Partial<MissionLeaderboardEntry> = {}): MissionLeaderboardEntry => ({
  position,
  player: { id: `p${position}`, name: `Player ${position}` },
  rank: 'S',
  score: 300 - position,
  days: 6 + position,
  unitsLost: 1,
  timeMs: 83_000,
  at: '',
  verified: true,
  ...over,
});

/** The visible pieces of the figures, in order (empty columns left out). */
const shown = (html: string) =>
  [...html.matchAll(/<span class="ew-f[a-z]+[^"]*" aria-hidden="true">(.*?)<\/span>/g)].map((m) => (m[1] ?? '').replace(/<[^>]*>/g, '')).filter(Boolean);

describe('a full leaderboard', () => {
  const board = (entries: MissionLeaderboardEntry[]) => boardListHtml(entries, { id: 'p2', name: 'Player 2' });

  it('has one line per entry, the own one highlighted, a gap before a lower place', () => {
    const html = board([entry(1, { player: { id: 'a', name: '<b>x' } }), entry(2), entry(7)]);
    expect(html).toContain('<b>1. &#60;b&#62;x</b>');
    expect(html).toContain('class="ew-me"><b>2. Player 2</b>');
    expect(html.indexOf('…')).toBeLessThan(html.indexOf('7. Player 7'));
    expect(shown(html).slice(0, 5)).toEqual(['S', '299', '7d', '1', '1:23']);
    expect(html).not.toContain('?');
    expect(html).not.toContain(esc(t('online.unverifiedLegend')));
  });

  it('marks an unverified result with "?" and explains it under the list', () => {
    const html = board([entry(1, { verified: false }), entry(2)]);
    expect(shown(html).filter((x) => x === '?')).toHaveLength(1);
    expect(html).toContain(` · ${esc(t('online.notVerified'))}" title=`);
    expect(html).toContain(esc(t('online.unverifiedLegend')));
  });

  it('takes a map’s board, without a score, and says when it is empty', () => {
    expect(shown(boardListHtml([{ rank: 1, player: { id: 'a', name: 'A' }, days: 7, unitsLost: 0, timeMs: 83_000, at: '', verified: true }], null))).toEqual(['7d', '0', '1:23']);
    expect(boardListHtml([], null)).toContain(esc(t('online.noScores')));
  });
});

describe('the podium', () => {
  it('keeps the first three places in order, not the player’s own lower line', () => {
    const html = podiumHtml(missionPodium([entry(1), entry(2), entry(3), entry(9)], { id: 'p9', name: 'Player 9' }));
    expect(html.match(/<li/g)).toHaveLength(3);
    expect(html.indexOf('Player 1')).toBeLessThan(html.indexOf('Player 2'));
    expect(html).not.toContain('Player 9');
    expect(html).toContain('r-S');
  });

  it('marks the player’s row and an unverified one, and escapes names', () => {
    const rows = missionPodium([entry(1, { player: { id: 'me', name: '<b>x' } }), entry(2, { verified: false })], { id: 'me', name: '<b>x' });
    const html = podiumHtml(rows);
    expect(html).toContain('class="ew-me"');
    expect(html).toContain('class="unverified" title="not verified"');
    expect(html).toContain('&#60;b&#62;x');
  });

  it('puts rank, score, days, units lost and time on one line, the whole sentence as its label', () => {
    const html = podiumHtml(missionPodium([entry(1, { days: 12, unitsLost: 3, timeMs: 754_000 })], null));
    expect(shown(html)).toEqual(['S', '299', '12d', '3', '12:34']);
    expect(html).toContain(`aria-label="${esc(`${t('score.rankOf', { rank: 'S' })} · 299 · ${t('online.score', { days: 12, lost: 3, time: '12:34' })}`)}"`);
    expect(html).toContain('<svg class="ew-skull"');
    expect(html).not.toContain('☠');
  });

  it('shows days, units lost and time alone where there is no score', () => {
    const board = challengePodium([{ rank: 1, player: { id: 'a', name: 'A' }, days: 7, unitsLost: 0, timeMs: 83_000, at: '', verified: true }], null);
    expect(shown(podiumHtml(board))).toEqual(['7d', '0', '1:23']);
    expect(shown(podiumHtml(missionPodium([entry(1, { score: null, rank: null })], null)))).toEqual(['7d', '1', '1:23']);
  });

  it('marks no unverified result with a "?": the dimmed row says it', () => {
    expect(shown(podiumHtml(missionPodium([entry(1, { verified: false })], null)))).not.toContain('?');
  });

  it('keeps a message in its place while loading, empty or failed', () => {
    expect(podiumHtml(null)).toContain('Loading…');
    expect(podiumHtml([])).toContain('No win yet at this level.');
    expect(podiumHtml('<down>')).toContain('&#60;down&#62;');
  });
});

describe('what a preview reads once the cursor rested', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup() {
    const asked: string[] = [];
    const replies: { ok(e: string[]): void; fail(): void }[] = [];
    const arrived = vi.fn();
    const answers = new RestedAnswers<string[]>(arrived);
    const show = (key: string) =>
      answers.show(key, () => {
        asked.push(key);
        return new Promise((ok, reject) => replies.push({ ok, fail: () => reject(new Error('down')) }));
      });
    return { asked, replies, arrived, answers, show };
  }

  it('asks only for the row the cursor rests on, once, and keeps the answer', async () => {
    const { asked, replies, arrived, show } = setup();
    expect(show('a')).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    show('b');
    show('b');
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['b']);
    show('a');
    show('b');
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['b']);
    replies[0]?.ok(['x']);
    await vi.advanceTimersByTimeAsync(0);
    expect(arrived).toHaveBeenCalledTimes(1);
    expect(show('b')).toEqual(['x']);
  });

  it('takes a newer answer read elsewhere, and asks again for an outdated one', async () => {
    const { asked, answers, show } = setup();
    answers.keep('a', ['new']);
    expect(show('a')).toEqual(['new']);
    answers.keep('a', null);
    answers.leave();
    expect(show('a')).toBeNull();
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['a']);
  });

  it('draws nothing for an answer the cursor has left, or after the screen is gone', async () => {
    const { replies, arrived, answers, show } = setup();
    show('a');
    await vi.advanceTimersByTimeAsync(300);
    answers.leave();
    replies[0]?.ok([]);
    await vi.advanceTimersByTimeAsync(0);
    show('b');
    await vi.advanceTimersByTimeAsync(300);
    answers.destroy();
    replies[1]?.ok([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(arrived).not.toHaveBeenCalled();
  });

  it('shows an error without asking again on the spot, and asks again on coming back', async () => {
    const { asked, replies, show } = setup();
    show('a');
    await vi.advanceTimersByTimeAsync(300);
    replies[0]?.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(typeof show('a')).toBe('string');
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['a']);
    show('b');
    expect(show('a')).toBeNull();
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['a', 'a']);
  });
});
