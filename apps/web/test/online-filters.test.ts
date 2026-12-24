import { describe, expect, it } from 'vitest';
import { filterKey, filtersHtml, type Filter } from '../src/ui/online/filters.js';

const tall = (at: Filter | null, row = 0, rows = 4) => (key: string) => filterKey(key, at, { tall: true, row, rows, last: 'base' });
const wide = (at: Filter | null, row = 0, rows = 4) => (key: string) => filterKey(key, at, { tall: false, row, rows, last: 'base' });
const to = (at: Filter) => ({ kind: 'filter', at });
const row = (n: number) => ({ kind: 'list', row: n });

describe('community maps filters', () => {
  it('upright, goes up and down one column with the list and wraps round', () => {
    expect(tall(null, 0)('ArrowUp')).toEqual(to('search'));
    expect(tall('search')('ArrowUp')).toEqual(to('base'));
    expect(tall('base')('ArrowUp')).toEqual(to('sort'));
    expect(tall('sort')('ArrowUp')).toEqual(row(3));
    expect(tall('sort')('ArrowDown')).toEqual(to('base'));
    expect(tall('search')('ArrowDown')).toEqual(row(0));
    expect(tall(null, 3)('ArrowDown')).toEqual(to('sort'));
    // Inside the list, the list moves.
    expect(tall(null, 1)('ArrowUp')).toBeNull();
    expect(tall(null, 1)('ArrowDown')).toBeNull();
  });

  it('upright, changes the sort and the game with left, right and A; search keeps left and right for the tabs', () => {
    expect(tall('sort')('ArrowLeft')).toEqual({ kind: 'step', at: 'sort', dir: -1 });
    expect(tall('base')('ArrowRight')).toEqual({ kind: 'step', at: 'base', dir: 1 });
    expect(tall('base')('Enter')).toEqual({ kind: 'step', at: 'base', dir: 1 });
    expect(tall('search')(' ')).toEqual({ kind: 'search' });
    expect(tall('search')('ArrowRight')).toBeNull();
    expect(tall(null)('ArrowRight')).toBeNull();
    expect(tall('sort')('PageDown')).toBeNull();
    expect(tall('sort')('Escape')).toBeNull();
  });

  it('wide, enters the band where it left it, moves along it and goes down to the maps', () => {
    expect(wide(null, 0)('ArrowUp')).toEqual(to('base'));
    expect(wide(null, 3)('ArrowDown')).toEqual(to('base'));
    expect(wide('sort')('ArrowRight')).toEqual(to('base'));
    expect(wide('sort')('ArrowLeft')).toEqual(to('search'));
    expect(wide('search')('ArrowRight')).toEqual(to('sort'));
    expect(wide('base')('ArrowDown')).toEqual(row(0));
    expect(wide('base')('ArrowUp')).toEqual(row(3));
    expect(wide('sort')('Enter')).toEqual({ kind: 'step', at: 'sort', dir: 1 });
  });

  it('keeps the cursor on the filters while the list is empty', () => {
    expect(wide('sort', 0, 0)('ArrowDown')).toEqual({ kind: 'stay' });
    // Upright, the filters then wrap among themselves.
    expect(tall('sort', 0, 0)('ArrowUp')).toEqual(to('search'));
    expect(tall('search', 0, 0)('ArrowUp')).toEqual(to('base'));
    expect(tall('sort', 0, 0)('ArrowDown')).toEqual(to('base'));
  });

  it('draws the three filters, the one under the cursor marked, the words searched escaped', () => {
    const html = filtersHtml({ text: '<b>', sort: 'new', base: '' }, 'base');
    expect([...html.matchAll(/data-f="(\w+)"/g)].map((m) => m[1])).toEqual(['sort', 'base', 'search']);
    expect(html).toContain('ew-filter-base on');
    expect(html).toContain('<output>Newest</output>');
    expect(html).toContain('“&#60;b&#62;”');
    expect(html).not.toContain('<b>');
    expect(html).toContain('aria-label="Base game: Any game"');
    expect(html).toContain('data-cmd="search"');
    expect(filtersHtml({ text: '', sort: 'top', base: 'aw2' }, null)).not.toContain('ew-count');
  });
});
