/** A leaderboard's podium, and how the campaign screen asks for it. */
import type { MissionLeaderboardEntry } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { challengePodium, missionPodium, podiumHtml } from '../src/ui/podium.js';
import { MissionPodiums } from '../src/ui/setup/mission-podiums.js';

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

  it('shows days and time where there is no score', () => {
    const board = challengePodium([{ rank: 1, player: { id: 'a', name: 'A' }, days: 7, unitsLost: 0, timeMs: 83_000, at: '', verified: true }], null);
    expect(podiumHtml(board)).toContain('7 d · 1:23');
    expect(missionPodium([entry(1, { score: null, rank: null })], null)[0]?.value).toBe('7 d · 1:23');
  });

  it('keeps a message in its place while loading, empty or failed', () => {
    expect(podiumHtml(null)).toContain('Loading…');
    expect(podiumHtml([])).toContain('No win yet at this level.');
    expect(podiumHtml('<down>')).toContain('&#60;down&#62;');
  });
});

describe('the campaign’s podiums', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const a = { id: 'a' } as RomMission;
  const b = { id: 'b' } as RomMission;

  function setup() {
    const asked: string[] = [];
    const replies: { ok(e: MissionLeaderboardEntry[]): void; fail(): void }[] = [];
    const arrived = vi.fn();
    const podiums = new MissionPodiums(
      {
        leaderboard: (m) => {
          asked.push(m.id);
          return new Promise((ok, reject) => replies.push({ ok, fail: () => reject(new Error('down')) }));
        },
      },
      arrived,
    );
    return { asked, replies, arrived, podiums };
  }

  it('asks only for the mission the cursor rests on, once, and keeps the answer', async () => {
    const { asked, replies, arrived, podiums } = setup();
    expect(podiums.show(a, 'normal', false)).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    podiums.show(b, 'normal', false);
    podiums.show(b, 'normal', false);
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['b']);
    podiums.show(a, 'normal', false);
    podiums.show(b, 'normal', false);
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['b']);
    replies[0]?.ok([entry(1)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(arrived).toHaveBeenCalledTimes(1);
    expect(podiums.show(b, 'normal', false)).toHaveLength(1);
  });

  it('draws nothing for an answer the cursor has left, or after the screen is gone', async () => {
    const { replies, arrived, podiums } = setup();
    podiums.show(a, 'normal', false);
    await vi.advanceTimersByTimeAsync(300);
    podiums.leave();
    replies[0]?.ok([]);
    await vi.advanceTimersByTimeAsync(0);
    podiums.show(b, 'normal', false);
    await vi.advanceTimersByTimeAsync(300);
    podiums.destroy();
    replies[1]?.ok([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(arrived).not.toHaveBeenCalled();
  });

  it('shows an error without asking again on the spot, and asks again on coming back', async () => {
    const { asked, replies, podiums } = setup();
    podiums.show(a, 'normal', false);
    await vi.advanceTimersByTimeAsync(300);
    replies[0]?.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(typeof podiums.show(a, 'normal', false)).toBe('string');
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['a']);
    podiums.show(b, 'normal', false);
    expect(podiums.show(a, 'normal', false)).toBeNull();
    await vi.advanceTimersByTimeAsync(300);
    expect(asked).toEqual(['a', 'a']);
  });
});
