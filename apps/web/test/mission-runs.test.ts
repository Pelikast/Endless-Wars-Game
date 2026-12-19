import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_REVISION, nextAiAction } from '@awm/ai';
import type { Action } from '@awm/engine';
import { checkMissionContent, missionContentOf, missionRunLevel, missionSetup, playAction, startGame, verifyMissionRun, type MissionLeaderboardEntry } from '@awm/online';
import { readRom, type RomMission } from '@awm/rom';
import { draftFor, gameSetup, stepRow } from '../src/game/setup-draft.js';
import { t } from '../src/i18n/index.js';
import { online } from '../src/online/client.js';
import { missionBoards, rankedMissionSetup, sendMissionRun, ticketMatching } from '../src/online/mission-runs.js';
import { esc } from '../src/ui/dom.js';
import { missionBoardSpec } from '../src/ui/setup/mission-board.js';

const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const ROMS = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds'];
const ranked = (file: string): RomMission[] => readRom(new Uint8Array(readFileSync(romPath(file)))).missions.filter((m) => missionContentOf(m));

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

/** A small ranked mission: two tanks against an infantry, Olaf for the computer, the player's CO to pick. */
const m: RomMission = {
    id: 'aw2:140',
    game: 'aw2',
    group: 'campaign',
    index: 140,
    name: 'Mission',
    hard: false,
    map: {
      formatVersion: 1,
      name: 'Mission',
      width: 5,
      height: 5,
      tiles: Array.from({ length: 25 }, (_, i) => (i === 0 ? { terrain: 'hq' as const, owner: 0 } : i === 24 ? { terrain: 'hq' as const, owner: 1 } : { terrain: 'plain' as const })),
      units: [
        { type: 'tank', owner: 0, x: 0, y: 1 },
        { type: 'tank', owner: 0, x: 1, y: 0 },
        { type: 'infantry', owner: 1, x: 4, y: 3 },
      ],
      players: [{ army: 'orangeStar' }, { army: 'blueMoon', co: 'aw2:olaf' }],
      rules: { base: 'aw2' },
    },
    coChoice: [0],
    structures: [],
    issues: [],
    playable: true,
    rank: { par: 5 },
    reader: 19,
  };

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
    const entry = (position: number, id: string, name: string): MissionLeaderboardEntry => ({ position, player: { id, name }, score: 280 - position, rank: 'S', days: 8, unitsLost: 1, timeMs: 61000, at: '' });
    const page = { name: 'Mission', level: 'hard' as const, fixBugs: false, canFix: true, entries: [entry(1, 'a', 'Ann'), entry(2, 'b', '<b>Bob</b>'), entry(7, 'me', 'Me')], me: { id: 'me', name: 'Me' }, state: 'ready' as const, status: '' };
    const spec = missionBoardSpec(page);
    expect(spec.lines[0]).toMatchObject({ kind: 'pick', id: 'level', value: t('aiLevels.hard') });
    const html = spec.lines.map((l) => (l.kind === 'text' ? l.html : '')).join('');
    expect(html).toContain(esc('<b>Bob</b>'));
    expect(html.indexOf('…')).toBeLessThan(html.indexOf('7. Me'));
    expect(html).toContain('class="ew-me"><b>7. Me</b>');
    expect(html).not.toContain(t('missionBoard.signIn'));
    const signedOut = missionBoardSpec({ ...page, entries: [], me: null, state: 'signedOut' });
    const out = signedOut.lines.map((l) => (l.kind === 'text' ? l.html : '')).join('');
    expect(out).toContain(t('online.noScores'));
    expect(out).toContain(esc(t('missionBoard.signIn')));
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
    const page = { name: 'M', level: 'normal' as const, fixBugs: true, canFix: true, entries: [], me: null, state: 'ready' as const, status: '' };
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
    // Signed out: the game is played as set up, off the leaderboard.
    expect(await rankedMissionSetup(chosen, m)).toBe(chosen);
    await online().verifyCode('ann@example.com', '1');
    const setup = await rankedMissionSetup(chosen, m);
    expect(setup).not.toBe(chosen);
    expect(items['awm.missionRun']).toBeDefined();
    let { rules, state } = startGame(setup);
    const actions: Action[] = [];
    for (let n = 0; n < 1000 && state.winnerTeam === null; n++) {
      const r = playAction(state, rules, nextAiAction(state, rules, state.current === 0 ? 'hard' : 'normal'));
      state = r.state;
      actions.push(r.action);
    }
    const lines: string[] = [];
    await sendMissionRun(setup, actions, m, 60000, (line) => lines.push(line));
    expect(lines).toEqual([t('online.submitting'), t('online.ranked_ok', { rank: 1 })]);
    expect(items['awm.missionRun']).toBeUndefined();
    // Sent once; a game without a ticket (another seed) is never sent.
    await sendMissionRun(setup, actions, m, 60000, (line) => lines.push(line));
    expect(lines).toHaveLength(2);
    expect(await online().missionLeaderboard(m.id, 'normal')).toMatchObject([{ position: 1, player: { name: 'ann' }, timeMs: 60000 }]);
    // The leaderboard window asks for the mission as this ROM gives it: the same mission with another
    // map (a version of the game where it differs) has its own, still empty.
    expect(await missionBoards().leaderboard(m, 'normal')).toMatchObject([{ position: 1, player: { name: 'ann' } }]);
    const wider: RomMission = { ...m, map: { ...m.map, units: m.map.units.slice(1) } };
    expect(await missionBoards().leaderboard(wider, 'normal')).toEqual([]);
  });
});
