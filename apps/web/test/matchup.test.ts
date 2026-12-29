/** The row of who fights whom: the two sides, the faces' sharp sizes, what stands without a portrait. */
import { describe, expect, it } from 'vitest';
import { faceSize, matchupHtml, matchupLayout, matchupSides, miniRoom } from '../src/ui/matchup.js';

const player = (army: string, team: number, co: string | null = null, tagCo: string | null = null) => ({ army, team, co, tagCo });

describe('a face’s size', () => {
  it('gives each art pixel a whole number of device pixels, at most the target', () => {
    expect(faceSize(36, 8)).toBe(36);
    expect(faceSize(32, 8)).toBe(30);
    expect(faceSize(36, 7)).toBeCloseTo(240 / 7);
    expect(faceSize(36, 2)).toBe(24);
  });

  it('keeps the target when one device pixel an art pixel is already too large (the face is then cut)', () => {
    expect(faceSize(36, 1)).toBe(36);
  });
});

describe('the sides', () => {
  it('puts the first army’s team on the left, tag partners with their army', () => {
    const [left, right] = matchupSides([player('a', 1, 'aw2:andy'), player('b', 2, 'awds:max', 'awds:sami'), player('c', 1), player('d', 3, 'aw2:olaf')]);
    expect(left).toEqual([{ co: 'aw2:andy', army: 'a' }, { co: null, army: 'c' }]);
    expect(right.map((f) => f.co)).toEqual(['awds:max', 'awds:sami', 'aw2:olaf']);
  });

  it('shows one face large, several smaller on two columns, within the room given', () => {
    const one = matchupSides([player('a', 1), player('b', 2)]);
    const two = matchupLayout(one, { target: 36, room: 46 }, 8);
    expect(two.sides.map((s) => [s.face, s.columns, s.width, s.height])).toEqual([[36, 1, 40, 40], [36, 1, 40, 40]]);
    expect(miniRoom(two, 137)).toBe(53);
    const three = matchupSides([player('a', 1), player('b', 2), player('c', 3), player('d', 4)]);
    const many = matchupLayout(three, { target: 36, room: 40 }, 8).sides[1];
    expect(many.columns).toBe(2);
    expect(many.face).toBeLessThan(18);
    expect(many.height).toBeLessThanOrEqual(40);
  });
});

describe('the row', () => {
  const sides = matchupSides([player('orangeStar', 1, 'aw2:andy'), player('blueMoon', 2)]);
  const layout = matchupLayout(sides, { target: 36, room: 46 }, 8);

  it('frames each face in its army’s colour, mirrors the right side, escapes, and stands a plate in for a missing portrait', () => {
    const asked: [string, boolean][] = [];
    const html = matchupHtml(sides, layout, '<canvas>', {
      portrait: (co, right) => (asked.push([co, right]), 'data:x"'),
      armyColor: (army) => (army === 'orangeStar' ? 0xff0000 : 0x0000ff),
    });
    expect(asked).toEqual([['aw2:andy', false]]);
    expect(html).toContain('<img src="data:x&#34;" alt="Andy">');
    expect(html).toContain('--army:#ff0000');
    expect(html).toContain('--army:#0000ff');
    expect(html).toContain('>B</span>');
    expect(html.indexOf('Andy')).toBeLessThan(html.indexOf('<canvas>'));
  });
});
