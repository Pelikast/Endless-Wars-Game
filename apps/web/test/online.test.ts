import { describe, expect, it } from 'vitest';
import type { PublishedMap } from '@awm/online';
import { DEMO_MAPS } from '../src/maps/index.js';
import { formatTime } from '../src/ui/online/text.js';
import { mapPageSpec, markOf, publishSpec, searchSpec, signInSpec, stepIn, type MapPage } from '../src/ui/online/windows.js';

const map = DEMO_MAPS.island;
const owner = { id: 'u1', name: 'Ann' };
const published: PublishedMap = {
  id: 'm1',
  owner,
  name: 'Isle <b>',
  description: '',
  tags: ['fast'],
  base: 'aw2',
  custom: false,
  width: map.width,
  height: map.height,
  players: 2,
  version: 1,
  createdAt: '',
  updatedAt: '',
  plays: 3,
  ratings: 0,
  averages: { fun: null, balance: null, looks: null, difficulty: null },
  map,
};
const page: MapPage = { map: published, level: 'normal', co: null, rating: { fun: 3 }, board: [] };
const ids = (spec: { buttons: { id: string }[] }) => spec.buttons.map((b) => b.id);
const picks = (spec: ReturnType<typeof mapPageSpec>) => spec.lines.flatMap((l) => (l.kind === 'pick' ? [l.id] : []));

describe('online windows', () => {
  it('steps through a list both ways, wrapping', () => {
    expect(stepIn(['a', 'b', 'c'], 'c', 1)).toBe('a');
    expect(stepIn(['a', 'b', 'c'], 'a', -1)).toBe('c');
    expect(markOf('mark-fun')).toBe('fun');
    expect(markOf('level')).toBeUndefined();
  });

  it('offers a map page by who looks at it', () => {
    const out = mapPageSpec(page, null, '', '');
    expect(ids(out)).toEqual(['signIn', 'free', 'edit']);
    expect(picks(out)).toEqual(['level', 'co']);
    const other = mapPageSpec(page, { id: 'u2', name: 'Bo' }, '', '');
    expect(ids(other)).toEqual(['ranked', 'free', 'edit', 'sendRating', 'report']);
    expect(picks(other)).toEqual(['level', 'co', 'mark-fun', 'mark-balance', 'mark-looks', 'mark-difficulty']);
    expect(ids(mapPageSpec(page, owner, '', ''))).toEqual(['ranked', 'free', 'edit', 'unpublish']);
    // The map's name is the window's title (escaped by the window), not repeated in the lines.
    expect(other.title).toBe('Isle <b>');
    expect(other.lines.some((l) => l.kind === 'text' && l.html.includes('Isle'))).toBe(false);
  });

  it('asks for the code once it is sent', () => {
    const before = signInSpec({ email: 'a@b.c', codeSent: false }, false, '');
    expect(ids(before)).toEqual(['sendCode']);
    const after = signInSpec({ email: 'a@b.c', codeSent: true }, true, '');
    expect(ids(after)).toEqual(['sendCode', 'verify']);
    expect(after.focus).toBe('code');
  });

  it('keeps what is being searched and published', () => {
    const s = searchSpec({ text: 'naval', sort: 'new', base: '' });
    expect(s.lines[0]).toMatchObject({ kind: 'field', id: 'q', value: 'naval' });
    const p = publishSpec({ map, localId: 'x', id: 'm1', description: 'd', tags: 't' }, true, '');
    expect(p.lines.filter((l) => l.kind === 'field').map((l) => (l.kind === 'field' ? l.value : ''))).toEqual(['d', 't']);
  });

  it('writes times as a clock', () => {
    expect(formatTime(754000)).toBe('12:34');
    expect(formatTime(3_725_000)).toBe('1:02:05');
  });
});
