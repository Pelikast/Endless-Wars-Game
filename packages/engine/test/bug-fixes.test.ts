import { describe, expect, it } from 'vitest';
import {
  bugFixesFit,
  bugFixesOf,
  enabledBugFixes,
  fixesBug,
  isBugFixes,
  normaliseBugFixes,
  readBugFixes,
  setBugFixes,
  type BugFixes,
} from '../src/index.js';

const ALL = ['soldierFire', 'scoreWrap', 'phantomCargo', 'landerCount', 'joinGuard', 'neutralCap', 'sectorGrid', 'hqLimit', 'loadedByMap'] as const;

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
