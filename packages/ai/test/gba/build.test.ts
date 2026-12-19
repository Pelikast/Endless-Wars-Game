import { describe, expect, it } from 'vitest';
import type { GbaAiProfile, MapDef, UnitTypeId } from '@awm/engine';
import { gbaPurchase, type Market } from '../../src/gba/build.js';
import { counterPurchase } from '../../src/gba/build-counter.js';
import { freeFactories } from '../../src/gba/factory.js';
import { board, profileWith } from './setup.js';

type Placed = [UnitTypeId, number, number, number];

/** A game where army 0 plays with `profile` and the given funds. */
function game(rows: string[], units: Placed[], profile: GbaAiProfile, funds = 50000, extra: Partial<MapDef> = {}) {
  const b = board(rows, units, { players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profile }, { army: 'blueMoon' }], ...extra });
  b.s.players[0]!.funds = funds;
  return b;
}

const infantry = (n: number, y = 1): Placed[] => Array.from({ length: n }, (_, i) => ['infantry', 0, i, y]);
const NO_TRANSPORT = { apcQuota: 0, apcQuotaAirport: 0, tCopterQuota: 0, landerQuota: 0 };

describe('GBA AI purchases (sub_080606D0, AW1 0x08066E70)', () => {
  it('buys Infantry while the army has fewer than profile[0x00] soldiers, never a Mech up to day 3 (sub_08060894, sub_08060D78)', () => {
    const b = game(['H0 b0 . . . . . . . H1'], [], profileWith({}, { mechPerDay: 100 }));
    expect(gbaPurchase(b.t)).toEqual({ type: 'build', x: 1, y: 0, unitType: 'infantry' });
  });

  it('stops buying soldiers past the quotas, then an APC under its quota of the soldiers (sub_080609B8)', () => {
    const b = game(['H0 b0 . . . . . . . H1', '. . . . . . . . . .'], infantry(5), profileWith({}, { apcQuota: 30 }));
    expect(gbaPurchase(b.t)).toMatchObject({ unitType: 'apc' });
  });

  describe('the soldier cap and the neutral holdings (sub_08060894, AW1 0x08066F74 with 0x080687C4)', () => {
    // Five Infantry and 30 neutral cities: 5 × 100 / 31 = 16 %, under the 20 % of soldiers per free property.
    const rows = ['H0 b0 . . . . . . . H1', '. . . . . . . . . .', ...Array.from({ length: 3 }, () => 'C- C- C- C- C- C- C- C- C- C-')];
    const soldier = (base: 'aw1' | 'aw2') =>
      gbaPurchase(game(rows, infantry(5), profileWith({}, { ...NO_TRANSPORT, minSoldiers: 5, soldierShare: 20, soldiersPerFreeProperty: 20}), 50000, { rules: { base } }).t);

    it('AW2 counts the neutral properties: 5 soldiers on 31 holdings (16 % of them) keep buying', () => {
      expect(soldier('aw2')).toMatchObject({ unitType: 'infantry' });
    });

    it('AW1 never fills the neutral counters (the emulator reads 0 beside a total of 39 on Ring Islands): the holdings are 1, so the cap holds', () => {
      expect(soldier('aw1')).not.toMatchObject({ unitType: 'infantry' });
    });
  });

  it('lets each transport sub-step overwrite the previous: Lander over APC over T-Copter (sub_08060930)', () => {
    const rows = ['H0 b0 A0 P0 ~ ~ . . . H1', '. . . . . ~ . . . .'];
    const units: Placed[] = [...infantry(5), ['tank', 0, 6, 1]];
    const b = game(rows, units, profileWith({}, { tCopterQuota: 50, apcQuotaAirport: 50, landerQuota: 100, landerMinLandUnits: 2 }));
    expect(gbaPurchase(b.t)).toMatchObject({ unitType: 'lander', x: 3, y: 0 });
  });

  describe('Lander purchase quota (AW2 sub_08060A20, AW1 0x080670FC)', () => {
    // Port on the map, five Infantry (the soldier quotas keep the soldier step quiet), `tanks` Tanks and one Lander.
    const rows = ['H0 b0 P0 ~ ~ ~ . . . H1', '. . . . . ~ . . . .'];
    const lander = (base: 'aw1' | 'aw2', tanks: number, quota: number) => {
      const units: Placed[] = [...infantry(5), ...Array.from({ length: tanks }, (_, i): Placed => ['tank', 0, 6 + i, 1]), ['lander', 0, 4, 0]];
      const profile = profileWith({}, { tCopterQuota: 0, apcQuota: 0, apcQuotaAirport: 0, landerQuota: quota, landerMinLandUnits: 2 });
      return gbaPurchase(game(rows, units, profile, 50000, { rules: { base } }).t);
    };

    it('AW2 halves the quota: 1 Lander of 7 land units (14 %) is not under 20 / 2 but is under 30 / 2 (sub_08060A20)', () => {
      expect(lander('aw2', 2, 20)).not.toMatchObject({ unitType: 'lander' });
      expect(lander('aw2', 2, 30)).toMatchObject({ unitType: 'lander', x: 2, y: 0 });
    });

    it('AW1 does not halve it: the same 14 % is under 20 (0x080670FC)', () => {
      expect(lander('aw1', 2, 20)).toMatchObject({ unitType: 'lander', x: 2, y: 0 });
      expect(lander('aw1', 2, 14)).not.toMatchObject({ unitType: 'lander' });
    });

    it('both games count soldiers among the land units: five Infantry alone pass the minimum of 2 (move bits 1 | 2 | 4, sub_08057F54(7) / 0x0805F01C(7))', () => {
      // 1 Lander × 100 / 5 = 20 %: under 30 in AW1, under 50 / 2 in AW2.
      expect(lander('aw1', 0, 30)).toMatchObject({ unitType: 'lander' });
      expect(lander('aw2', 0, 50)).toMatchObject({ unitType: 'lander' });
    });
  });

  it('buys a Sub when enemy Battleships outnumber its Subs (sub_08060A7C)', () => {
    const rows = ['H0 b0 P0 ~ ~ ~ ~ . . H1', '. . . . . ~ ~ . . .'];
    const b = game(rows, [...infantry(5), ['battleship', 1, 5, 0]], profileWith({}, { ...NO_TRANSPORT, counterMoneyMax: 0 }));
    expect(gbaPurchase(b.t)).toMatchObject({ unitType: 'sub', x: 2, y: 0 });
  });

  it('buys the lowest share of the composition, the larger weight on ties, nothing unaffordable (sub_08060D4C, sub_08060FFC)', () => {
    const b = game(['H0 b0 . . . . . . . H1', '. . . . . . . . . .'], [...infantry(5), ['tank', 0, 5, 1]], profileWith({}, NO_TRANSPORT), 10000);
    // Md Tank (weight 20, 16000) is struck out as too dear; Artillery has weight 20 and the lowest share.
    expect(gbaPurchase(b.t)).toMatchObject({ unitType: 'artillery' });
  });

  it('builds at the free base nearest a property the army does not own (sub_08061308 kind 0, sub_08061668)', () => {
    const b = game(['H0 b0 . . . . b0 C- . . . H1'], [], profileWith({}));
    expect(gbaPurchase(b.t)).toEqual({ type: 'build', x: 6, y: 0, unitType: 'infantry' });
  });

  it('gives a mode-5 unit the first free factory of its class (sub_080611D8)', () => {
    const rows = ['H0 b0 . . . . b0 C- . . . H1', '. . . . . . . . . . . .'];
    const mode5 = { modes: [0, 0, 0, 0, 100, 255, 255] };
    const b = game(rows, infantry(5), profileWith({ tank: { ...mode5, buyWeight: 50 } }, NO_TRANSPORT));
    expect(gbaPurchase(b.t)).toEqual({ type: 'build', x: 1, y: 0, unitType: 'tank' });
  });
});

describe('GBA AI counter purchase (AW2 sub_08060AB0, AW1 0x08067188)', () => {
  const market = (game: 'aw1' | 'aw2', funds: number, army: Partial<GbaAiProfile> = {}): Market => {
    // Only tanks and Md Tanks weigh in; three enemy Infantry (300 HP) the army's soldiers cannot hurt with a primary weapon.
    const rows = { tank: { buyWeight: 30 }, mdTank: { buyWeight: 0 }, artillery: { buyWeight: 0 }, rockets: { buyWeight: 0 }, neotank: { buyWeight: 0 }, antiAir: { buyWeight: 0 }, recon: { buyWeight: 0 } };
    const b = board(['H0 b0 . . . . . . . H1'], [['infantry', 0, 2, 0], ['infantry', 1, 6, 0], ['infantry', 1, 7, 0], ['infantry', 1, 8, 0]], {
      rules: { base: game },
      players: [{ army: 'orangeStar', ai: true, gbaAiProfile: profileWith(rows, army) }, { army: 'blueMoon' }],
    });
    return { t: b.t, funds, own: b.s.units.filter((u) => u.owner === 0), factories: freeFactories(b.t) };
  };

  it('AW2 scores a candidate by its better weapon: a Tank machine-guns Infantry for 75 (sub_08043070 on both weapons)', () => {
    expect(counterPurchase(market('aw2', 50000))).toBe('tank');
  });

  it('AW1 scores the primary weapon only: a Tank shell (35) is under the 40 asked against 300 HP of Infantry (0x08067188)', () => {
    expect(counterPurchase(market('aw1', 50000))).toBeNull();
  });

  it('keeps a money reserve: gives up when the price is over profile[0x23] % of the funds', () => {
    expect(counterPurchase(market('aw2', 10000, { counterMoneyMax: 60 }))).toBeNull();
    expect(counterPurchase(market('aw2', 14000, { counterMoneyMax: 60 }))).toBe('tank');
  });
});
