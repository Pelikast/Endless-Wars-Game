import { describe, expect, it, vi } from 'vitest';
import type { MapSummary, PublishedMap } from '@awm/online';
import type { RomMission } from '@awm/rom';
import { setLanguage } from '../src/i18n/index.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { chooseMap, newDraft, type BattleMap } from '../src/ui/online/battle-windows.js';
import { chooserTabs, MapChooser, type ChooserHooks, type ChooserSources } from '../src/ui/online/map-chooser.js';

/** The map chooser's pure parts: its tabs, a ROM game's series then maps, what a choice or Back does to the draft. */

setLanguage('en');

const own: BattleMap = { label: 'Mine', map: { ...DEMO_MAPS.river, fog: true } };
const demo: BattleMap = { label: 'Island', map: DEMO_MAPS.island };
const mission = (index: number, extra: Partial<RomMission> = {}): RomMission => ({
  id: `aw2:${index}${extra.hard ? ':hard' : ''}`,
  game: 'aw2',
  group: 'campaign',
  index,
  name: `M${index}`,
  hard: false,
  map: DEMO_MAPS.island,
  coChoice: [],
  structures: [],
  issues: [],
  playable: true,
  ...extra,
});
const summary = { id: 'c1', name: 'Shared', players: 2, owner: null } as unknown as MapSummary;
const published = { ...summary, map: DEMO_MAPS.river } as unknown as PublishedMap;

function setup(over: Partial<ChooserSources> = {}, start?: string) {
  const hooks = { sound: vi.fn(), armyColor: () => 0, choose: vi.fn(), cancel: vi.fn(), redraw: vi.fn() } satisfies ChooserHooks;
  const src: ChooserSources = {
    own: [own],
    demo: [demo],
    missions: [mission(1), mission(2), mission(3, { playable: false }), mission(1, { group: 'training' }), mission(4, { hard: true }), mission(5)],
    community: () => Promise.resolve([summary]),
    fetch: () => Promise.resolve(published),
    ...over,
  };
  return { chooser: new MapChooser(src, hooks, start), hooks };
}

describe('map chooser', () => {
  it('has a tab per imported game, then the maps of the device, the demos and the community', () => {
    expect(chooserTabs([]).map((x) => x.id)).toEqual(['own', 'demo', 'community']);
    expect(chooserTabs(['aw1', 'awds']).map((x) => x.id)).toEqual(['aw1', 'awds', 'own', 'demo', 'community']);
    expect(setup().chooser.tabs().tabs.map((x) => x.id)).toEqual(['aw2', 'own', 'demo', 'community']);
  });

  it('opens on the player’s maps, or the demos without any', () => {
    expect(setup().chooser.tabs().current).toBe('own');
    expect(setup({ own: [] }).chooser.tabs().current).toBe('demo');
    expect(setup({}, 'aw2').chooser.tabs().current).toBe('aw2');
  });

  it('lists a game’s series, then the maps of the series, Back going up one level', () => {
    const { chooser, hooks } = setup({}, 'aw2');
    expect(chooser.rows()).toHaveLength(2);
    chooser.open(0);
    expect(hooks.redraw).toHaveBeenLastCalledWith(0);
    // Normal campaign: M1, M2, M3 (the hard version is a switch), M5.
    expect(chooser.rows()).toHaveLength(4);
    expect(chooser.hints()).toContain('change');
    chooser.back();
    expect(hooks.cancel).not.toHaveBeenCalled();
    expect(chooser.rows()).toHaveLength(2);
    chooser.back();
    expect(hooks.cancel).toHaveBeenCalledTimes(1);
  });

  it('chooses a ROM mission with its identity, never an unplayable one', () => {
    const { chooser, hooks } = setup({}, 'aw2');
    chooser.open(0);
    chooser.open(2);
    expect(hooks.choose).not.toHaveBeenCalled();
    chooser.open(1);
    expect(hooks.choose).toHaveBeenCalledWith({ label: 'M2', map: DEMO_MAPS.island, rom: { missionId: 'aw2:2', game: 'aw2' } });
  });

  it('switches the hard campaign with ← → and keeps the arrows for the tabs elsewhere', () => {
    const { chooser } = setup({}, 'aw2');
    expect(chooser.side(0)).toBe(false);
    chooser.open(0);
    expect(chooser.side(0)).toBe(true);
    expect(chooser.rows()).toHaveLength(1);
    expect(setup().chooser.side(0)).toBe(false);
  });

  it('chooses one of the device’s maps, and a published map with its id', async () => {
    const { chooser, hooks } = setup();
    chooser.open(0);
    expect(hooks.choose).toHaveBeenCalledWith(own);
    chooser.pickTab('community');
    await vi.waitFor(() => expect(chooser.rows()[0]?.html).toContain('Shared'));
    chooser.open(0);
    await vi.waitFor(() => expect(hooks.choose).toHaveBeenLastCalledWith({ label: 'Shared', map: DEMO_MAPS.river, mapId: 'c1' }));
  });

  it('says why the community list is empty when it cannot be read', async () => {
    const { chooser } = setup({ community: () => Promise.reject(new Error('down')) });
    chooser.pickTab('community');
    await vi.waitFor(() => expect(chooser.rows()[0]?.cls).toBe('off'));
    chooser.open(0);
  });

  it('puts a chosen map in the draft with its own fog and the CO reset; Back leaves the draft as it was', () => {
    const draft = { ...newDraft(demo), co: 'andy' };
    expect(chooseMap(draft, own)).toMatchObject({ map: own, fog: true, co: '' });
    const { chooser, hooks } = setup();
    chooser.back();
    expect(hooks.cancel).toHaveBeenCalled();
    expect(hooks.choose).not.toHaveBeenCalled();
    expect(draft).toMatchObject({ map: demo, co: 'andy' });
  });
});
