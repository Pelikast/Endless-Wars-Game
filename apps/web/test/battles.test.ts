import { afterEach, describe, expect, it, vi } from 'vitest';
import { OnlineError, type MatchPreview, type MatchSummary } from '@awm/online';
import { DEMO_MAPS } from '../src/maps/index.js';
import { pollDelay } from '../src/game/match-session.js';
import { confirmItems } from '../src/game/main-menu.js';
import { setLanguage, t } from '../src/i18n/index.js';
import { inviteOf, keepInvite, storedInvite } from '../src/online/invites.js';
import { esc } from '../src/ui/dom.js';
import { deepLinkOf, historyStep } from '../src/ui/boot.js';
import { alreadyGone, battleFactsHtml, battleLine, endedSpec, inviteSpec, joinCos, joinErrorText, joinSpec, matchTitle, namedMissions, chooseMap, newBattleSpec, newDraft, previewHtml, shareText, stepDraft, waitingSpec, withdrawalOf, withdrawQuestion, type BattleMap, type JoinDraft } from '../src/ui/online/battle-windows.js';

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
  it('reads an old invitation link (its game is no longer needed: the code shows it) or a battle to open', () => {
    expect(deepLinkOf('?join=abc&game=awds')).toEqual({ kind: 'join', code: 'abc' });
    expect(deepLinkOf('?join=ABCD-EFGH')).toEqual({ kind: 'join', code: 'ABCD-EFGH' });
    expect(deepLinkOf('?match=42')).toEqual({ kind: 'match', id: '42' });
    expect(deepLinkOf('?dev=norom')).toBeNull();
  });

  it('puts the Battles screen one level below the main menu, beside the online screen', () => {
    expect(historyStep('menu', 'battles')).toBe('push');
    expect(historyStep('battles', 'menu')).toBe('back');
    expect(historyStep('online', 'battles')).toBe('replace');
  });
});

describe('new battle', () => {
  it('starts on the map with its fog, 1000 G and 3 days, and steps through every value', () => {
    let d = newDraft(maps[0] ?? null);
    expect([d.map?.label, d.fog, d.funds, d.hours, d.co]).toEqual(['Mine', true, 1000, 72, '']);
    d = stepDraft(d, 'co', 1);
    expect(d.co).not.toBe('');
    // Another map: its own fog, and the CO back to the map's.
    d = chooseMap(d, maps[1] as BattleMap);
    expect([d.map?.label, d.fog, d.co]).toEqual(['Island', false, '']);
    // The map is no longer stepped: its own window chooses it.
    expect(stepDraft(d, 'map', 1)).toBe(d);
    expect(stepDraft(d, 'hours', 1).hours).toBe(168);
    expect(stepDraft(stepDraft(d, 'hours', 1), 'hours', 1).hours).toBeNull();
    expect(stepDraft(d, 'funds', -1).funds).toBe(0);
    expect(stepDraft(d, 'fog', 1).fog).toBe(true);
  });

  it('offers Invite only with a map to play', () => {
    expect(newBattleSpec(newDraft(maps[0] ?? null), '').buttons.map((b) => b.id)).toEqual(['create']);
    expect(newBattleSpec(newDraft(null), '').buttons).toEqual([]);
  });

  it('offers Invite on a ROM map too, with the limits of a battle between devices told', () => {
    const rom: BattleMap = { label: 'Orange Star', map: DEMO_MAPS.river, rom: { missionId: 'aw2:1', game: 'aw2' } };
    const spec = newBattleSpec(newDraft(rom), '');
    expect(spec.buttons.map((b) => b.id)).toEqual(['create']);
    expect(JSON.stringify(spec.lines)).toContain(esc(t('match.limits')));
    // A battle the server referees says nothing of it.
    expect(JSON.stringify(newBattleSpec(newDraft(maps[0] ?? null), '').lines)).not.toContain(esc(t('match.limits')));
  });
});

const PREVIEW: MatchPreview = { mapName: '<River>', base: 'aw2', creator: 'Ann', taken: 1, seats: 2 };
const NAMES: ReadonlyMap<string, string> = new Map([['aw2:147:hard', 'Sea Ball']]);
const joinDraft = (over: Partial<JoinDraft> = {}): JoinDraft => ({ code: '', preview: null, co: '', ...over });

afterEach(() => vi.unstubAllGlobals());

describe('invitation and joining', () => {
  it('shows the code in large type as ABCD-EFGH, with Share first where the device has it, else Copy', () => {
    const share = inviteSpec('ABCDEFGH', true, '');
    expect(share.buttons.map((b) => [b.id, !!b.primary])).toEqual([['share', true], ['copy', false]]);
    expect(share.lines.some((l) => l.kind === 'text' && l.html.includes('class="ew-invitecode">ABCD-EFGH<'))).toBe(true);
    expect(inviteSpec('ABCDEFGH', false, '').buttons.map((b) => b.id)).toEqual(['copy']);
    // A battle made while invitations were links shows its token as it is.
    expect(inviteSpec('Ab-_Ab-_Ab-_Ab-_Ab-_Ab', false, '').lines.some((l) => l.kind === 'text' && l.html.includes('>Ab-_Ab-_Ab-_Ab-_Ab-_Ab<'))).toBe(true);
  });

  it('shares the code and the site\'s address as plain text, never a link to open', () => {
    expect(shareText('ABCDEFGH')).toBe('Join my battle on Endless Wars with the code ABCD-EFGH at https://endless-wars.netlify.app');
    expect(shareText('ABCDEFGH')).not.toContain('?join');
  });

  it('asks for the code first: a code field the phone does not capitalise or suggest on, Enter looks it up', () => {
    const spec = joinSpec(joinDraft({ code: 'ab' }), '');
    expect(spec.lines.find((l) => l.kind === 'field')).toMatchObject({ id: 'code', value: 'ab', type: 'invite', submit: 'lookup' });
    expect(spec.buttons.map((b) => b.id)).toEqual(['lookup']);
    expect(spec.lines.some((l) => l.kind === 'pick')).toBe(false);
  });

  it('then shows the battle found and offers the COs of its game', () => {
    const spec = joinSpec(joinDraft({ code: 'ABCDEFGH', preview: PREVIEW }), '');
    expect(spec.lines.some((l) => l.kind === 'field')).toBe(false);
    expect(spec.lines.some((l) => l.kind === 'pick' && l.id === 'co')).toBe(true);
    expect(spec.buttons.map((b) => b.id)).toEqual(['join']);
    const html = previewHtml({ ...PREVIEW, creator: null });
    expect(html).toContain('&#60;River&#62;');
    expect(html).toContain('1 of 2 seats taken');
    expect(html).toContain('deleted player');
    expect(previewHtml(PREVIEW)).toContain('By Ann');
    expect(joinCos('aw2').length).toBeGreaterThan(5);
  });

  it('says why a code was refused: nobody holds it, too many tries, started, expired', () => {
    expect(joinErrorText(new OnlineError('notFound'))).toBe('No battle has this code: check it and try again.');
    expect(joinErrorText(new OnlineError('invalid', 'rate'))).toBe('Too many wrong codes: try again in an hour.');
    expect(joinErrorText(new OnlineError('invalid', 'code'))).toContain('8 letters and digits');
    expect(joinErrorText(new OnlineError('invalid', 'started'))).toContain('already started');
    expect(joinErrorText(new OnlineError('invalid', 'expired'))).toContain('expired');
    expect(joinErrorText(new OnlineError('invalid', 'cancelled'))).toBe('This battle was cancelled by its creator.');
  });

  it('reads a stored invitation: the code, or the token of a link kept before codes', () => {
    expect(storedInvite('ABCD2345')).toBe('ABCD2345');
    expect(storedInvite('https://endless-wars.netlify.app/?join=Ab-_Ab-_Ab-_Ab-_Ab-_Ab&game=aw2')).toBe('Ab-_Ab-_Ab-_Ab-_Ab-_Ab');
    expect(storedInvite('./?join=Ab-_Ab-_Ab-_Ab-_Ab-_Ab')).toBe('Ab-_Ab-_Ab-_Ab-_Ab-_Ab');
    expect(storedInvite('')).toBeNull();
    expect(storedInvite(42)).toBeNull();
    expect(storedInvite(undefined)).toBeNull();
  });

  it('keeps a battle\'s code on the device, reads an entry stored as a link, and forgets it once the battle starts', () => {
    const items: Record<string, string> = { 'awm-match-invites': JSON.stringify({ old: 'https://endless-wars.netlify.app/?join=Ab-_Ab-_Ab-_Ab-_Ab-_Ab&game=aw2', odd: 7 }) };
    vi.stubGlobal('localStorage', { getItem: (k: string) => items[k] ?? null, setItem: (k: string, v: string) => void (items[k] = v), removeItem: (k: string) => void delete items[k] });
    expect(inviteOf('old')).toBe('Ab-_Ab-_Ab-_Ab-_Ab-_Ab');
    expect(inviteOf('odd')).toBeNull();
    keepInvite('new', 'ABCD2345');
    expect(inviteOf('new')).toBe('ABCD2345');
    // Entries already kept are not touched.
    expect(JSON.parse(items['awm-match-invites']!)).toMatchObject({ new: 'ABCD2345', old: expect.stringContaining('join=') });
    keepInvite('new', null);
    expect(inviteOf('new')).toBeNull();
  });
});

describe('a battle in the list', () => {
  it('says what the player waits for, and escapes what players wrote', () => {
    expect(battleLine(summary())).toBe('Blue Moon is playing');
    expect(battleLine(summary({ yourTurn: true, current: 0 }))).toBe('Your turn');
    expect(battleLine(summary({ status: 'open', current: null }))).toBe('Waiting for players');
    expect(battleLine(summary({ status: 'ended', ended: { winnerTeam: null } }))).toBe('Draw');
    const html = battleFactsHtml(summary(), NAMES);
    expect(html).toContain('&#60;River&#62;');
    expect(html).toContain('Ann (you)');
    expect(html).toContain('Day 4');
    expect(battleFactsHtml(summary({ status: 'open' }), NAMES)).toContain('free seat');
    const now = Date.parse('2026-12-17T12:00:00Z');
    expect(battleFactsHtml(summary({ deadline: '2026-12-20T11:00:00Z' }), NAMES, now)).toContain('2 days left');
    expect(battleFactsHtml(summary({ deadline: '2026-12-17T12:30:00Z' }), NAMES, now)).toContain('1 hour left');
    expect(battleFactsHtml(summary({ status: 'ended' }), NAMES)).toContain('deleted player');
  });

  it('names a computer army as the computer, not as a deleted player', () => {
    const seats = [
      { seat: 0, army: 'orangeStar', name: 'Ann', co: null, you: true },
      { seat: 1, army: 'blueMoon', name: null, co: null, you: false, computer: true },
    ];
    for (const status of ['open', 'active'] as const) {
      const html = battleFactsHtml(summary({ status, seats }), NAMES);
      expect(html).toContain('<b>Computer</b>');
      expect(html).not.toContain('deleted player');
      expect(html).not.toContain('free seat');
    }
  });

  it('reads the ROM missions only when a listed battle\'s mission has no name yet', async () => {
    const missions = vi.fn(async () => [{ id: 'aw2:147:hard', name: 'Sea Ball' }] as never);
    const rom = summary({ mapName: '', kind: 'devices', mission: 'aw2:147:hard' });
    const names = await namedMissions([rom], new Map(), missions);
    expect(matchTitle(rom, names)).toBe('Sea Ball');
    expect(await namedMissions([rom, summary()], names, missions)).toBe(names);
    expect(missions).toHaveBeenCalledTimes(1);
    expect((await namedMissions([summary()], new Map(), missions)).size).toBe(0);
    expect(missions).toHaveBeenCalledTimes(1);
    // A ROM that cannot be read leaves the game's name.
    const failing = await namedMissions([rom], new Map(), async () => Promise.reject(new Error('rom')));
    expect(matchTitle(rom, failing)).toBe('AW2 map');
  });

  it('names a ROM battle from this device\'s missions, and falls back to the game\'s name', () => {
    const rom = summary({ mapName: '', kind: 'devices', mission: 'aw2:147:hard' });
    expect(matchTitle(rom, NAMES)).toBe('Sea Ball');
    expect(battleFactsHtml(rom, NAMES)).toContain('Sea Ball');
    expect(endedSpec({ ...rom, status: 'ended', ended: { winnerTeam: 0 }, current: null }, NAMES, '').title).toBe('Sea Ball');
    const gameMap = t('match.gameMap', { game: t('games.aw2') });
    expect(matchTitle(rom, new Map())).toBe(gameMap);
    // A server that predates `mission` sends none.
    expect(matchTitle(summary({ mapName: '', kind: 'devices' }), NAMES)).toBe(gameMap);
    expect(matchTitle(summary(), NAMES)).toBe('<River>');
  });

  it('offers Rematch first on a finished battle, and See the board', () => {
    const spec = endedSpec(summary({ status: 'ended', ended: { winnerTeam: 0 }, current: null }), NAMES, '');
    expect(spec.title).toBe('<River>');
    expect(spec.lines.some((l) => l.kind === 'text' && l.html.includes('River'))).toBe(false);
    expect(spec.buttons.map((b) => b.id)).toEqual(['rematch', 'watch']);
    expect(spec.focus).toBe('rematch');
  });
});

describe('a battle that waits for its players', () => {
  const waiting = (over: Partial<MatchSummary> = {}) => summary({ status: 'open', current: null, day: 0, ...over });

  it('offers its creator Cancel battle beside the code, and a player who joined only Leave battle', () => {
    const made = waitingSpec(waiting({ youCreated: true }), 'ABCDEFGH', true, NAMES, '');
    expect(made.buttons.map((b) => b.id)).toEqual(['share', 'copy', 'cancel']);
    expect(made.buttons.find((b) => b.id === 'cancel')?.label).toBe('Cancel battle');
    expect(made.lines.some((l) => l.kind === 'text' && l.html.includes('>ABCD-EFGH<'))).toBe(true);
    const joined = waitingSpec(waiting(), null, true, NAMES, '');
    expect(joined.buttons.map((b) => [b.id, b.label])).toEqual([['leave', 'Leave battle']]);
    expect(joined.focus).toBe('leave');
  });

  it('shows the facts without a code on a device that does not hold it, and says the battle waits', () => {
    const spec = waitingSpec(waiting({ youCreated: true }), null, false, NAMES, 'busy');
    expect(spec.buttons.map((b) => b.id)).toEqual(['cancel']);
    expect(spec.title).toBe('<River>');
    expect(spec.status).toBe('busy');
    expect(spec.lines.some((l) => l.kind === 'text' && l.html.includes('Waiting for players'))).toBe(true);
    expect(spec.lines.some((l) => l.kind === 'text' && l.html.includes('ew-invitecode'))).toBe(false);
  });

  it('chooses cancel for the creator and leave for the others, and asks first with the safe answer under the cursor', () => {
    expect([withdrawalOf({ youCreated: true }), withdrawalOf({})]).toEqual(['cancel', 'leave']);
    const cancel = withdrawQuestion('cancel');
    expect(cancel.text).toBe('Cancel this battle? It will disappear for all players.');
    expect(cancel.choices.map((c) => [c.id, c.label])).toEqual([['no', 'No, keep it'], ['yes', 'Yes, cancel it']]);
    expect(cancel.focus).toBe('no');
    const leave = withdrawQuestion('leave');
    expect(leave.title).toBe('Leave battle');
    expect(leave.choices.map((c) => c.id)).toEqual(['no', 'yes']);
  });

  it('says in French what the owner asked for', () => {
    setLanguage('fr');
    expect(withdrawQuestion('cancel').text).toBe('Annuler cette bataille ? Elle disparaîtra pour tous les joueurs.');
    expect(waitingSpec(waiting({ youCreated: true }), null, false, NAMES, '').buttons[0]?.label).toBe('Annuler la bataille');
    expect(waitingSpec(waiting(), null, false, NAMES, '').buttons[0]?.label).toBe('Quitter la bataille');
    setLanguage('en');
  });

  it('takes a retry after a lost answer for done: the battle is gone from the list already', () => {
    expect(alreadyGone(new OnlineError('invalid', 'cancelled'))).toBe(true);
    expect(alreadyGone(new OnlineError('invalid', 'notParticipant'))).toBe(true);
    expect(alreadyGone(new OnlineError('invalid', 'started'))).toBe(false);
    expect(alreadyGone(new OnlineError('network'))).toBe(false);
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
