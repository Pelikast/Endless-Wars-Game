import { describe, expect, it } from 'vitest';
import { readyUnits, type Tile } from '@awm/ai';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { cycledTile, homeTile, nextReadyTile, steppedTile } from '../src/game/cursor.js';

const session = () => new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });

describe('game cursor', () => {
  it('starts a turn on the first unit that can act and steps without leaving the board', () => {
    const s = session().state;
    const first = readyUnits(s)[0]!;
    expect(homeTile(s)).toEqual([first.x, first.y]);
    expect(steppedTile(s, [0, 0], -1, -1)).toEqual([0, 0]);
    expect(steppedTile(s, [s.width - 1, s.height - 1], 1, 1)).toEqual([s.width - 1, s.height - 1]);
    expect(steppedTile(s, [2, 2], 1, -1)).toEqual([3, 1]);
  });

  it('cycles through targets both ways, from the first when the cursor is on none', () => {
    const tiles: Tile[] = [[1, 1], [2, 1], [3, 1]];
    expect(cycledTile(tiles, [2, 1], 1)).toEqual([3, 1]);
    expect(cycledTile(tiles, [3, 1], 1)).toEqual([1, 1]);
    expect(cycledTile(tiles, [1, 1], -1)).toEqual([3, 1]);
    expect(cycledTile(tiles, [9, 9], 1)).toEqual([1, 1]);
    expect(cycledTile([], [0, 0], 1)).toBeUndefined();
  });

  it('jumps to the next ready unit, wrapping, and to the first or last one from elsewhere', () => {
    const s = session().state;
    const ready = readyUnits(s).map((u): Tile => [u.x, u.y]);
    expect(ready.length).toBeGreaterThan(1);
    expect(nextReadyTile(s, ready[0]!, 1)).toEqual(ready[1]);
    expect(nextReadyTile(s, ready[0]!, -1)).toEqual(ready[ready.length - 1]);
    expect(nextReadyTile(s, [-1, -1], 1)).toEqual(ready[0]);
    expect(nextReadyTile(s, [-1, -1], -1)).toEqual(ready[ready.length - 1]);
  });
});
