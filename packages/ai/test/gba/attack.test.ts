import { describe, expect, it } from 'vitest';
import { battleSides, resolveBattleWith } from '@awm/engine';
import { forecast, movedTo } from '../../src/options.js';
import { pickAttack, scoreAttack, standTile } from '../../src/gba/attack.js';
import { board, idx, NoLuck, profileWith } from './setup.js';

/** The tank (unit 1, owner 0) against the unit at (x, y), luck off: [HP% dealt, HP% lost]. */
function trade(b: ReturnType<typeof board>, stand: [number, number], x: number, y: number): [number, number] {
  const target = b.s.units.find((u) => u.x === x && u.y === y)!;
  const f = forecast(b.s, b.rules, b.s.units[0]!, stand[0], stand[1], target)!;
  return [Math.min(f.damage, target.hp), f.counter ?? 0];
}

/** The same trade as the score rolls it with every luck draw at 0 (AW1's estimate is not the forecast's): [HP% dealt, HP% lost]. */
function rolled(b: ReturnType<typeof board>, stand: [number, number], x: number, y: number): [number, number] {
  const target = b.s.units.find((u) => u.x === x && u.y === y)!;
  const sides = battleSides(b.s, b.rules, movedTo(b.s.units[0]!, stand[0], stand[1]), target)!;
  const r = resolveBattleWith(b.rules.base, sides.attacker, sides.defender, sides.canCounter, () => 0, sides.defenderFirst);
  return [r.defenderHpLost, r.attackerHpLost];
}

describe('GBA AI attack score (sub_08058A2C, attack.md § 3)', () => {
  it('scores HP% dealt × 6 against a direct unit and × 9 against an indirect one, minus 6 × HP% lost', () => {
    const b = board(['. . . .', '. . . .'], [['tank', 0, 0, 0], ['tank', 1, 2, 0], ['artillery', 1, 2, 1]]);
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [dealt, lost] = trade(b, [1, 0], 2, 0);
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(dealt * 6 - 6 * lost);
    const [dealtArt] = trade(b, [1, 1], 2, 1);
    expect(scoreAttack(a, idx(b, 1, 1), b.s.units[2]!)).toBe(dealtArt * 9);
  });

  it('refuses when the HP% lost (+50 if destroyed) reaches row[0], the risk', () => {
    const units: ['tank', number, number, number][] = [['tank', 0, 0, 0], ['tank', 1, 2, 0]];
    const bold = board(['. . .'], units);
    const a = bold.actor(1);
    a.rng = new NoLuck(0);
    expect(scoreAttack(a, idx(bold, 1, 0), bold.s.units[1]!)).toBeGreaterThan(0);
    const careful = board(['. . .'], units, { players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profileWith({ tank: { risk: 20 } }) }, { army: 'blueMoon' }] });
    const c = careful.actor(1);
    c.rng = new NoLuck(0);
    expect(scoreAttack(c, idx(careful, 1, 0), careful.s.units[1]!)).toBe(0);
  });

  it('values an empty APC at an eighth and a loaded one in full (AI class 2)', () => {
    const b = board(['. . . .', '. . . .'], [['tank', 0, 0, 0], ['apc', 1, 2, 0], ['apc', 1, 2, 1]]);
    const loaded = b.s.units[2]!;
    loaded.cargo.push(99);
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [dealt] = trade(b, [1, 0], 2, 0);
    // 150 >> 3 = 18, 18 >> 4 = 1; a loaded APC keeps 150 >> 4 = 9.
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(dealt);
    expect(scoreAttack(a, idx(b, 1, 1), loaded)).toBe(dealt * 9);
  });

  it('multiplies a soldier capturing an HQ by 32 × ((capture + HP) / 5 + 1) × 100', () => {
    const b = board(['. . H0'], [['tank', 0, 0, 0], ['infantry', 1, 2, 0]]);
    b.s.units[1]!.capture = 10;
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [dealt, lost] = trade(b, [1, 0], 2, 0);
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(dealt * ((32 * 5 * 100) >> 4) - 6 * lost);
  });
});

describe('AW1 attack score (0x0805F914, aw1.md § 3)', () => {
  it("weighs a target by its class (×10 direct, ×15 otherwise) and the HP% lost by the attacker's", () => {
    const b = board(['. . . .', '. . . .'], [['tank', 0, 0, 0], ['tank', 1, 2, 0], ['artillery', 1, 2, 1]], { rules: { base: 'aw1' } });
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [dealt, lost] = rolled(b, [1, 0], 2, 0);
    // Tank (class 2): 10 × 11 × 10 = 1100 >> 4 = 68; Artillery (class 2): 10 × 11 × 15 = 1650 >> 4 = 103; a Tank's HP% lost weighs 34.
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(dealt * 68 - 34 * lost);
    const [dealtArt] = rolled(b, [1, 1], 2, 1);
    expect(scoreAttack(a, idx(b, 1, 1), b.s.units[2]!)).toBe(dealtArt * 103);
  });

  it('counts every APC double, empty or loaded (the second slot test is the other way round)', () => {
    const b = board(['. . . .', '. . . .'], [['tank', 0, 0, 0], ['apc', 1, 2, 0], ['apc', 1, 2, 1]], { rules: { base: 'aw1' } });
    b.s.units[2]!.cargo.push(99);
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [dealt] = rolled(b, [1, 0], 2, 0);
    // APC (class 1, no weapon): 10 × 10 × 15 × 2 = 3000 >> 4 = 187.
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(dealt * 187);
    expect(scoreAttack(a, idx(b, 1, 1), b.s.units[2]!)).toBe(dealt * 187);
  });

  it("keeps the capture multiplier and the attacker's loss weight against a capturing soldier", () => {
    const b = board(['. . H0'], [['tank', 0, 0, 0], ['infantry', 1, 2, 0]], { rules: { base: 'aw1' } });
    b.s.units[1]!.capture = 10;
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [dealt, lost] = rolled(b, [1, 0], 2, 0);
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(dealt * ((32 * 5 * 100) >> 4) - 34 * lost);
  });
});

/** The score the ROM reads back: the 32-bit result, 0 when negative, stored with `strh` (AW1 0x0805F8C6, AW2 0x080589E2). */
const stored = (raw: number) => Math.max(0, raw) & 0xffff;

describe.each(['aw1', 'aw2'] as const)('%s attack score as the candidate list stores it (16-bit)', (game) => {
  /** A tank at (2, 0) between a nearly dead infantry capturing an HQ (0, 0) and a full-HP one capturing a base (4, 0), both capture 20. */
  const duel = () => {
    const b = board(['H0 . . . b0'], [['tank', 0, 2, 0], ['infantry', 1, 0, 0], ['infantry', 1, 4, 0]], { rules: { base: game } });
    b.s.units[1]!.hp = 30;
    for (const u of [b.s.units[1]!, b.s.units[2]!]) u.capture = 20;
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    return { b, a };
  };

  it('wraps a score past 65535 modulo 65536 (strh)', () => {
    const { b, a } = duel();
    const [rawDamage, lost] = rolled(b, [1, 0], 0, 0);
    // HQ: 32 × ((20 + 3) / 5 + 1) × 100 >> 4 = 1000 per HP%; the blow destroys it, so at least 50 count.
    const raw = Math.max(50, rawDamage) * 1000 - (game === 'aw1' ? 34 : 6) * lost;
    expect(raw).toBeGreaterThan(0xffff);
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(stored(raw));
  });

  it('keeps the whole score once the original game\'s bugs are fixed', () => {
    const { b, a } = duel();
    const [rawDamage, lost] = rolled(b, [1, 0], 0, 0);
    const raw = Math.max(50, rawDamage) * 1000 - (game === 'aw1' ? 34 : 6) * lost;
    expect(raw).toBeGreaterThan(0xffff);
    b.s.fixBugs = true;
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(raw);
    b.s.fixBugs = false;
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(stored(raw));
  });

  it('with the bugs fixed, picks the candidate whose score used to wrap', () => {
    const { b, a } = duel();
    b.s.fixBugs = true;
    expect(pickAttack(a)).toEqual({ dest: idx(b, 1, 0), then: { type: 'attack', x: 0, y: 0 } });
  });

  it('prefers a smaller candidate over one whose score wrapped past 65535', () => {
    const { b, a } = duel();
    const wrapped = scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)!;
    const smaller = scoreAttack(a, idx(b, 3, 0), b.s.units[2]!)!;
    // Unwrapped, the HQ capturer would win; the first target in row-major order is the HQ one.
    expect(smaller).toBeGreaterThan(wrapped);
    expect(pickAttack(a)).toEqual({ dest: idx(b, 3, 0), then: { type: 'attack', x: 4, y: 0 } });
  });
});

describe.each(['aw1', 'aw2'] as const)('%s attack score on a kill or a loss (the forecast keeps the raw damage in +0x12)', (game) => {
  it('counts the damage a killing blow would deal beyond the HP left (at least 50)', () => {
    const b = board(['. . .'], [['tank', 0, 0, 0], ['infantry', 1, 2, 0]], { rules: { base: game } });
    b.s.units[1]!.hp = 20;
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [raw] = rolled(b, [1, 0], 2, 0);
    expect(raw).toBeGreaterThan(50);
    // 100 >> 4 = 6 in AW2; AW1 weighs an infantry (class 1) 10 × 10 × 10 = 1000 >> 4 = 62.
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(raw * (game === 'aw1' ? 62 : 6));
  });

  it('counts the raw counter damage, plus 50 when it destroys the attacker', () => {
    const profile = profileWith({ infantry: { risk: 255 } });
    const b = board(['. . H0'], [['infantry', 0, 1, 0], ['infantry', 1, 2, 0]], { rules: { base: game }, players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profile }, { army: 'blueMoon' }] });
    b.s.units[0]!.hp = 10;
    b.s.units[1]!.capture = 20;
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    const [dealt, lost] = rolled(b, [1, 0], 2, 0);
    expect(lost).toBeGreaterThan(10);
    const factor = (32 * 7 * 100) >> 4;
    expect(scoreAttack(a, idx(b, 1, 0), b.s.units[1]!)).toBe(stored(dealt * factor - (game === 'aw1' ? 31 : 6) * (lost + 50)));
  });
});

describe('GBA AI attack choice (sub_080587FC, sub_0805878C, sub_08058BB4)', () => {
  it('strikes from the side with no threat (+100), the later side on ties', () => {
    const b = board(['. . . . .', '. . . . .', '. . . . .'], [['tank', 0, 0, 1], ['infantry', 1, 2, 1]]);
    // Left, up and down are open and all within the infantry's reach: equal values, the later side (down) wins.
    expect(standTile(b.actor(1), idx(b, 2, 1))).toBe(idx(b, 2, 2));
  });

  it.each(['aw1', 'aw2'] as const)('%s: fires in fog on a target none of its units sees, on open ground', (base) => {
    const b = board(['. . . . .'], [['artillery', 0, 0, 0], ['infantry', 1, 3, 0]], { rules: { base }, fog: true });
    expect(pickAttack(b.actor(1))).toEqual({ dest: idx(b, 0, 0), then: { type: 'attack', x: 3, y: 0 } });
  });

  it('takes the first target in row-major order on equal scores and ignores what fog hides', () => {
    // Two infantry 2 tiles from the artillery: (2, 0) comes first in row-major order.
    const b = board(['. . . . .', '. . . . .'], [['artillery', 0, 0, 0], ['infantry', 1, 1, 1], ['infantry', 1, 2, 0]]);
    const a = b.actor(1);
    a.rng = new NoLuck(0);
    expect(pickAttack(a)).toEqual({ dest: idx(b, 0, 0), then: { type: 'attack', x: 2, y: 0 } });
    b.t.view.vis.fill(0);
    b.t.view.vis[idx(b, 0, 0)] = 1;
    const blind = b.actor(1);
    expect(pickAttack(blind)).toBeNull();
  });
});
