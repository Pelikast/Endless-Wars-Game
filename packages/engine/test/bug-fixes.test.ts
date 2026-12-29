import { describe, expect, it } from 'vitest';
import {
  bugFixesFit,
  bugFixesOf,
  bugFixesOfGroup,
  bugFixGroupsOf,
  bugFixGroupState,
  enabledBugFixes,
  fixesBug,
  isBugFixes,
  normaliseBugFixes,
  readBugFixes,
  setBugFixes,
  toggleBugFixGroup,
  type BugFixes,
} from '../src/index.js';

const ALL = [
  'soldierFire', 'scoreWrap', 'phantomCargo', 'landerCount', 'joinGuard', 'neutralCap', 'sectorGrid', 'hqLimit', 'loadedByMap',
  'transportTarget', 'threatEdge', 'deadRiders', 'servedRider', 'dropClaim', 'ferriedTypes', 'dropColumn', 'supplyAmmo', 'travelLimit', 'ownPort',
] as const;

describe('the original games’ bugs fixed one by one', () => {
  it('lists each game’s bugs in a fixed order (stored for ever)', () => {
    expect(bugFixesOf('aw1')).toEqual([...ALL]);
    expect(bugFixesOf('aw2')).toEqual(['scoreWrap', 'phantomCargo', 'neutralCap']);
    expect(bugFixesOf('awds')).toEqual([]);
  });

  it('switches on only the fix asked for', () => {
    for (const on of ALL) {
      for (const id of ALL) expect(fixesBug({ fixBugs: [on] }, id)).toBe(on === id);
    }
    for (const id of ALL) expect(fixesBug({}, id) || fixesBug({ fixBugs: [] }, id)).toBe(false);
  });

  it('reads the `true` of earlier versions as the first five fixes, never a later one', () => {
    expect(ALL.filter((id) => fixesBug({ fixBugs: true }, id))).toEqual(ALL.slice(0, 5));
    expect(enabledBugFixes(true, 'aw1')).toEqual(ALL.slice(0, 5));
    expect(enabledBugFixes(true, 'aw2')).toEqual(['scoreWrap', 'phantomCargo']);
  });

  it('keeps a list in the table’s order, each id once, of the game only, and none as absent', () => {
    const messy: BugFixes = ['neutralCap', 'scoreWrap', 'neutralCap', 'joinGuard'];
    expect(normaliseBugFixes(messy)).toEqual(['scoreWrap', 'joinGuard', 'neutralCap']);
    expect(normaliseBugFixes(messy, 'aw2')).toEqual(['scoreWrap', 'neutralCap']);
    expect(normaliseBugFixes(['joinGuard'], 'aw2')).toBeUndefined();
    expect(normaliseBugFixes([])).toBeUndefined();
    expect(normaliseBugFixes(undefined)).toBeUndefined();
    expect(normaliseBugFixes(true, 'aw2')).toBe(true);
  });

  it('tells a list with another game’s fix, or an unknown one', () => {
    expect(bugFixesFit(['scoreWrap'], 'aw2')).toBe(true);
    expect(bugFixesFit(['soldierFire'], 'aw2')).toBe(false);
    expect(bugFixesFit(['scoreWrap'], 'awds')).toBe(false);
    expect(bugFixesFit(['nothing'] as never)).toBe(false);
    expect(bugFixesFit(true, 'aw2')).toBe(true);
    expect(bugFixesFit(undefined, 'awds')).toBe(true);
  });

  it('reads stored values, anything else as none', () => {
    expect(readBugFixes(true)).toBe(true);
    expect(readBugFixes(['neutralCap', 'soldierFire'])).toEqual(['soldierFire', 'neutralCap']);
    for (const v of [false, undefined, null, 'soldierFire', 1, {}, [], ['nothing'], [1], Array(ALL.length + 1).fill('scoreWrap')]) expect(readBugFixes(v)).toBeUndefined();
    expect(isBugFixes([])).toBe(true);
  });

  it('puts the fixes on a state, and leaves no field without any', () => {
    const state: { fixBugs?: BugFixes } = {};
    setBugFixes(state, ['neutralCap', 'soldierFire'], 'aw2');
    expect(state.fixBugs).toEqual(['neutralCap']);
    setBugFixes(state, ['soldierFire'], 'aw2');
    expect('fixBugs' in state).toBe(false);
  });
});

describe('the groups the fixes are switched by', () => {
  it('sorts every fix of AW1 in one of five groups, in the screen’s order', () => {
    expect(bugFixGroupsOf('aw1').map((g) => [g, bugFixesOfGroup(g, 'aw1')])).toEqual([
      ['attacks', ['soldierFire', 'scoreWrap', 'transportTarget', 'threatEdge']],
      ['ghosts', ['phantomCargo', 'deadRiders', 'servedRider']],
      ['landings', ['landerCount', 'hqLimit', 'loadedByMap', 'dropClaim', 'ferriedTypes', 'dropColumn']],
      ['moves', ['sectorGrid', 'supplyAmmo', 'travelLimit', 'ownPort']],
      ['army', ['joinGuard', 'neutralCap']],
    ]);
  });

  it('keeps for other rules the groups that have a bug there', () => {
    expect(bugFixGroupsOf('aw2')).toEqual(['attacks', 'ghosts', 'army']);
    expect(bugFixGroupsOf('aw2').flatMap((g) => bugFixesOfGroup(g, 'aw2'))).toEqual(bugFixesOf('aw2'));
    expect(bugFixGroupsOf('awds')).toEqual([]);
  });

  it('tells a group off, on, or partly on as choices saved before the groups may be', () => {
    expect(bugFixGroupState(undefined, 'army', 'aw1')).toBe('off');
    expect(bugFixGroupState(['neutralCap'], 'army', 'aw1')).toBe('partial');
    expect(bugFixGroupState(['joinGuard', 'neutralCap'], 'army', 'aw1')).toBe('on');
    // AW2's army group is the neutral properties alone.
    expect(bugFixGroupState(['neutralCap'], 'army', 'aw2')).toBe('on');
    expect(bugFixGroupState(true, 'attacks', 'aw1')).toBe('partial');
    expect(bugFixGroupState(true, 'moves', 'aw1')).toBe('off');
    expect(bugFixGroupState(true, 'ghosts', 'aw2')).toBe('on');
  });

  it('switches a group over: all of the rules’ fixes on from off or partial, all off from on', () => {
    const on = toggleBugFixGroup(['neutralCap', 'sectorGrid'], 'army', 'aw1');
    expect(on).toEqual(['joinGuard', 'neutralCap', 'sectorGrid']);
    expect(toggleBugFixGroup(on, 'army', 'aw1')).toEqual(['sectorGrid']);
    // Another game's fix outside the rules of this one stays as it was chosen.
    expect(toggleBugFixGroup(['joinGuard'], 'army', 'aw2')).toEqual(['joinGuard', 'neutralCap']);
    expect(toggleBugFixGroup(['joinGuard', 'neutralCap'], 'army', 'aw2')).toEqual(['joinGuard']);
    expect(toggleBugFixGroup([], 'attacks', 'aw2')).toEqual(['scoreWrap']);
  });
});
