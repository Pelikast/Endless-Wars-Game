import { describe, expect, it, vi } from 'vitest';
import type { RomMission } from '@awm/rom';
import { watchUpdates, type WorkerContainer } from '../src/app/updates.js';
import { nextMission, nextMissionSetup, playedLevel } from '../src/game/next-mission.js';
import { gameSetup, draftFor } from '../src/game/setup-draft.js';
import { setLanguage } from '../src/i18n/index.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { bannerFor, type BannerState } from '../src/ui/menu-banner.js';
import { gameEndHtml, type GameEnd } from '../src/ui/mission-result.js';

// The windows' pixel frames are drawn on a canvas: no DOM here, and the buttons are what is tested.
vi.mock('../src/ui/game/scale.js', () => ({ gameStyle: () => '' }));

const island = DEMO_MAPS.island;
const mission = (index: number, extra: Partial<RomMission> = {}): RomMission => ({
  id: `aw2:${index}${extra.hard ? ':hard' : ''}`,
  game: 'aw2',
  group: 'campaign',
  index,
  name: `M${index}`,
  hard: false,
  map: island,
  coChoice: [],
  structures: [],
  issues: [],
  playable: true,
  ...extra,
});

describe('next mission', () => {
  const list = [
    mission(5),
    mission(1),
    mission(1, { hard: true }),
    mission(3, { playable: false }),
    mission(2),
    mission(2, { hard: true }),
    mission(9, { group: 'warRoom' }),
  ];

  it('is the following playable mission of the same series and difficulty switch', () => {
    expect(nextMission(list, 'aw2:1')?.id).toBe('aw2:2');
    // Missions the engine cannot finish are passed over.
    expect(nextMission(list, 'aw2:2')?.id).toBe('aw2:5');
    expect(nextMission(list, 'aw2:1:hard')?.id).toBe('aw2:2:hard');
    // The last of its series, and maps that are no mission, have none.
    expect(nextMission(list, 'aw2:5')).toBeNull();
    expect(nextMission(list, 'aw2:9')).toBeNull();
    expect(nextMission(list, 'demo:island')).toBeNull();
  });

  it('starts at the difficulty the player just won at, set up as the campaign screen does', () => {
    const played = gameSetup(draftFor('aw2:1', island, { base: 'aw2', levels: island.players.map(() => 'hard') }), 1);
    expect(playedLevel(played)).toBe('hard');
    const next = nextMissionSetup(list, played, 42);
    const fresh = gameSetup(draftFor('aw2:2', island, { base: 'aw2', levels: island.players.map(() => 'hard') }), 42);
    expect(next).toEqual(fresh);
    expect(nextMissionSetup(list, { ...played, mapId: 'aw2:5' }, 42)).toBeNull();
    // The game's fixes carry over, those of an earlier version's `true` spelled out.
    expect(nextMissionSetup(list, { ...played, fixBugs: ['neutralCap'] }, 42)).toMatchObject({ fixBugs: ['neutralCap'] });
    expect(nextMissionSetup(list, { ...played, fixBugs: true }, 42)).toMatchObject({ fixBugs: ['scoreWrap', 'phantomCargo'] });
    // So does the luck lock switched off, where the next mission has one.
    const locked = list.map((m) => ({ ...m, map: { ...island, luckLock: { day: 1, player: 0 } } }));
    expect(nextMissionSetup(locked, { ...played, luckLockOff: true }, 42)).toMatchObject({ luckLockOff: true });
    expect(nextMissionSetup(locked, played, 42)).not.toHaveProperty('luckLockOff');
    // No computer army: the default difficulty.
    expect(playedLevel({ ...played, ai: island.players.map(() => false) })).toBe('normal');
  });
});

describe('result buttons', () => {
  setLanguage('en');
  const end: GameEnd = { title: 'Victory!', winner: null, color: '#f00', days: 3, challenge: null, mission: null, status: null, lost: false, next: false, again: true, invite: null };
  const buttons = (e: GameEnd) => [...gameEndHtml(e).matchAll(/data-cmd="(\w+)">([^<]*)</g)].map((m) => `${m[1]}:${m[2]}`);
  const primary = (e: GameEnd) => /class="ew-btn primary" data-cmd="(\w+)"/.exec(gameEndHtml(e))?.[1];

  it('offers the next mission first after a won mission of a series, Try again first after a defeat', () => {
    expect(buttons(end)).toEqual(['replay:Play again', 'quit:Back to menu']);
    expect(primary(end)).toBe('replay');
    expect(buttons({ ...end, next: true })).toEqual(['next:Next mission', 'replay:Play again', 'quit:Back to menu']);
    expect(primary({ ...end, next: true })).toBe('next');
    expect(buttons({ ...end, lost: true })).toEqual(['replay:Try again', 'quit:Back to menu']);
    expect(primary({ ...end, lost: true })).toBe('replay');
  });

  it('offers only Back to menu at the end of an online battle', () => {
    expect(buttons({ ...end, again: false })).toEqual(['quit:Back to menu']);
    expect(primary({ ...end, again: false })).toBe('quit');
  });
});

describe('menu banner', () => {
  const tab: BannerState = { updateReady: false, imported: true, touch: true, standalone: false, installDismissed: false };

  it('hints at the home screen once games are imported, in a touch browser tab, until closed', () => {
    expect(bannerFor(tab)).toBe('install');
    expect(bannerFor({ ...tab, standalone: true })).toBeNull();
    expect(bannerFor({ ...tab, installDismissed: true })).toBeNull();
    expect(bannerFor({ ...tab, touch: false })).toBeNull();
    expect(bannerFor({ ...tab, imported: false })).toBeNull();
  });

  it('says a new version is ready before anything else', () => {
    expect(bannerFor({ ...tab, updateReady: true })).toBe('update');
    expect(bannerFor({ ...tab, updateReady: true, standalone: true, touch: false })).toBe('update');
  });
});

describe('updates', () => {
  /** A stand-in for navigator.serviceWorker: `change()` is a new worker taking the page over. */
  const container = (controlled: boolean) => {
    const listeners: (() => void)[] = [];
    const sw: WorkerContainer = {
      controller: controlled ? {} : null,
      addEventListener: (_type, f) => void listeners.push(f),
    };
    return { sw, change: () => listeners.forEach((f) => f()) };
  };

  it('tells a new version from the first worker of a first visit', () => {
    let ready = 0;
    const first = container(false);
    watchUpdates(first.sw, () => ready++);
    first.change();
    expect(ready).toBe(0);
    // A deployment later in the same visit is an update.
    first.change();
    expect(ready).toBe(1);
    const later = container(true);
    watchUpdates(later.sw, () => ready++);
    later.change();
    expect(ready).toBe(2);
  });
});
