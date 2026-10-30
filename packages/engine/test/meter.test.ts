import { describe, expect, it } from 'vitest';
import { addBattleCharge, applyAction, canUsePower, createGame, parseMapFile, GAME_RULES, resolveRuleset, type GameId, type MapDef } from '../src/index.js';

// Session 40 power meter review: each case reproduces a difference found against the
// games' code (DS: sturmds decompilation, AW2: aw2bhr decompilation).

function game(base: GameId, co: string) {
  const map: MapDef = {
    formatVersion: 1,
    name: 'test',
    width: 2,
    height: 1,
    tiles: [{ terrain: 'plain' }, { terrain: 'plain' }],
    units: [
      { type: 'infantry', owner: 0, x: 0, y: 0 },
      { type: 'infantry', owner: 1, x: 1, y: 0 },
    ],
    players: [{ army: 'orangeStar', co: `${base}:${co}` }, { army: 'blueMoon' }],
    rules: { base },
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 5), rules };
}

describe('AW2 weighs lost HP by the CO-modified unit cost', () => {
  // sub_08042C9C: (cost / 10) x (100 + CO block +0x14, the cost offset) / 100 per shown HP.
  it.each([
    ['kanbei', 120], // +20 %
    ['colin', 80], // -20 %
    ['hachi', 90], // -10 % on a normal day
    ['andy', 100],
  ])('%s: an infantry losing 1 HP charges %i', (co, perHp) => {
    const { s, rules } = game('aw2', co);
    const [own, enemy] = s.units;
    addBattleCharge(s, rules, own!, 1, enemy!, 0);
    expect(s.players[0]!.charge).toBe(perHp);
  });

  it('DS keeps UnitStats.chargePerHp whatever the CO (Player_GetChargePerHp)', () => {
    const { s, rules } = game('awds', 'kanbei');
    const [own, enemy] = s.units;
    addBattleCharge(s, rules, own!, 1, enemy!, 0);
    expect(s.players[0]!.charge).toBe(rules.units.infantry!.chargePerHp);
  });
});

describe('a power counts its use before it takes its cost', () => {
  // DS ActivatePower (CountPowerUse, then SpendPowerCharge), AW2 sub_0804438C (sub_08044354, then sub_080440A8).
  it('AW2 Andy with a full Super meter keeps 6 x 9000 - 3 x 10800 after Hyper Repair', () => {
    const { s, rules } = game('aw2', 'andy');
    s.players[0]!.charge = 54000;
    applyAction(s, rules, { type: 'power', which: 'power' });
    expect(s.players[0]!.charge).toBe(54000 - 3 * 10800);
  });

  it('DS Andy with a full Super meter keeps 6 x 50 - 3 x 60 after Hyper Repair', () => {
    const { s, rules } = game('awds', 'andy');
    s.players[0]!.charge = 300;
    applyAction(s, rules, { type: 'power', which: 'power' });
    expect(s.players[0]!.charge).toBe(300 - 3 * 60);
  });
});

describe('a locked power meter (AW1 Enigma: Sturm)', () => {
  // 0x0803804C sets the meter to -1; 0x0801BF3C adds nothing to a negative meter.
  const map = (powerLocked?: boolean): MapDef => ({
    formatVersion: 1,
    name: 'test',
    width: 5,
    height: 5,
    tiles: Array.from({ length: 25 }, () => ({ terrain: 'plain' as const })),
    units: [
      { type: 'infantry', owner: 0, x: 0, y: 0 },
      { type: 'infantry', owner: 1, x: 1, y: 0 },
    ],
    players: [{ army: 'orangeStar', co: 'aw1:andy', ...(powerLocked ? { powerLocked } : {}) }, { army: 'blueMoon' }],
    rules: { base: 'aw1' },
  });
  const rules = resolveRuleset({ base: 'aw1' }, GAME_RULES);

  it('never charges, so the power never comes', () => {
    for (const locked of [false, true]) {
      const s = createGame(map(locked), rules, 5);
      addBattleCharge(s, rules, s.units[0]!, 10, s.units[1]!, 10);
      expect(s.players[0]!.charge > 0).toBe(!locked);
    }
    const s = createGame(map(true), rules, 5);
    expect(canUsePower(s, rules, 0, 'power')).toBe(false);
  });

  it('is read from a map file', () => {
    const file = JSON.stringify({ ...map(true), players: [{ army: 'orangeStar', powerLocked: true }, { army: 'blueMoon', powerLocked: 'yes' }] });
    expect(parseMapFile(file).players.map((p) => p.powerLocked)).toEqual([true, undefined]);
  });
});
