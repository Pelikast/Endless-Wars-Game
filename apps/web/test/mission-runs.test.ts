import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_REVISION, nextAiAction } from '@awm/ai';
import type { Action } from '@awm/engine';
import { checkMissionContent, missionContentOf, missionHash, missionRunLevel, missionSetup, playAction, startGame, verifyMissionRun, type MissionLeaderboardEntry } from '@awm/online';
import { readRom, type RomMission } from '@awm/rom';
import { draftFor, gameSetup, missionDraft, stepRow } from '../src/game/setup-draft.js';
import { t } from '../src/i18n/index.js';
import { online } from '../src/online/client.js';
import { isCustomisedRun, missionBoards, missionTicket, missionWaitingRun, rankedMissionSetup, ticketMatching } from '../src/online/mission-runs.js';
import { keepAndSend } from '../src/app/run-queue.js';
import { mission as m, playToWin, versus, winClaim } from './won-games.js';
import { esc } from '../src/ui/dom.js';
import { recordable } from '../src/records.js';
import { boardLevelsOf, missionBoardSpec, openingLevel } from '../src/ui/setup/mission-board.js';
import { rankStatus } from '../src/ui/setup/rank-status.js';
import { stepIn } from '../src/ui/online/windows.js';

const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const ROMS = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds'];
const withBoard = (file: string): RomMission[] => readRom(new Uint8Array(readFileSync(romPath(file)))).missions.filter((m) => missionContentOf(m));
/** The missions their games score. */
const ranked = (file: string): RomMission[] => withBoard(file).filter((m) => m.group !== 'versus');

describe.skipIf(!ROMS.every((f) => existsSync(romPath(f))))('the ROMs’ missions on their leaderboards', () => {
  it('every ranked mission reaches the server intact, and its setup window starts on a game that counts at Normal', () => {
    for (const file of ROMS) {
      const missions = ranked(file);
      expect(missions.length).toBeGreaterThan(90);
      for (const m of missions) {
        const content = missionContentOf(m)!;
        const sent = checkMissionContent(JSON.parse(JSON.stringify(content)), m.id);
        expect(sent, m.id).toEqual({ ok: true, value: content });
        const draft = draftFor(m.id, m.map, { base: m.game, humans: m.humans });
        expect(missionRunLevel(gameSetup(draft, 1), content), m.id).toBe('normal');
      }
    }
  });

  it('every versus map reaches the server intact, and only its default settings count, at Easy and Normal', () => {
    for (const file of ROMS) {
      const versus = withBoard(file).filter((m) => m.group === 'versus');
      expect(versus.length).toBeGreaterThan(50);
      for (const m of versus) {
        const content = missionContentOf(m)!;
        const sent = checkMissionContent(JSON.parse(JSON.stringify(content)), m.id);
        expect(sent, m.id).toEqual({ ok: true, value: content });
        const draft = draftFor(m.id, m.map, { base: m.game, humans: m.humans });
        const setup = gameSetup(draft, 1);
        const level = (changed: Partial<typeof setup>) => missionRunLevel({ ...setup, ...changed }, content);
        expect(level({}), m.id).toBe('normal');
        expect(level({ aiLevel: setup.map.players.map(() => 'easy') }), m.id).toBe('easy');
        expect(level({ aiLevel: setup.map.players.map(() => 'hard') }), m.id).toBeNull();
        if (m.game !== 'awds') expect(level({ fixBugs: true }), m.id).toBe('normal');
        // Another CO for the player or for an opponent, or a partner, is another game.
        const other = (co: string | null) => (co === `${m.game}:max` ? `${m.game}:sami` : `${m.game}:max`);
        for (let i = 0; i < m.map.players.length; i++) {
          expect(level({ cos: setup.cos.map((co, k) => (k === i ? other(co) : co)) }), `${m.id} CO ${i}`).toBeNull();
        }
        if (m.game === 'awds') {
          const tagCos = setup.map.players.map((_, k) => (setup.tagCos?.[k] ? null : 'awds:sami'));
          expect(level({ tagCos }), `${m.id} partner`).toBeNull();
        }
      }
    }
  });

  it('a mission game played on the device replays on the server, without the ROM’s dialogues', () => {
    // AW1 Terrain Intel (its enemy, handed to the player in the original, is the computer's) and AW2 Cleanup;
    // the player's moves are chosen by the computer.
    const missions = [...ranked('AdvanceWars1.gba'), ...ranked('AdvanceWars2.gba')];
    for (const id of ['aw1:116', 'aw2:138']) {
      const m = missions.find((x) => x.id === id)!;
      const content = missionContentOf(m)!;
      const draft = draftFor(m.id, m.map, { base: m.game, humans: m.humans });
      const setup = missionSetup({ ...content, map: m.map }, 11, 'easy', AI_REVISION, draft.cos, draft.tagCos);
      let { rules, state } = startGame(setup);
      const actions: Action[] = [];
      for (let n = 0; n < 1000 && state.winnerTeam === null; n++) {
        const p = state.current;
        const r = playAction(state, rules, nextAiAction(state, rules, setup.ai?.[p] ? 'easy' : 'hard'));
        state = r.state;
        actions.push(r.action);
      }
      const r = verifyMissionRun(content, 11, 'easy', AI_REVISION, { cos: setup.cos, tagCos: setup.tagCos, actions });
      expect(r, id).toMatchObject({ ok: true, value: { won: true } });
    }
  });
});

describe('the setup window and the leaderboard window', () => {
  it('a changed level or CO takes the game off the leaderboard', () => {
    const content = missionContentOf(m)!;
    const draft = draftFor(m.id, m.map, { base: m.game });
    expect(missionRunLevel(gameSetup(draft, 1), content)).toBe('normal');
    const harder = stepRow(draft, { kind: 'level', player: 1 }, 1);
    expect(missionRunLevel(gameSetup(harder, 1), content)).toBe('hard');
    const otherCo = stepRow(draft, { kind: 'co', player: 1 }, 1);
    expect(missionRunLevel(gameSetup(otherCo, 1), content)).toBeNull();
    const twoHumans = stepRow(draft, { kind: 'who', player: 1 }, 1);
    expect(missionRunLevel(gameSetup(twoHumans, 1), content)).toBeNull();
  });

  it('lists the best players, the player’s own place after a gap, and says why a game would not count', () => {
    const entry = (position: number, id: string, name: string): MissionLeaderboardEntry => ({ position, player: { id, name }, score: 280 - position, rank: 'S', days: 8, unitsLost: 1, timeMs: 61000, at: '', verified: true });
    const page = { name: 'Mission', versus: false, level: 'hard' as const, fixBugs: false, canFix: true, entries: [entry(1, 'a', 'Ann'), entry(2, 'b', '<b>Bob</b>'), entry(7, 'me', 'Me')], me: { id: 'me', name: 'Me' }, state: 'ready' as const, status: '' };
    const spec = missionBoardSpec(page);
    expect(spec.lines[0]).toMatchObject({ kind: 'pick', id: 'level', value: t('aiLevels.hard') });
    const html = spec.lines.map((l) => (l.kind === 'text' ? l.html : '')).join('');
    expect(html).toContain(esc('<b>Bob</b>'));
    expect(html.indexOf('…')).toBeLessThan(html.indexOf('7. Me'));
    expect(html).toContain('class="ew-me"><b>7. Me</b>');
    expect(html).not.toContain(t('missionBoard.signIn'));
    expect(html).not.toContain(t('online.notVerified'));
    const unchecked = missionBoardSpec({ ...page, entries: [{ ...entry(1, 'a', 'Ann'), verified: false }] });
    expect(unchecked.lines.map((l) => (l.kind === 'text' ? l.html : '')).join('')).toContain(esc(t('online.notVerified')));
    const signedOut = missionBoardSpec({ ...page, entries: [], me: null, state: 'signedOut' });
    const out = signedOut.lines.map((l) => (l.kind === 'text' ? l.html : '')).join('');
    expect(out).toContain(t('online.noScores'));
    expect(out).toContain(esc(t('missionBoard.signIn')));
  });
});

describe('a versus map and its leaderboard', () => {
  afterEach(() => vi.restoreAllMocks());
  const content = missionContentOf(versus)!;

  it('walks only the levels that have a board, and opens at Normal from a higher one', () => {
    const levels = boardLevelsOf(versus);
    expect(levels).toEqual(['easy', 'normal']);
    expect(stepIn(levels, 'normal', 1)).toBe('easy');
    expect(stepIn(levels, 'easy', -1)).toBe('normal');
    expect(boardLevelsOf(m)).toHaveLength(5);
    expect(openingLevel(versus, 'impossible')).toBe('normal');
    expect(openingLevel(versus, 'easy')).toBe('easy');
    expect(openingLevel(versus, undefined)).toBe('normal');
    expect(openingLevel(m, 'impossible')).toBe('impossible');
  });

  it('says whether the game counts, and names what stands in the way', () => {
    const draft = missionDraft(versus);
    expect(rankStatus(draft, content, 'ready')).toEqual({ ranked: true, text: t('ranking.ranked'), changes: [] });
    expect(rankStatus(draft, content, 'signedOut').text).toBe(t('ranking.signedOut'));
    expect(rankStatus(draft, content, 'offline').text).toBe(t('ranking.offline'));
    const hard = stepRow(draft, { kind: 'difficulty', player: 1 }, 1);
    expect(rankStatus(hard, content, 'ready')).toMatchObject({ ranked: false, text: t('ranking.because', { cause: t('ranking.cause.boardLevel') }) });
    const otherCo = stepRow(draft, { kind: 'co', player: 1 }, 1);
    expect(rankStatus(otherCo, content, 'ready').text).toBe(t('ranking.because', { cause: t('ranking.cause.co', { army: t('armies.blueMoon') }) }));
    const both = stepRow(otherCo, { kind: 'rule', player: 0, rule: 'fog' }, 1);
    expect(rankStatus(both, content, 'ready').text).toBe(t('ranking.several', { n: 2 }));
    const fog = stepRow(draft, { kind: 'rule', player: 0, rule: 'fog' }, 1);
    expect(rankStatus(fog, content, 'ready').text).toBe(t('ranking.because', { cause: t('ranking.cause.rule', { rule: t('home.fog') }) }));
  });

  it('explains its order without score nor rank; a mission keeps its own rule', () => {
    const page = { name: 'V', versus: true, level: 'normal' as const, fixBugs: false, canFix: false, entries: [], me: null, state: 'ready' as const, status: '' };
    const html = (p: typeof page) => missionBoardSpec(p).lines.map((l) => (l.kind === 'text' ? l.html : '')).join('');
    expect(html(page)).toContain(esc(t('missionBoard.versusRule')));
    expect(html(page)).not.toContain(esc(t('missionBoard.rule')));
    expect(html({ ...page, versus: false })).toContain(esc(t('missionBoard.rule')));
  });

  it('asks for the board of the map as this ROM gives it; a design map has none', async () => {
    const read = vi.spyOn(online(), 'missionLeaderboard').mockResolvedValue([]);
    await missionBoards().leaderboard(versus, 'normal');
    expect(read).toHaveBeenCalledWith(versus.id, 'normal', { mapHash: await missionHash(content) });
    expect(missionContentOf({ ...versus, group: 'design' })).toBeNull();
  });
});

describe('a War Room game with changed match rules', () => {
  const warRoom: RomMission = { ...m, id: 'aw2:140', group: 'warRoom' };
  const draft = missionDraft(warRoom);
  const fog = gameSetup(stepRow(draft, { kind: 'rule', player: 0, rule: 'fog' }, 1), 1);
  const end = { timeMs: 1000, at: new Date(0), claim: { days: 1, unitsLost: 0 } };

  it('is neither sent nor kept as a record, and is said to be customised', () => {
    expect(fog).toMatchObject({ customRules: true, map: { fog: true } });
    expect(recordable(fog, warRoom)).toBe(false);
    expect(missionWaitingRun(fog, [], warRoom, end, null)).toBeNull();
    expect(isCustomisedRun(fog, warRoom)).toBe(true);
    const own = gameSetup(draft, 1);
    expect(recordable(own, warRoom)).toBe(true);
    expect(isCustomisedRun(own, warRoom)).toBe(false);
    // A map without a leaderboard has nothing to be customised out of.
    expect(isCustomisedRun(fog, { ...warRoom, group: 'design' })).toBe(false);
  });
});

describe('a kept ticket', () => {
  const setup = gameSetup(draftFor(m.id, m.map, { base: m.game }), 7);
  const ticket = { runId: 'r', missionId: m.id, seed: 7, level: 'normal' as const, aiRevision: 3 };

  it('matches its game only in the same variant', () => {
    const own = { ...setup, aiRevision: 3 };
    expect(ticketMatching(ticket, own)).toBe(ticket);
    expect(ticketMatching(ticket, { ...own, fixBugs: true })).toBeNull();
    expect(ticketMatching({ ...ticket, fixBugs: true }, own)).toBeNull();
    expect(ticketMatching({ ...ticket, fixBugs: true }, { ...own, fixBugs: true })).toMatchObject({ fixBugs: true });
    expect(ticketMatching(null, own)).toBeNull();
  });

  it('shows the variant switch on the board only where the mission offers it', () => {
    const page = { name: 'M', versus: false, level: 'normal' as const, fixBugs: true, canFix: true, entries: [], me: null, state: 'ready' as const, status: '' };
    expect(missionBoardSpec(page).lines[1]).toMatchObject({ kind: 'pick', id: 'variant', value: t('setup.bugsFixed') });
    expect(missionBoardSpec({ ...page, canFix: false }).lines.some((l) => l.kind === 'pick' && l.id === 'variant')).toBe(false);
  });
});

describe('a leaderboard game on the device', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gets its seed when signed in, is sent once at the victory and says its place', async () => {
    const items: Record<string, string> = {};
    vi.stubGlobal('localStorage', { getItem: (k: string) => items[k] ?? null, setItem: (k: string, v: string) => void (items[k] = v), removeItem: (k: string) => void delete items[k] });
    const draft = draftFor(m.id, m.map, { base: m.game });
    const chosen = gameSetup(draft, 1);
    // Signed out: the mission's own setup, with a seed and a revision of the device's, and no ticket.
    const device = await rankedMissionSetup(chosen, m);
    expect(device).toMatchObject({ aiRevision: AI_REVISION, aiLevel: ['normal', 'normal'] });
    expect(missionTicket(device)).toBeNull();
    // A changed setup counts for no leaderboard: it is played as it was set up.
    const changed = gameSetup(stepRow(draft, { kind: 'co', player: 1 }, 1), 1);
    expect(await rankedMissionSetup(changed, m)).toBe(changed);
    await online().verifyCode('ann@example.com', '1');
    const setup = await rankedMissionSetup(chosen, m);
    expect(items['awm.missionRun']).toBeDefined();
    const ticket = missionTicket(setup)!;
    expect(ticket.user).toBe(online().user()!.id);
    const { actions } = playToWin(setup);
    const run = missionWaitingRun(setup, actions, m, { timeMs: 60000, at: new Date(), claim: winClaim(setup, actions) }, ticket)!;
    const lines: string[] = [];
    await keepAndSend(run, (line) => lines.push(line));
    expect(lines).toEqual([t('online.submitting'), t('online.ranked_ok', { rank: 1 })]);
    expect(items['awm.missionRun']).toBeUndefined();
    expect(await online().missionLeaderboard(m.id, 'normal')).toMatchObject([{ position: 1, player: { name: 'ann' }, timeMs: 60000 }]);
    // The leaderboard window asks for the mission as this ROM gives it: the same mission with another
    // map (a version of the game where it differs) has its own, still empty.
    expect(await missionBoards().leaderboard(m, 'normal')).toMatchObject([{ position: 1, player: { name: 'ann' } }]);
    const wider: RomMission = { ...m, map: { ...m.map, units: m.map.units.slice(1) } };
    expect(await missionBoards().leaderboard(wider, 'normal')).toEqual([]);
  });
});

describe('a mission with a luck lock', () => {
  afterEach(() => vi.unstubAllGlobals());
  const locked: RomMission = { ...m, map: { ...m.map, luckLock: { day: 1, player: 0 } } };
  const draft = draftFor(locked.id, locked.map, { base: locked.game });
  const off = gameSetup(stepRow(draft, { kind: 'luckLock', player: 0 }, 1), 7);

  it('asks the server for no run when the lock is switched off', async () => {
    const items: Record<string, string> = {};
    vi.stubGlobal('localStorage', { getItem: (k: string) => items[k] ?? null, setItem: (k: string, v: string) => void (items[k] = v), removeItem: (k: string) => void delete items[k] });
    await online().verifyCode('ann@example.com', '1');
    const start = vi.spyOn(online(), 'startMissionRun');
    expect(await rankedMissionSetup(off, locked)).toBe(off);
    expect(start).not.toHaveBeenCalled();
    expect(items['awm.missionRun']).toBeUndefined();
    expect(missionRunLevel(gameSetup(draft, 7), missionContentOf(locked)!)).toBe('normal');
    start.mockRestore();
  });

  it('matches no ticket with the lock switched off', () => {
    const ticket = { runId: 'r', missionId: locked.id, seed: 7, level: 'normal' as const, aiRevision: 3 };
    expect(ticketMatching(ticket, { ...off, aiRevision: 3 })).toBeNull();
  });
});
