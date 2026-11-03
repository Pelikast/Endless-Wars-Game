import { describe, expect, it } from 'vitest';
import { nextAiAction } from '../../src/ai.js';
import { dsNextAction } from '../../src/ds/turn.js';
import { gbaNextAction } from '../../src/gba/turn.js';
import { board, profileWith } from './setup.js';

const place = (type: 'tank' | 'recon' | 'artillery' | 'infantry', owner: number, x: number, y: number, aiMode = 0) => ({ type, owner, x, y, aiMode });
const rows = ['. . . . . . . . . . . H1', '. . . . . . . . . . . .'];

describe('GBA AI turn (sub_0806171C, turn.md)', () => {
  it('queues the units with the most movement first, slot order among equals (sub_0805D344)', () => {
    const b = board(rows, [], { units: [place('tank', 0, 0, 0, 1), place('recon', 0, 0, 1, 1), place('infantry', 1, 11, 1)] });
    const a = gbaNextAction(b.s, b.rules, 'aw2');
    expect(a).toMatchObject({ type: 'move', unit: 2 });
  });

  it('a mode 0 unit with nothing to attack does nothing: waiting in place is no action, the turn ends', () => {
    const b = board(rows, [], { units: [place('tank', 0, 0, 0), place('infantry', 1, 11, 1)] });
    expect(gbaNextAction(b.s, b.rules, 'aw2')).toEqual({ type: 'endTurn' });
  });

  it('a mode 0 unit attacks as soon as an enemy is within its move and fire', () => {
    const b = board(rows, [], { units: [place('tank', 0, 0, 0), place('infantry', 1, 5, 0)] });
    expect(gbaNextAction(b.s, b.rules, 'aw2')).toMatchObject({ type: 'move', unit: 1, then: { type: 'attack', x: 5, y: 0 } });
  });

  it('an indirect unit fires only when row[0] > its roll (sub_0805DB0C)', () => {
    const units = [place('artillery', 0, 0, 0), place('infantry', 1, 2, 0)];
    const never = board(rows, [], { units, players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profileWith({ artillery: { risk: 0 } }) }, { army: 'blueMoon' }] });
    expect(gbaNextAction(never.s, never.rules, 'aw2')).toEqual({ type: 'endTurn' });
    const always = board(rows, [], { units, players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profileWith({ artillery: { risk: 100 } }) }, { army: 'blueMoon' }] });
    expect(gbaNextAction(always.s, always.rules, 'aw2')).toMatchObject({ type: 'move', unit: 1, path: [], then: { type: 'attack', x: 2, y: 0 } });
  });

  it('gives the same answer to the same state (no memory, seeded draws)', () => {
    const b = board(rows, [], { units: [place('tank', 0, 0, 0, 3), place('artillery', 0, 0, 1, 6), place('infantry', 1, 8, 0, 4)] });
    const first = gbaNextAction(b.s, b.rules, 'aw2');
    expect(gbaNextAction(structuredClone(b.s), b.rules, 'aw2')).toEqual(first);
  });

  it('Normal plays it on AW1 and AW2 rules from AI revision 1; revision 0 replays the Dual Strike AI', () => {
    const b = board(rows, [], { units: [place('tank', 0, 0, 0), place('infantry', 1, 11, 1)] });
    expect(nextAiAction(b.s, b.rules, 'normal')).toEqual(gbaNextAction(b.s, b.rules, 'aw2'));
    b.s.aiRevision = 0;
    expect(nextAiAction(b.s, b.rules, 'normal')).toEqual(dsNextAction(b.s, b.rules, 'general'));
    expect(nextAiAction(b.s, b.rules, 'normal')).not.toEqual({ type: 'endTurn' });
  });
});
