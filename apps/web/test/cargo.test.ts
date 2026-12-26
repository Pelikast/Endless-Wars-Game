import { describe, expect, it } from 'vitest';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { shownCargo } from '../src/game/cargo.js';

describe('cargo the screen may name', () => {
  const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
  const s = session.state;
  const [transport, rider] = s.units.filter((u) => u.owner === 0);
  const ours = s.players[0]!.team;
  const theirs = s.players[1]!.team;
  transport!.cargo = [rider!.id];

  it("names an opponent's cargo in clear weather only, and our own always", () => {
    expect(shownCargo(s, 'awds', transport!, theirs)).toEqual([rider]);
    s.fog = true;
    expect(shownCargo(s, 'aw1', transport!, theirs)).toEqual([]);
    expect(shownCargo(s, 'aw1', transport!, ours)).toEqual([rider]);
    s.fog = false;
  });

  it('counts rain as fog on Dual Strike rules only', () => {
    s.weather = 'rain';
    expect(shownCargo(s, 'awds', transport!, theirs)).toEqual([]);
    expect(shownCargo(s, 'aw2', transport!, theirs)).toEqual([rider]);
    s.weather = 'clear';
  });
});
