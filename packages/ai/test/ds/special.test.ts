import { describe, expect, it } from 'vitest';
import { perform } from '../../src/ds/perform.js';
import { wantsTagSwap } from '../../src/ds/power.js';
import { actOozium, explodeBlackBomb } from '../../src/ds/special.js';
import { moveAndCapture } from '../../src/ds/foot.js';
import { planAttack } from '../../src/ds/attack.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI special units and waits', () => {
  it('an Oozium crawls onto the enemy next to it', () => {
    const b = board(['. . . .'], [['oozium', 0, 0, 0], ['tank', 1, 1, 0]]);
    expect(actOozium(b.actor(1))).toEqual({ dest: idx(b, 1, 0), then: { type: 'engulf' } });
  });

  it('a Black Bomb blows up where the enemy HP outweighs its own value', () => {
    const b = board(['. . . . . . .', '. . . . . . .', '. . . . . . .'], [
      ['blackBomb', 0, 0, 1],
      ['neotank', 1, 4, 0],
      ['neotank', 1, 4, 2],
      ['megatank', 1, 5, 1],
    ]);
    const o = explodeBlackBomb(b.actor(1));
    expect(o).toMatchObject({ then: { type: 'explode' } });
    // Not worth it against a lone infantry.
    const poor = board(['. . . .'], [['blackBomb', 0, 0, 0], ['infantry', 1, 3, 0]]);
    expect(explodeBlackBomb(poor.actor(1))).toBeNull();
  });

  it('upgrades a wait: a Sub hides from a Cruiser, a moved APC supplies a neighbour', () => {
    const sea = board(['~ ~ ~ ~ ~'], [['sub', 0, 0, 0], ['cruiser', 1, 4, 0]]);
    expect(perform(sea.actor(1), idx(sea, 1, 0), { type: 'wait' })).toEqual({ dest: idx(sea, 1, 0), then: { type: 'dive' } });
    const land = board(['. . . .'], [['apc', 0, 0, 0], ['tank', 0, 3, 0]]);
    land.s.units[1]!.ammo = 0;
    expect(perform(land.actor(1), idx(land, 2, 0), { type: 'wait' })).toEqual({ dest: idx(land, 2, 0), then: { type: 'supply' } });
  });

  it('swaps a tag pair when the front CO is nearer its Super', () => {
    const b = board(['. .'], [['infantry', 0, 0, 0]], { players: [{ army: 'orangeStar', co: 'awds:max', tagCo: 'awds:sami', ai: true }, { army: 'blueMoon', ai: true }] });
    const p = b.s.players[0]!;
    p.charge = 50000;
    expect(wantsTagSwap(b.t)).toBe(true);
    p.charge = 0;
    p.tag!.charge = 50000;
    expect(wantsTagSwap(b.t)).toBe(false);
    // Both empty: the ranks decide (Max 1 before Sami 4: swap).
    p.tag!.charge = 0;
    expect(wantsTagSwap(b.t)).toBe(true);
  });
});

describe('Dual Strike AI silos', () => {
  it('a soldier fires a silo in reach when the blast is worth 9000 funds to the enemy', () => {
    const b = board(['. S . . . . . .', '. . . . . . . .'], [['infantry', 0, 0, 0], ['tank', 1, 6, 0], ['tank', 1, 6, 1]]);
    expect(moveAndCapture(b.actor(1))).toEqual({ dest: idx(b, 1, 0), then: { type: 'launch', x: 6, y: 0 } });
    // A lone infantry is not worth a missile.
    const poor = board(['. S . . . . . .'], [['infantry', 0, 0, 0], ['infantry', 1, 6, 0]]);
    expect(moveAndCapture(poor.actor(1))).toBeNull();
  });
});

describe('Dual Strike AI map objects', () => {
  it('with no enemy to hit, a tank strikes a pipe seam next to its reach', () => {
    const b = board(['. . . Z . .', '. . . Z . .'], [['tank', 0, 0, 0], ['infantry', 1, 5, 1]]);
    // Two seams of equal HP: the later one in reading order.
    expect(planAttack(b.actor(1))).toEqual({ dest: idx(b, 2, 1), then: { type: 'attack', x: 3, y: 1 } });
  });
});
