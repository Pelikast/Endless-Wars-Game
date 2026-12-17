import { describe, expect, it } from 'vitest';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { hpHidden, hpText } from '../src/game/hidden-hp.js';
import { hpBadge } from '../src/render/theme.js';

describe('hidden HP (Sonja)', () => {
  const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: ['awds:sonja', null], seed: 1 });
  const s = session.state;
  const [sonja, other] = [s.players[0]!.team, s.players[1]!.team];

  it("hides her units' HP from every other team, fog or not, and from no one else", () => {
    expect(s.fog).toBe(false);
    expect(hpHidden(s, 0, other)).toBe(true);
    expect(hpHidden(s, 0, sonja)).toBe(false);
    expect(hpHidden(s, 1, sonja)).toBe(false);
    expect(hpText(s, { owner: 0, hp: 73 }, other)).toBe('?');
    expect(hpText(s, { owner: 0, hp: 73 }, sonja)).toBe('8');
  });

  it('draws "?" in place of the figure, even at full HP', () => {
    expect(hpBadge({ shownHp: 10, hpHidden: true })).toBe('?');
    expect(hpBadge({ shownHp: 3, hpHidden: true })).toBe('?');
    expect(hpBadge({ shownHp: 10, hpHidden: false })).toBeNull();
    expect(hpBadge({ shownHp: 7, hpHidden: false })).toBe('7');
  });
});
