import { describe, expect, it, vi } from 'vitest';
import type { MatchSummary } from '@awm/online';
import { DEMO_MAPS } from '../src/maps/index.js';
import { pollDelay } from '../src/game/match-session.js';
import { confirmItems } from '../src/game/main-menu.js';
import { setLanguage } from '../src/i18n/index.js';
import { deepLinkOf, devMatches, historyStep } from '../src/ui/boot.js';
import { battleFactsHtml, battleLine, endedSpec, inviteSpec, joinCos, joinSpec, newBattleSpec, newDraft, stepDraft } from '../src/ui/online/battle-windows.js';

/** The Battles screen's pure parts: links, the New battle draft, the windows, a battle's facts, the polling's pace. */

setLanguage('en');

const maps = [
  { label: 'Mine', map: { ...DEMO_MAPS.river, fog: true } },
  { label: 'Island', map: DEMO_MAPS.island },
];

const summary = (over: Partial<MatchSummary> = {}): MatchSummary => ({
  id: 'm1',
  mapName: '<River>',
  base: 'aw2',
  settings: { fog: true, funds: 3000, turnHours: 72 },
  status: 'active',
  seats: [
    { seat: 0, army: 'orangeStar', name: 'Ann', co: null, you: true },
    { seat: 1, army: 'blueMoon', name: null, co: null, you: false },
  ],
  current: 1,
  day: 4,
  seq: 12,
  yourTurn: false,
  ended: null,
  deadline: null,
  ...over,
});

describe('battle links', () => {
  it('reads an invitation (with its game) or a battle to open; only behind ?dev=matches', () => {
    expect(deepLinkOf('?join=abc&game=awds&dev=matches')).toEqual({ kind: 'join', token: 'abc', game: 'awds' });
    expect(deepLinkOf('?join=abc&game=zz')).toEqual({ kind: 'join', token: 'abc', game: null });
    expect(deepLinkOf('?match=42')).toEqual({ kind: 'match', id: '42' });
    expect(deepLinkOf('?dev=norom')).toBeNull();
    expect(devMatches('?dev=norom&dev=matches', false)).toBe(true);
    expect(devMatches('?dev=norom', false)).toBe(false);
    expect(devMatches('', true)).toBe(true);
  });

  it('remembers ?dev=matches on the device, for the app started from the home screen without it', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k),
    });
    const shown = async (search: string): Promise<boolean> => {
      vi.stubGlobal('location', { search });
      vi.resetModules();
      return (await import('../src/app/dev-matches.js')).battlesShown;
    };
    try {
      expect(await shown('')).toBe(false);
      expect(stored.has('awm-dev-matches')).toBe(false);
      expect(await shown('?dev=matches')).toBe(true);
      expect(await shown('')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('puts the Battles screen one level below the online screen', () => {
    expect(historyStep('online', 'battles')).toBe('push');
    expect(historyStep('battles', 'online')).toBe('back');
  });
});

describe('new battle', () => {
  it('starts on the first map with its fog, 1000 G and 3 days, and steps through every value', () => {
    let d = newDraft(maps);
    expect([d.index, d.fog, d.funds, d.hours, d.co]).toEqual([0, true, 1000, 72, '']);
    d = stepDraft(d, 'co', 1);
    expect(d.co).not.toBe('');
    d = stepDraft(d, 'map', 1);
    // Another map: its own fog, and the CO back to the map's.
    expect([d.index, d.fog, d.co]).toEqual([1, false, '']);
    expect(stepDraft(d, 'map', 1).index).toBe(0);
    expect(stepDraft(d, 'hours', 1).hours).toBe(168);
    expect(stepDraft(stepDraft(d, 'hours', 1), 'hours', 1).hours).toBeNull();
    expect(stepDraft(d, 'funds', -1).funds).toBe(0);
    expect(stepDraft(d, 'fog', 1).fog).toBe(true);
  });

  it('offers Invite only with a map to play', () => {
    expect(newBattleSpec(newDraft(maps), '').buttons.map((b) => b.id)).toEqual(['create']);
    expect(newBattleSpec(newDraft([]), '').buttons).toEqual([]);
  });
});

describe('invitation and joining', () => {
  it('shows the link, with Share first where the device has it, else Copy', () => {
    const url = 'https://example.test/?join=abc';
    const share = inviteSpec(url, true, '');
    expect(share.buttons.map((b) => [b.id, !!b.primary])).toEqual([['share', true], ['copy', false]]);
    expect(share.lines.some((l) => l.kind === 'field' && l.value === url)).toBe(true);
    expect(inviteSpec(url, false, '').buttons.map((b) => b.id)).toEqual(['copy']);
  });

  it('offers the COs of the link\'s game, or the map\'s own only', () => {
    expect(joinCos(null)).toEqual(['']);
    expect(joinCos('aw2').length).toBeGreaterThan(5);
    expect(joinSpec(null, '', '').lines.some((l) => l.kind === 'pick')).toBe(false);
    expect(joinSpec('aw2', '', '').lines.some((l) => l.kind === 'pick')).toBe(true);
  });
});

describe('a battle in the list', () => {
  it('says what the player waits for, and escapes what players wrote', () => {
    expect(battleLine(summary())).toBe('Blue Moon is playing');
    expect(battleLine(summary({ yourTurn: true, current: 0 }))).toBe('Your turn');
    expect(battleLine(summary({ status: 'open', current: null }))).toBe('Waiting for players');
    expect(battleLine(summary({ status: 'ended', ended: { winnerTeam: null } }))).toBe('Draw');
    const html = battleFactsHtml(summary());
    expect(html).toContain('&#60;River&#62;');
    expect(html).toContain('Ann (you)');
    expect(html).toContain('Day 4');
    expect(battleFactsHtml(summary({ status: 'open' }))).toContain('free seat');
    const now = Date.parse('2026-12-17T12:00:00Z');
    expect(battleFactsHtml(summary({ deadline: '2026-12-20T11:00:00Z' }), now)).toContain('2 days left');
    expect(battleFactsHtml(summary({ deadline: '2026-12-17T12:30:00Z' }), now)).toContain('1 hour left');
    expect(battleFactsHtml(summary({ status: 'ended' }))).toContain('deleted player');
  });

  it('offers Rematch first on a finished battle, and See the board', () => {
    const spec = endedSpec(summary({ status: 'ended', ended: { winnerTeam: 0 }, current: null }), '');
    expect(spec.title).toBe('<River>');
    expect(spec.lines.some((l) => l.kind === 'text' && l.html.includes('River'))).toBe(false);
    expect(spec.buttons.map((b) => b.id)).toEqual(['rematch', 'watch']);
    expect(spec.focus).toBe('rematch');
  });
});

describe('online battle on screen', () => {
  it('asks the server every 10 s, every 60 s once nothing came for 5 minutes', () => {
    expect(pollDelay(0)).toBe(10_000);
    expect(pollDelay(299_999)).toBe(10_000);
    expect(pollDelay(300_000)).toBe(60_000);
  });

  it('has no Restart in a battle\'s Quit menu', () => {
    expect(confirmItems('exit')?.map((i) => i.id)).toEqual(['restart', 'resign', 'quit', 'cancel']);
    expect(confirmItems('exit', true)?.map((i) => i.id)).toEqual(['resign', 'quit', 'cancel']);
  });
});
