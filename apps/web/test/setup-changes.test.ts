/** What a prepared game changes from its mission: what takes it off the leaderboard, and what "Reset all" puts back. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameId, MapDef } from '@awm/engine';
import { missionContentOf, missionRunLevel, type MissionContent } from '@awm/online';
import { readRom, type RomMission } from '@awm/rom';
import { customised, resetDraft, unrankedChanges, unrankingRow } from '../src/game/setup-changes.js';
import { gameSetup, missionDraft, missionRows, rowChoices, setupRows, stepRow, type SetupDraft, type SetupRow } from '../src/game/setup-draft.js';
import { mission, versus } from './won-games.js';

/** Six neutral cities for the property limit, a free CO, and three armies: the third an ally the player commands (DS). */
function field(base: GameId): MapDef {
  const tiles: MapDef['tiles'] = Array.from({ length: 30 }, () => ({ terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[29] = { terrain: 'hq', owner: 1 };
  tiles[24] = { terrain: 'hq', owner: 2 };
  for (const i of [3, 4, 11, 20, 27, 28]) tiles[i] = { terrain: 'city' };
  const units: MapDef['units'] = [0, 1, 2].map((owner) => ({ type: 'infantry', owner, x: owner, y: 1 }));
  return { formatVersion: 1, name: 'Field', width: 6, height: 5, tiles, units, players: [{ army: 'orangeStar', team: 0 }, { army: 'blueMoon', co: `${base}:olaf`, team: 1 }, { army: 'greenEarth', team: 0 }], rules: { base } };
}

const at = (base: GameId, group: RomMission['group']): RomMission => ({
  ...mission,
  id: `${base}:300`,
  game: base,
  group,
  map: field(base),
  coChoice: group === 'versus' ? [] : [0, 2],
  // A versus map gives its armies to the computer, the War Rooms of `field` share one with an ally.
  ...(group === 'versus' ? { rank: undefined } : { humans: [2] }),
});

const MISSIONS = [mission, versus, at('aw1', 'campaign'), at('aw2', 'campaign'), at('awds', 'campaign'), at('aw2', 'warRoom'), at('awds', 'warRoom'), at('aw2', 'versus'), at('awds', 'versus')];

const lines = (d: SetupDraft, free: readonly number[]): SetupRow[] => [...setupRows(d), ...missionRows(d, free)];

/** Each game one line of either page can be stepped to from `d`: every value of every line. */
function steps(d: SetupDraft, free: readonly number[]): SetupDraft[] {
  return lines(d, free).flatMap((row) => {
    const out: SetupDraft[] = [];
    let next = d;
    for (let i = 0; i < rowChoices(d, row).length; i++) out.push((next = stepRow(next, row, 1)));
    return out;
  });
}

/** For combinations: each line one value on, then one value back (another CO, "none", a level above, a level below). */
const nudges = (d: SetupDraft, free: readonly number[]): SetupDraft[] => lines(d, free).flatMap((row) => [stepRow(d, row, 1), stepRow(d, row, -1)]);

/** The changes are listed exactly when the leaderboard refuses the game. */
function agree(d: SetupDraft, content: MissionContent, what: string): void {
  const level = missionRunLevel(gameSetup(d, 0), content);
  expect(unrankedChanges(d, content).length === 0, `${what} ${JSON.stringify(unrankedChanges(d, content))} level=${level}`).toBe(level !== null);
}

describe('the changes that take a game off its leaderboard', () => {
  it.each(MISSIONS.map((m) => [`${m.id} ${m.group}`, m] as const))('agrees with missionRunLevel over every step: %s', (name, m) => {
    const content = missionContentOf(m)!;
    const draft = missionDraft(m);
    agree(draft, content, name);
    for (const one of steps(draft, content.coChoice)) agree(one, content, name);
    for (const one of nudges(draft, content.coChoice)) for (const two of nudges(one, content.coChoice)) agree(two, content, name);
  }, 60_000);

  it('names each change, one per army, rule or cause', () => {
    const m = at('aw2', 'warRoom');
    const content = missionContentOf(m)!;
    const d = missionDraft(m);
    expect(unrankedChanges(d, content)).toEqual([]);
    const next = (from: SetupDraft, row: SetupRow) => stepRow(from, row, 1);
    expect(unrankedChanges(next(d, { kind: 'co', player: 1 }), content)).toEqual([{ kind: 'co', player: 1 }]);
    expect(unrankedChanges(next(d, { kind: 'who', player: 1 }), content)).toEqual([{ kind: 'who', player: 1 }]);
    expect(unrankedChanges(next(d, { kind: 'rule', player: 0, rule: 'fog' }), content)).toEqual([{ kind: 'rule', rule: 'fog' }]);
    // The player's own CO is free: another of the game's counts, none or another game's does not.
    const cos = (co: string | null) => ({ ...d, cos: [co, ...d.cos.slice(1)] });
    expect(unrankedChanges(cos('aw2:max'), content)).toEqual([]);
    expect(unrankedChanges(cos(null), content)).toEqual([{ kind: 'freeCo', player: 0 }]);
    expect(unrankedChanges(cos('aw1:max'), content)).toEqual([{ kind: 'freeCo', player: 0 }]);
    const ds = at('awds', 'campaign');
    const partner = next(missionDraft(ds), { kind: 'tag', player: 1 });
    expect(unrankedChanges(partner, missionContentOf(ds)!)).toEqual([{ kind: 'tag', player: 1 }]);
    const lone = at('aw2', 'versus');
    const hard = next(missionDraft(lone), { kind: 'difficulty', player: 1 });
    expect(unrankedChanges(hard, missionContentOf(lone)!)).toEqual([{ kind: 'boardLevel' }]);
    expect(unrankedChanges(next(missionDraft(lone), { kind: 'level', player: 2 }), missionContentOf(lone)!)).toEqual([{ kind: 'levels' }]);
  });

  it('marks the lines that concern a change', () => {
    const m = at('aw2', 'warRoom');
    const content = missionContentOf(m)!;
    let d = stepRow(missionDraft(m), { kind: 'co', player: 1 }, 1);
    d = stepRow(d, { kind: 'rule', player: 0, rule: 'fog' }, 1);
    const changes = unrankedChanges(d, content);
    expect(setupRows(d).filter((r) => unrankingRow(d, r, changes))).toEqual([{ kind: 'co', player: 1 }, { kind: 'rule', player: 0, rule: 'fog' }]);
    const lone = at('aw2', 'versus');
    const hard = stepRow(missionDraft(lone), { kind: 'difficulty', player: 1 }, 1);
    const why = unrankedChanges(hard, missionContentOf(lone)!);
    expect(missionRows(hard, []).filter((r) => unrankingRow(hard, r, why))).toEqual([{ kind: 'difficulty', player: 1 }]);
  });
});

describe('Reset all', () => {
  const m = at('awds', 'warRoom');
  const free = missionContentOf(m)!.coChoice;
  const original = missionDraft(m);

  it('puts back the armies, levels, imposed COs and rules, and keeps the difficulty, the free CO and partner, the bug fixes', () => {
    let d = stepRow(original, { kind: 'difficulty', player: 1 }, 1);
    d = stepRow(d, { kind: 'myCo', player: 0 }, 1);
    d = stepRow(d, { kind: 'myTag', player: 0 }, 1);
    expect(customised(d, original, free)).toBe(false);
    let changed = stepRow(d, { kind: 'who', player: 1 }, 1);
    changed = stepRow(changed, { kind: 'co', player: 1 }, 1);
    changed = stepRow(changed, { kind: 'tag', player: 1 }, 1);
    changed = stepRow(changed, { kind: 'rule', player: 0, rule: 'fog' }, 1);
    expect(customised(changed, original, free)).toBe(true);
    expect(resetDraft(changed, original, free)).toEqual(d);
    expect(customised(resetDraft(changed, original, free), original, free)).toBe(false);
  });

  it('puts back a free CO that no leaderboard takes (only the custom page offers one)', () => {
    const none = { ...original, cos: [null, ...original.cos.slice(1)] };
    expect(customised(none, original, free)).toBe(true);
    expect(resetDraft(none, original, free).cos[0]).toBe(original.cos[0]);
  });

  it('levels the computers on the difficulty', () => {
    const lone = at('aw2', 'versus');
    const start = missionDraft(lone);
    const uneven = stepRow(start, { kind: 'level', player: 2 }, 1);
    expect(customised(uneven, start, [])).toBe(true);
    expect(resetDraft(uneven, start, []).aiLevel).toEqual(['normal', 'normal', 'normal']);
    const hard = stepRow(start, { kind: 'difficulty', player: 1 }, 1);
    expect(customised(hard, start, [])).toBe(false);
  });

  it('keeps the fixes of the game’s bugs', () => {
    const fixed = { ...original, fixBugs: ['scoreWrap' as const] };
    expect(resetDraft(fixed, original, free).fixBugs).toEqual(['scoreWrap']);
    expect(customised(fixed, original, free)).toBe(false);
  });
});

const ROMS = ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds'].map((f) => fileURLToPath(new URL(`../../../roms/${f}`, import.meta.url)));

describe.skipIf(!ROMS.every((f) => existsSync(f)))('the ROMs’ missions', () => {
  it('start ranked with no change listed, and agree with missionRunLevel over every single step', () => {
    for (const file of ROMS) {
      const missions = readRom(new Uint8Array(readFileSync(file))).missions;
      // One mission of each series, number of armies and number of free COs: the shapes a window can take.
      const shapes = new Map(missions.filter((m) => missionContentOf(m)).map((m) => [`${m.group} ${m.map.players.length} ${missionContentOf(m)!.coChoice.length}`, m]));
      for (const m of missions) {
        const content = missionContentOf(m);
        if (!content) continue;
        expect(unrankedChanges(missionDraft(m), content), m.id).toEqual([]);
        expect(missionRunLevel(gameSetup(missionDraft(m), 0), content), m.id).toBe('normal');
      }
      for (const m of shapes.values()) {
        const content = missionContentOf(m)!;
        for (const d of steps(missionDraft(m), content.coChoice)) agree(d, content, m.id);
      }
    }
  }, 120_000);
});
