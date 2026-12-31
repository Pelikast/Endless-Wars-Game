import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import type { RomMission } from '@awm/rom';
import { DEMO_MAPS } from '../src/maps/index.js';
import { campaignGames, missionsOf, openingOn, seriesOf } from '../src/game/campaign-list.js';
import { Controller } from '../src/game/controller.js';
import { rulesFor, Session } from '../src/game/session.js';
import { computerArmies } from '@awm/online';
import { bugFixRows, canFixBugs, coChoices, draftFor, mapArmies, gameSetup, missionRows, rowChoices, rowValue, setupRows, stepRow } from '../src/game/setup-draft.js';
import { scrollToReveal } from '../src/ui/widgets/list.js';
import { filtersHeight } from '../src/ui/online/filters.js';
import { minimapTile, pickLayout, PODIUM_LIST_SHARE } from '../src/ui/setup/layout.js';
import { fitScreen, SHORT_SIDE, isTall } from '../src/ui/viewport.js';
import { mosaicMap, pickTitleMap } from '../src/brand/title-maps.js';
import { inProgressOf } from '../src/game/in-progress.js';
import { setLanguage, t } from '../src/i18n/index.js';
import type { SavedGame } from '../src/settings.js';
import { esc } from '../src/ui/dom.js';
import { replaceQuestion, sheetBarHtml } from '../src/ui/setup/sheet.js';
import { rulesSheetHtml } from '../src/ui/game/rules-sheet.js';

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

  it('plays the AW2 hard campaign as the game does: the Orange Star missions the table stores last come first', () => {
    const at = (index: number, chapter: string, hard: boolean): RomMission => ({ ...mission('aw2', 'campaign', index, hard), chapter });
    const table = [
      ...[1, 2].map((i) => at(i, 'orangeStar', false)),
      ...[3, 4].map((i) => at(i, 'blueMoon', false)),
      at(5, 'blackHole', false),
      ...[3, 4].map((i) => at(i, 'blueMoon', true)),
      at(5, 'blackHole', true),
      ...[6, 7].map((i) => at(i, 'orangeStar', true)),
    ];
    expect(missionsOf(table, 'aw2', 'campaign', true).map((m) => m.index)).toEqual([6, 7, 3, 4, 5]);
    expect(missionsOf(table, 'aw2', 'campaign', false).map((m) => m.index)).toEqual([1, 2, 3, 4, 5]);
  });

  it('opens on the series list, the cursor on the series last played (else the first)', () => {
    expect(openingOn(list, { game: 'aw2', group: 'warRoom', hard: false })).toEqual({ game: 'aw2', group: 'warRoom', hard: false, cursor: 1 });
    expect(openingOn(list, { game: 'aw2', group: 'campaign', hard: true })).toMatchObject({ group: 'campaign', hard: true, cursor: 0 });
    expect(openingOn(list, null)).toEqual({ game: 'aw1', group: 'training', hard: false, cursor: 0 });
    // A game whose ROM was removed since is forgotten.
    expect(openingOn([mission('aw2', 'campaign', 1)], { game: 'aw1', group: 'training', hard: false })).toMatchObject({ game: 'aw2', cursor: 0 });
    expect(openingOn([], null)).toEqual({ game: null, group: 'campaign', hard: false, cursor: 0 });
  });
});

describe('setup draft', () => {
  it('starts with the map COs or defaults, the computer on the other armies', () => {
    const d = draftFor('island', island);
    expect(d.base).toBe(island.rules.base);
    expect(d.ai).toEqual([false, true]);
    expect(d.cos.every((c) => c === null || coChoices(d.base).includes(c))).toBe(true);
    expect(setupRows(d).map((r) => r.kind)).toEqual(['who', 'co', 'tag', 'who', 'level', 'co', 'tag']);
    // The first page: the difficulty, the CO of a player free to choose it, the way to the custom page.
    expect(missionRows(d, [])).toEqual([{ kind: 'difficulty', player: 1 }, { kind: 'custom', player: 0 }]);
    expect(missionRows(d, [0]).map((r) => r.kind)).toEqual(['difficulty', 'myCo', 'myTag', 'custom']);
    expect(missionRows(d, [1]).map((r) => r.kind)).toEqual(['difficulty', 'custom']);
  });

  it('never defaults an opponent to a human, whatever the map file says', () => {
    // A map saved with every army human (an editor map set for friends, a community map).
    const map: MapDef = { ...island, players: [...island.players, { army: 'yellowComet' }].map((p) => ({ ...p, ai: false })) };
    expect(draftFor('my:x', map).ai).toEqual([false, true, true]);
    // The allies the player commands in the original mission stay the player's (the AW2 and DS campaigns).
    const allied: MapDef = { ...map, players: map.players.map((p, k) => ({ ...p, team: k < 2 ? 0 : 1 })) };
    expect(draftFor('aw2:149', allied, { base: 'aw2', humans: [1] })).toMatchObject({ base: 'aw2', ai: [false, false, true] });
    // A seat still switches to a human for a game between friends.
    expect(stepRow(draftFor('my:x', map), { kind: 'who', player: 2 }, 1).ai).toEqual([false, true, false]);
  });

  it('sets up five armies: a row each, and Sturm for Black Hole when the map names no CO', () => {
    const army = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole'] as const;
    const map: MapDef = { ...island, players: army.map((a) => ({ army: a })) };
    const d = draftFor('my:five', map, { base: 'aw2' });
    expect(d.ai).toEqual([false, true, true, true, true]);
    expect(d.cos).toEqual(['aw2:andy', 'aw2:olaf', 'aw2:eagle', 'aw2:kanbei', 'aw2:sturm']);
    expect(setupRows(d).filter((r) => r.kind === 'who')).toHaveLength(5);
  });

  it('walks the values with wrapping', () => {
    let d = draftFor('island', island, { levels: ['hard', 'normal'] });
    expect(d.aiLevel).toEqual(['hard', 'normal']);
    d = stepRow(d, { kind: 'who', player: 0 }, 1);
    expect(d.ai).toEqual([true, true]);
    expect(setupRows(d).filter((r) => r.kind === 'level')).toHaveLength(2);
    d = stepRow(d, { kind: 'level', player: 1 }, -1);
    expect(d.aiLevel[1]).toBe('easy');
    const co = { kind: 'co', player: 0 } as const;
    expect(rowChoices(d, co)[0]).toBe('');
    d = stepRow(stepRow(d, co, 1), co, -1);
    expect(rowValue(d, co)).toBe(d.cos[0] ?? '');
    expect(gameSetup(d, 5)).toMatchObject({ mapId: 'island', base: island.rules.base, seed: 5, ai: [true, true] });
  });

  it('offers the player’s own CO among the mission’s game’s only, the partner none or a Dual Strike one', () => {
    const d = draftFor('aw2:1', island, { base: 'aw2' });
    const mine = { kind: 'myCo', player: 0 } as const;
    expect(rowChoices(d, mine).every((c) => c.startsWith('aw2:'))).toBe(true);
    expect(rowChoices(d, { kind: 'co', player: 0 })).toContain('');
    // A CO the custom page took from another game: either arrow leads back into the list.
    const foreign = { ...d, cos: ['aw1:max', null] };
    expect(stepRow(foreign, mine, 1).cos[0]).toBe(rowChoices(d, mine)[0]);
    expect(stepRow(foreign, mine, -1).cos[0]).toBe(rowChoices(d, mine).at(-1));
  });

  it('sets the difficulty of every computer army that plays from the first page', () => {
    const three: MapDef = { ...island, players: [...island.players, { army: 'yellowComet' }] };
    let d = draftFor('aw2:1', three, { base: 'aw2', levels: ['normal', 'easy', 'normal'] });
    expect(missionRows(d, [])[0]).toEqual({ kind: 'difficulty', player: 1 });
    expect(rowValue(d, { kind: 'difficulty', player: 1 })).toBe('easy');
    d = stepRow(d, { kind: 'difficulty', player: 1 }, 1);
    expect(d.aiLevel).toEqual(['normal', 'normal', 'normal']);
    // The tag partner is a Dual Strike line only.
    expect(setupRows(d).some((r) => r.kind === 'tag')).toBe(false);
    expect(setupRows({ ...d, base: 'awds' }).filter((r) => r.kind === 'tag')).toHaveLength(3);
  });

  it('picks the COs of the base game', () => {
    const d = draftFor('island', island, { base: 'aw1' });
    expect(d.cos.every((c) => c === null || c.startsWith('aw1:'))).toBe(true);
  });

  it('never changes the map', () => {
    const map: MapDef = island;
    const d = stepRow(draftFor('island', map), { kind: 'tag', player: 1 }, 1);
    expect(d.map).toBe(map);
    expect(d.tagCos[1]).toMatch(/^awds:/);
  });
});

describe('console list and pick screens', () => {
  it('scrolls as little as possible, with a row of context', () => {
    const row = 38.4; // a phone's scale is rarely whole: no rounding may creep in
    const view = row * 5;
    const reveal = (i: number, scroll: number) => scrollToReveal(i * row, (i + 1) * row, scroll, view, row);
    expect(reveal(0, 0)).toBe(0);
    expect(reveal(3, 0)).toBe(0);
    expect(reveal(4, 0)).toBeCloseTo(row, 6);
    expect(reveal(29, 0)).toBeCloseTo(26 * row, 6);
    expect(reveal(5, 3 * row)).toBeCloseTo(3 * row, 6);
    expect(reveal(3, 3 * row)).toBeCloseTo(2 * row, 6);
    expect(reveal(0, 15 * row)).toBe(0);
    expect(scrollToReveal(0, 40, 0, 60, 40)).toBe(0); // short view: no context margin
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

  it('leaves a preview with a podium at least 120 logical pixels inside on a desktop, the others as they were', () => {
    for (const [w, h, short] of [
      [1280, 800, SHORT_SIDE.gba],
      [1920, 1080, SHORT_SIDE.gba],
      [1280, 800, SHORT_SIDE.nds],
      [1920, 1080, SHORT_SIDE.nds],
    ] as const) {
      const fit = fitScreen(w, h, 1, short);
      const l = pickLayout(fit, none, PODIUM_LIST_SHARE);
      // The window's frame takes 8 on each side.
      expect(l.preview.w - 16, `${w}x${h}`).toBeGreaterThanOrEqual(120);
      expect(l.list.w % 8).toBe(0);
      expect(l.list.w).toBeGreaterThanOrEqual(104);
    }
    // The other screens keep the least list width they had.
    expect(pickLayout(fitScreen(1280, 800, 1, SHORT_SIDE.gba), none).list.w).toBe(128);
    expect(pickLayout(fitScreen(240, 160, 1, SHORT_SIDE.gba), none).list.w).toBe(120);
  });

  it('leaves the room to the list upright when the preview is a few lines of help (options)', () => {
    const fit = fitScreen(393, 852, 3, SHORT_SIDE.gba);
    const map = pickLayout(fit, none);
    const help = pickLayout(fit, none, 0.66, 80);
    expect(help.preview.h).toBe(80);
    expect(help.list.h).toBeGreaterThan(map.list.h + 3 * 16 - 1);
    expect(help.list.y).toBe(help.preview.y + help.preview.h + 2);
  });

  it("puts a screen's own box between the preview and the list upright, across both when wide", () => {
    for (const [w, h, dpr] of [
      [390, 844, 3],
      [844, 390, 2],
      [1280, 800, 1],
    ] as const) {
      const fit = fitScreen(w, h, dpr, SHORT_SIDE.gba);
      const headH = filtersHeight(isTall(fit));
      const l = pickLayout(fit, none, 0.54, 144, headH);
      const head = l.head;
      if (!head) throw new Error('no head box');
      expect(head.h).toBe(headH);
      expect((l.list.h - 32) % 16).toBe(0);
      expect(l.list.h).toBeGreaterThanOrEqual(32 + 3 * 16);
      expect(l.list.y).toBe(head.y + head.h + 2);
      expect(l.list.y + l.list.h).toBeLessThanOrEqual(fit.h - l.plate);
      if (l.tall) expect(head.y).toBe(l.preview.y + l.preview.h + 2);
      else {
        expect(head.w).toBe(l.list.w + 2 + l.preview.w);
        expect(l.preview.y).toBe(l.list.y);
      }
    }
    expect(pickLayout(fitScreen(390, 844, 3, SHORT_SIDE.gba), none).head).toBeNull();
  });

  it('sizes the minimap on whole pixels per tile', () => {
    expect(minimapTile({ width: 30, height: 20 }, { w: 120, h: 90 })).toBe(4);
    expect(minimapTile({ width: 50, height: 50 }, { w: 40, h: 40 })).toBe(1);
    expect(minimapTile({ width: 5, height: 5 }, { w: 200, h: 200 })).toBe(6);
  });
});

describe('title map', () => {
  it("picks any loaded game's missions, without the hard campaign's copies nor the player's Design Room maps", () => {
    // A map of its own for each mission, to tell which one was picked.
    const list = [mission('aw1', 'campaign', 1), mission('aw1', 'campaign', 2, true), mission('aw1', 'design', 3), mission('aw2', 'warRoom', 4), mission('awds', 'versus', 5)].map((m) => ({ ...m, map: { ...m.map } }));
    const picked = new Set([0, 0.2, 0.4, 0.6, 0.8, 0.99].map((r) => list.find((m) => m.map === pickTitleMap(list, () => r))?.id));
    expect(picked).toEqual(new Set(['aw1:1', 'aw2:4', 'awds:5']));
    expect(pickTitleMap([], () => 0.5)).toBeNull();
  });

  it('lays the map out as a 3 x 3 mosaic whose middle copy is one seamless period', () => {
    const map: MapDef = {
      ...island,
      width: 3,
      height: 2,
      tiles: [{ terrain: 'city', owner: 0 }, { terrain: 'sea' }, { terrain: 'mountain' }, { terrain: 'road' }, { terrain: 'wood' }, { terrain: 'structure' }],
      units: [{ type: 'infantry', owner: 1, x: 2, y: 1 }],
      structures: [{ type: 'blackCannon', x: 2, y: 1, facing: 'down' }],
    };
    const m = mosaicMap(map);
    expect([m.width, m.height]).toEqual([9, 6]);
    // Every tile is the map's tile at the same place in its copy: each edge meets the opposite edge.
    for (let y = 0; y < 6; y++) for (let x = 0; x < 9; x++) expect(m.tiles[y * 9 + x]).toBe(map.tiles[(y % 2) * 3 + (x % 3)]);
    // The units only once, in the middle copy that is kept; the structures in every copy, as their drawings reach into the next one.
    expect(m.units).toEqual([{ type: 'infantry', owner: 1, x: 5, y: 3 }]);
    expect(m.structures?.map((s) => [s.x, s.y])).toEqual([0, 1, 2].flatMap((cy) => [0, 1, 2].map((cx) => [2 + cx * 3, 1 + cy * 2])));
    expect(m.players).toBe(map.players);
  });
});

describe('who plays', () => {
  it('gives every army but the first to the computer when a map is picked, whatever the map says', () => {
    const map = { players: [{ army: 'orangeStar', ai: true }, { army: 'blueMoon', ai: false }, { army: 'yellowComet' }] };
    expect(computerArmies(map)).toEqual([false, true, true]);
    // A mission where the player commands an allied army too (AW1's The Final Battle!).
    expect(computerArmies({ players: map.players.map((p, k) => ({ ...p, team: k < 2 ? 0 : 1 })) }, [1])).toEqual([false, false, true]);
    // An enemy army handed to the player in the original game stays the computer's (AW1's first Field Training).
    expect(computerArmies(map, [1])).toEqual([false, true, true]);
    // The editor's test games follow the map, with the same default where it says nothing.
    expect(mapArmies(map)).toEqual([true, false, true]);
  });
});

describe('the enemy of AW1\'s first Field Training', () => {
  // The original hands Blue Moon to the player's controller (Troop Orders, Terrain Intel, Base Capture), yet
  // Nell's lines expect an enemy that fights back: the computer plays it, at the mission's difficulty.
  const draft = draftFor('aw1:115', island, { base: 'aw1', humans: [1] });

  it('is a computer army with a level, which a human can still take', () => {
    expect(draft.ai).toEqual([false, true]);
    // AW1 has no tag battles: no partner line.
    expect(setupRows(draft).map((r) => r.kind)).toEqual(['who', 'co', 'who', 'level', 'co']);
    expect(missionRows(draft, []).map((r) => r.kind)).toEqual(['difficulty', 'fixBugs', 'custom']);
    const who = { kind: 'who', player: 1 } as const;
    expect(rowChoices(draft, who)).toEqual(['human', 'computer']);
    expect(gameSetup(draft, 3)).not.toHaveProperty('passive');
  });

  it('plays its turns, also in a game saved when it only ended them', () => {
    // A setup saved before version 0.1.1 still carries `passive`, which is now ignored.
    for (const setup of [gameSetup(draft, 3), { ...gameSetup(draft, 3), passive: [false, true] }]) {
      const ctrl = new Controller(new Session(setup));
      ctrl.endTurn(true);
      expect(ctrl.mode.kind).toBe('ai');
    }
  });
});

describe('a new game while another is in progress', () => {
  const saved = (log: SavedGame['log']): SavedGame => ({ setup: { mapId: 'island', map: island, base: 'awds', cos: [null, null], seed: 1 }, log, startedAt: 0 });
  const end = { type: 'endTurn' } as const;

  it('names the game behind Continue: its map, its day, whether a ranked attempt goes with it', () => {
    const notRun = () => false;
    expect(inProgressOf(null, notRun)).toBeNull();
    expect(inProgressOf(saved([]), notRun)).toEqual({ name: island.name, day: 1, ranked: false });
    expect(inProgressOf(saved([end, end, end]), notRun)).toEqual({ name: island.name, day: 2, ranked: false });
    // A mission game with its leaderboard ticket, or a ranked game on a community map.
    expect(inProgressOf(saved([]), () => true)?.ranked).toBe(true);
    const ticket = { runId: 'r', mapId: 'm', version: 1, seed: 1, level: 'normal' as const, aiRevision: 1 };
    expect(inProgressOf({ ...saved([]), ranked: { ticket, startedAt: 0 } }, notRun)?.ranked).toBe(true);
    // A save that no longer replays: Continue cannot open it, there is nothing to ask about.
    expect(inProgressOf(saved([{ type: 'move', unit: 999, path: [[0, 0]], then: { type: 'wait' } }]), notRun)).toBeNull();
  });

  it('asks in the bar of the setup window, the answers after the question', () => {
    setLanguage('fr');
    try {
      expect(replaceQuestion({ name: 'Cleanup', day: 4, ranked: false })).toBe('Une partie est en cours : Cleanup, jour 4. La remplacer ?');
      expect(replaceQuestion({ name: '', day: 1, ranked: true })).toBe(`Une partie est en cours : ${t('editor.untitled')}, jour 1. La remplacer ? Sa tentative classée sera perdue.`);
      const bar = sheetBarHtml([{ action: 'replace', item: 3 }, { action: 'keep', item: 4 }], 'Q <b>');
      expect(bar).toBe(
        `<p class="ew-ask" role="alert">Q ${esc('<b>')}</p><button class="ew-cmd primary" data-cmd="replace" data-item="3">Oui, commencer</button><button class="ew-cmd" data-cmd="keep" data-item="4">Non</button>`,
      );
      expect(sheetBarHtml([{ action: 'play', item: 2 }], null)).toBe(`<button class="ew-cmd primary" data-cmd="play" data-item="2">${t('home.play')}</button>`);
    } finally {
      setLanguage('en');
    }
  });
});

describe('the fixed-bugs variant of the setup', () => {
  const draft = draftFor('aw2:1', island, { base: 'aw2' });

  it('is offered on AW1 and AW2 rules with a computer army only, on the first page', () => {
    const offered = (d: typeof draft) => missionRows(d, []).some((r) => r.kind === 'fixBugs');
    expect(canFixBugs(draft)).toBe(true);
    expect(offered(draft)).toBe(true);
    expect(setupRows(draft).some((r) => r.kind === 'fixBugs')).toBe(false);
    expect(canFixBugs({ ...draft, base: 'awds' })).toBe(false);
    expect(offered({ ...draft, base: 'awds' })).toBe(false);
    expect(canFixBugs({ ...draft, ai: [false, false] })).toBe(false);
  });

  it('reaches the setup only when asked, and only where offered', () => {
    expect(gameSetup(draft, 1)).not.toHaveProperty('fixBugs');
    const fixed = stepRow(draft, bugFixRows(draft)[0]!, 1);
    expect(gameSetup(fixed, 1).fixBugs).toEqual(['scoreWrap']);
    expect(gameSetup({ ...draft, fixBugs: ['neutralCap', 'soldierFire', 'neutralCap'] }, 1).fixBugs).toEqual(['neutralCap']);
    expect(gameSetup({ ...fixed, base: 'awds' }, 1)).not.toHaveProperty('fixBugs');
    expect(gameSetup({ ...fixed, ai: [false, false] }, 1)).not.toHaveProperty('fixBugs');
  });
});

describe('the luck lock option of the setup', () => {
  const locked: MapDef = { ...island, luckLock: { day: 1, player: 0 } };
  const draft = draftFor('aw2:1', locked, { base: 'aw2' });
  const row = { kind: 'luckLock', player: 0 } as const;

  it('is offered for a map with a lock under AW1 or AW2 rules, with or without a computer, on the custom page only', () => {
    expect(setupRows(draft)).toContainEqual(row);
    expect(missionRows(draft, []).some((r) => r.kind === 'luckLock')).toBe(false);
    expect(setupRows({ ...draft, ai: [false, false] })).toContainEqual(row);
    expect(setupRows({ ...draft, base: 'awds' }).some((r) => r.kind === 'luckLock')).toBe(false);
    expect(setupRows(draftFor('aw2:1', island, { base: 'aw2' })).some((r) => r.kind === 'luckLock')).toBe(false);
  });

  it('is on by default, and reaches the setup only when switched off where offered', () => {
    expect(rowChoices(draft, row)).toEqual(['off', 'on']);
    expect(rowValue(draft, row)).toBe('on');
    expect(gameSetup(draft, 1)).not.toHaveProperty('luckLockOff');
    const off = stepRow(draft, row, 1);
    expect(rowValue(off, row)).toBe('off');
    expect(gameSetup(off, 1)).toMatchObject({ luckLockOff: true });
    expect(gameSetup(off, 1)).not.toHaveProperty('fixBugs');
    expect(gameSetup({ ...off, base: 'awds' }, 1)).not.toHaveProperty('luckLockOff');
    expect(gameSetup({ ...off, map: island }, 1)).not.toHaveProperty('luckLockOff');
    expect(rowValue(stepRow(off, row, 1), row)).toBe('on');
  });

  it('is said in the rules of the game when off', () => {
    const { rules, exact } = rulesFor(locked, 'aw2');
    const note = esc(t('rules.luckLockOff'));
    expect(rulesSheetHtml('', rules, exact, { luckLockOff: true })).toContain(note);
    expect(rulesSheetHtml('', rules, exact, { fixBugs: true })).not.toContain(note);
  });
});
