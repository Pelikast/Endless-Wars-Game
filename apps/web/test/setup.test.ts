import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import type { RomMission } from '@awm/rom';
import { DEMO_MAPS } from '../src/maps/index.js';
import { campaignGames, missionsOf, seriesOf } from '../src/game/campaign-list.js';
import { coChoices, computerArmies, draftFor, mapArmies, gameSetup, rowChoices, rowValue, setupRows, stepRow } from '../src/game/setup-draft.js';
import { firstInView } from '../src/ui/widgets/list.js';
import { minimapTile, pickLayout } from '../src/ui/setup/layout.js';
import { fitScreen, SHORT_SIDE } from '../src/ui/viewport.js';
import { pickTitleMap } from '../src/brand/title-maps.js';

const none = { top: 0, right: 0, bottom: 0, left: 0 };
const island = DEMO_MAPS.island;

const mission = (game: RomMission['game'], group: RomMission['group'], index: number, hard = false): RomMission => ({
  id: `${game}:${index}${hard ? ':hard' : ''}`,
  game,
  group,
  index,
  name: `M${index}`,
  hard,
  map: island,
  coChoice: [],
  structures: [],
  issues: [],
  playable: true,
});

describe('campaign list', () => {
  const list = [
    mission('aw2', 'campaign', 3),
    mission('aw2', 'campaign', 1),
    mission('aw2', 'campaign', 1, true),
    mission('aw2', 'warRoom', 40),
    mission('aw1', 'training', 7),
  ];

  it('sorts games, series and missions as the games do', () => {
    expect(campaignGames(list)).toEqual(['aw1', 'aw2']);
    expect(seriesOf(list, 'aw2')).toEqual([
      { group: 'campaign', count: 2, hard: true },
      { group: 'warRoom', count: 1, hard: false },
    ]);
    expect(missionsOf(list, 'aw2', 'campaign', false).map((m) => m.index)).toEqual([1, 3]);
  });

  it('switches the series with a hard version, keeps the others whole', () => {
    expect(missionsOf(list, 'aw2', 'campaign', true).map((m) => m.id)).toEqual(['aw2:1:hard']);
    expect(missionsOf(list, 'aw2', 'warRoom', true)).toHaveLength(1);
  });
});

describe('setup draft', () => {
  it('starts with the map COs or defaults, the computer on the other armies', () => {
    const d = draftFor('island', island, [false, true]);
    expect(d.base).toBe(island.rules.base);
    expect(d.cos.every((c) => c === null || coChoices(d.base).includes(c))).toBe(true);
    expect(setupRows(d, false).map((r) => r.kind)).toEqual(['who', 'co', 'tag', 'who', 'level', 'co', 'tag']);
    expect(setupRows(d, true)[0]).toEqual({ kind: 'base' });
  });

  it('walks the values with wrapping and picks the COs again for a new base game', () => {
    let d = draftFor('island', island, [false, true]);
    d = stepRow(d, { kind: 'who', player: 0 }, 1);
    expect(d.ai).toEqual([true, true]);
    expect(setupRows(d, false).filter((r) => r.kind === 'level')).toHaveLength(2);
    d = stepRow(d, { kind: 'level', player: 1 }, -1);
    expect(d.aiLevel[1]).toBe('easy');
    const co = { kind: 'co', player: 0 } as const;
    expect(rowChoices(d, co)[0]).toBe('');
    d = stepRow(stepRow(d, co, 1), co, -1);
    expect(rowValue(d, co)).toBe(d.cos[0] ?? '');
    const aw1 = stepRow({ ...d, base: 'awds' }, { kind: 'base' }, 1);
    expect(aw1.base).toBe('aw1');
    expect(aw1.cos.every((c) => c === null || c.startsWith('aw1:'))).toBe(true);
    expect(gameSetup(aw1, 5)).toMatchObject({ mapId: 'island', base: 'aw1', seed: 5, ai: [true, true] });
  });

  it('never changes the map', () => {
    const map: MapDef = island;
    const d = stepRow(draftFor('island', map, [false, false]), { kind: 'tag', player: 1 }, 1);
    expect(d.map).toBe(map);
    expect(d.tagCos[1]).toMatch(/^awds:/);
  });
});

describe('console list and pick screens', () => {
  it('scrolls as little as possible, with a row of context', () => {
    expect(firstInView(0, 0, 5, 3)).toBe(0);
    expect(firstInView(4, 0, 5, 20)).toBe(1);
    expect(firstInView(19, 0, 5, 20)).toBe(15);
    expect(firstInView(5, 3, 5, 20)).toBe(3);
    expect(firstInView(3, 3, 5, 20)).toBe(2);
    expect(firstInView(0, 15, 5, 20)).toBe(0);
  });

  it('lays out the list and the preview upright and wide, whole rows, clear of the safe area', () => {
    for (const [w, h, dpr] of [
      [393, 852, 3],
      [852, 393, 3],
      [1280, 800, 1],
    ] as const) {
      const fit = fitScreen(w, h, dpr, SHORT_SIDE.gba);
      const insets = { top: 6, right: 8, bottom: 4, left: 8 };
      const l = pickLayout(fit, insets);
      expect((l.list.h - 32) % 16).toBe(0);
      expect(l.list.h).toBeGreaterThanOrEqual(32 + 3 * 16);
      for (const b of [l.top, l.list, l.preview, l.sheet]) {
        expect(b.x).toBeGreaterThanOrEqual(insets.left);
        expect(b.y).toBeGreaterThanOrEqual(insets.top);
        expect(b.x + b.w).toBeLessThanOrEqual(fit.w - insets.right);
        expect(b.y + b.h).toBeLessThanOrEqual(fit.h - l.plate);
      }
      if (l.tall) expect(l.preview.y + l.preview.h).toBeLessThanOrEqual(l.list.y);
      else expect(l.preview.x).toBeGreaterThanOrEqual(l.list.x + l.list.w);
    }
    expect(pickLayout(fitScreen(240, 160, 1, SHORT_SIDE.gba), none).list.h).toBe(112);
  });

  it('gives a wider list to the screens that ask for it (options), in whole tiles', () => {
    const fit = fitScreen(1280, 800, 1, SHORT_SIDE.gba);
    const normal = pickLayout(fit, none);
    const wide = pickLayout(fit, none, 0.66);
    expect(wide.list.w % 8).toBe(0);
    expect(wide.list.w).toBeGreaterThan(normal.list.w);
    expect(wide.preview.x).toBe(wide.list.x + wide.list.w + 2);
  });

  it('sizes the minimap on whole pixels per tile', () => {
    expect(minimapTile({ width: 30, height: 20 }, { w: 120, h: 90 })).toBe(4);
    expect(minimapTile({ width: 50, height: 50 }, { w: 40, h: 40 })).toBe(1);
    expect(minimapTile({ width: 5, height: 5 }, { w: 200, h: 200 })).toBe(6);
  });
});

describe('title map', () => {
  it("picks one of the main ROM's normal campaign maps, else any of its missions", () => {
    // A map of its own for each mission, to tell which one was picked.
    const list = [mission('aw1', 'campaign', 1), mission('aw1', 'campaign', 2, true), mission('aw1', 'versus', 3), mission('aw2', 'warRoom', 4), mission('aw1', 'campaign', 5)].map((m) => ({ ...m, map: { ...m.map } }));
    const picked = (game: RomMission['game']) => new Set([0, 0.3, 0.6, 0.99].map((r) => list.find((m) => m.map === pickTitleMap(list, game, () => r))?.id));
    expect(picked('aw1')).toEqual(new Set(['aw1:1', 'aw1:5']));
    expect(picked('aw2')).toEqual(new Set(['aw2:4']));
    expect(picked('awds')).toEqual(new Set([undefined]));
  });
});

describe('who plays', () => {
  it('gives every army but the first to the computer when a map is picked, whatever the map says', () => {
    const map = { players: [{ army: 'orangeStar', ai: true }, { army: 'blueMoon', ai: false }, { army: 'yellowComet' }] };
    expect(computerArmies(map)).toEqual([false, true, true]);
    // A mission where the player commands a second army too (AW1's The Final Battle!).
    expect(computerArmies(map, [1])).toEqual([false, false, true]);
    // The editor's test games follow the map, with the same default where it says nothing.
    expect(mapArmies(map)).toEqual([true, false, true]);
  });
});
