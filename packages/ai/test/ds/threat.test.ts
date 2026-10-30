import { describe, expect, it } from 'vitest';
import { newActor, newTurn } from '../../src/ds/context.js';
import { buildBombThreat, buildThreat, danger, underLimits } from '../../src/ds/threat.js';
import { board, idx } from './setup.js';

describe('Dual Strike AI threat maps', () => {
  it('keeps the biggest direct hit and sums indirect fire, in internal HP', () => {
    const b = board(['. . . . . . . . . .', '. . . . . . . . . .'], [
      ['tank', 0, 0, 0],
      ['tank', 1, 6, 0],
      ['artillery', 1, 6, 1],
      ['artillery', 1, 7, 1],
    ]);
    const a = b.actor(1);
    // Enemy tank (move 6) reaches x = 0 and strikes from the ring: tank on tank 55.
    expect(a.threat.max[idx(b, 1, 0)]).toBe(55);
    // Both artilleries (range 2-3) cover (4, 1): 70 + 70 on a tank.
    expect(a.threat.sum[idx(b, 4, 1)]).toBe(140);
    expect(a.threat.sum[idx(b, 0, 0)]).toBe(0);
    expect(danger(a, idx(b, 4, 1))).toBe(55 + 280);
    expect(underLimits(a, idx(b, 0, 0))).toBe(false);
  });

  it('marks the tiles next to a visible enemy Oozium it can enter as deadly (Ai_AddOoziumThreat), for an Assault army too', () => {
    const b = board(['. . . . . .', '. . . ~ . .'], [['tank', 0, 0, 0], ['oozium', 1, 3, 0]]);
    const a = b.actor(1);
    expect([a.threat.sum[idx(b, 2, 0)], a.threat.sum[idx(b, 4, 0)], a.threat.sum[idx(b, 3, 1)], a.threat.sum[idx(b, 1, 0)]]).toEqual([255, 255, 0, 0]);
    expect(underLimits(a, idx(b, 2, 0))).toBe(false);
    const assault = newActor(newTurn(b.s, b.rules, 'assault'), b.s.units[0]!);
    buildThreat(assault);
    expect(assault.threat.sum[idx(b, 2, 0)]).toBe(255);
    // A paralysed Oozium (Von Bolt's Ex Machina) still counts: the original checks it before skipping paralysed units.
    b.s.units[1]!.paralysed = true;
    expect(b.actor(1).threat.sum[idx(b, 2, 0)]).toBe(255);
  });

  it('never puts foot soldiers in danger', () => {
    const b = board(['. . .'], [['infantry', 0, 0, 0], ['tank', 1, 2, 0]]);
    const a = b.actor(1);
    expect(a.threat.max[idx(b, 1, 0)]).toBeGreaterThan(0);
    expect(underLimits(a, idx(b, 1, 0))).toBe(true);
  });

  it("ignores danger for Eagle's vehicles while his Super is ready early in the turn, and in a tag power's front half", () => {
    const b = board(['. . . . . .'], [['tank', 0, 0, 0], ['infantry', 0, 1, 0], ['tank', 1, 5, 0]], {
      players: [{ army: 'orangeStar', co: 'awds:eagle', ai: true }, { army: 'blueMoon', ai: true }],
    });
    b.s.players[0]!.charge = 99999;
    const threatAt = (id: number, phase: number) => {
      const a = newActor(newTurn(b.s, b.rules), b.s.units.find((u) => u.id === id)!, phase);
      buildThreat(a);
      return a.threat.max[idx(b, 4, 0)];
    };
    expect(threatAt(1, 10)).toBe(0);
    expect(threatAt(1, 27)).toBeGreaterThan(0);
    expect(threatAt(2, 10)).toBeGreaterThan(0);
    b.s.players[0]!.charge = 0;
    expect(threatAt(1, 10)).toBeGreaterThan(0);
    b.s.players[0]!.tagHalf = 'front';
    expect(threatAt(1, 27)).toBe(0);
  });

  it("clears a Black Bomb's danger under its own anti-air cover, except where a ground enemy reaches, unless it defends", () => {
    const b = board(['. . . . . . . . . . . .', '. . . . . . . . . . . .'], [
      ['blackBomb', 0, 0, 0],
      ['antiAir', 0, 0, 1],
      ['fighter', 1, 11, 0],
      ['missiles', 1, 11, 1],
    ]);
    const bomb = (behaviour: 'general' | 'defense') => {
      const a = newActor(newTurn(b.s, b.rules, behaviour), b.s.units.find((u) => u.id === 1)!, 30);
      buildBombThreat(a);
      return a.threat;
    };
    // (2, 0): in the Anti-Air's reach, out of the Missiles' range (3-5 from x = 11).
    expect(bomb('general').max[idx(b, 2, 0)]).toBe(0);
    expect(bomb('defense').max[idx(b, 2, 0)]).toBeGreaterThan(0);
    // (7, 0): the Missiles reach it, so the cover does not count.
    expect(bomb('general').sum[idx(b, 7, 0)]).toBeGreaterThan(0);
    expect(bomb('general').max[idx(b, 7, 0)]).toBeGreaterThan(0);
  });
});
