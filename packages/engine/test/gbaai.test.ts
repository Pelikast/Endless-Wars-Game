import { describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, GBA_AI_ARMY_FIELDS, MapFileError, parseMapFile, resolveRuleset, type GbaAiArmyField, type GbaAiProfile, type MapDef } from '../src/index.js';

/** A hand-made profile (made-up numbers): every army-wide byte, two unit rows. */
function profile(): GbaAiProfile {
  const header = Object.fromEntries(Object.keys(GBA_AI_ARMY_FIELDS).map((f, i) => [f, i * 3])) as Record<GbaAiArmyField, number>;
  return {
    ...header,
    record: 20,
    co: 'aw1:olaf',
    rows: {
      tank: { risk: 80, careful: 30, fuel: 25, repairHp: 15, modes: [10, 35, 55, 75, 95, 255, 255], buyWeight: 12 },
      infantry: { risk: 60, careful: 5, fuel: 15, repairHp: 30, modes: [255, 255, 255, 255, 255, 255, 255], buyWeight: 3 },
    },
  };
}

/** A 5x5 AW1 map: a computer army with a profile, units with GBA AI modes. */
function map(): MapDef {
  const w = 5;
  const tiles: MapDef['tiles'] = Array.from({ length: w * w }, () => ({ terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[w * w - 1] = { terrain: 'hq', owner: 1 };
  return {
    formatVersion: 1,
    name: 'gba',
    width: w,
    height: w,
    tiles,
    units: [
      { type: 'infantry', owner: 0, x: 1, y: 1, aiMode: 0 },
      { type: 'apc', owner: 1, x: 3, y: 3, aiMode: 4, cargo: [{ type: 'infantry', aiMode: 9 }] },
      { type: 'tank', owner: 1, x: 4, y: 3 },
    ],
    players: [{ army: 'orangeStar' }, { army: 'blueMoon', co: 'aw1:olaf', gbaAiProfile: profile() }],
    rules: { base: 'aw1' },
  };
}

const file = (m: unknown) => JSON.stringify(m);

describe('GBA computer-player settings of a map', () => {
  it('reads the AI modes of units and cargo, and the profile of an army', () => {
    const m = parseMapFile(file(map()));
    expect(m.units.map((u) => u.aiMode)).toEqual([0, 4, undefined]);
    expect(m.units[1]!.cargo).toEqual([{ type: 'infantry', aiMode: 9 }]);
    expect(m.players[1]!.gbaAiProfile).toEqual(profile());
    expect(m.players[0]!.gbaAiProfile).toBeUndefined();
  });

  it('keeps an AW1 base record and drops unknown fields', () => {
    const raw = map();
    raw.players[1]!.gbaAiProfile = { ...profile(), baseRecord: 116, extra: 1 } as GbaAiProfile;
    const tank = raw.players[1]!.gbaAiProfile.rows.tank!;
    raw.players[1]!.gbaAiProfile.rows.tank = { ...tank, note: 'x' } as typeof tank;
    expect(parseMapFile(file(raw)).players[1]!.gbaAiProfile).toEqual({ ...profile(), baseRecord: 116 });
  });

  it('refuses a malformed unit mode', () => {
    for (const aiMode of [10, -1, 1.5, '4']) {
      const raw = map();
      raw.units[2] = { ...raw.units[2]!, aiMode } as MapDef['units'][number];
      expect(() => parseMapFile(file(raw))).toThrow(MapFileError);
    }
    const cargo = map();
    cargo.units[1]!.cargo = [{ type: 'infantry', aiMode: 12 }];
    expect(() => parseMapFile(file(cargo))).toThrow(MapFileError);
  });

  it('leaves out a malformed profile, keeping the army', () => {
    const broken: unknown[] = [
      'olaf',
      { ...profile(), minSoldiers: 256 },
      { ...profile(), counterMoneyMax: undefined },
      { ...profile(), record: -1 },
      { ...profile(), baseRecord: 'base' },
      { ...profile(), co: 7 },
      { ...profile(), rows: { ...profile().rows, oozium2: profile().rows.tank } },
      { ...profile(), rows: JSON.parse(`{"__proto__":${JSON.stringify(profile().rows.tank)}}`) },
      { ...profile(), rows: { tank: { ...profile().rows.tank, modes: [] } } },
      { ...profile(), rows: { tank: { ...profile().rows.tank, modes: [1, 2, 3, 4, 5, 6, 7, 8] } } },
      { ...profile(), rows: { tank: { ...profile().rows.tank, modes: [1, 2, 3, 4, 5] } } },
      { ...profile(), rows: { tank: { ...profile().rows.tank, careful: 101.5 } } },
    ];
    for (const p of broken) {
      const raw = JSON.parse(file(map())) as { players: Record<string, unknown>[] };
      raw.players[1]!.gbaAiProfile = p;
      const m = parseMapFile(file(raw));
      expect(m.players[1], JSON.stringify(p)).toEqual({ army: 'blueMoon', co: 'aw1:olaf' });
    }
  });

  it('travels into the game (units and armies) without changing any rule', () => {
    const rules = resolveRuleset({ base: 'aw1' }, GAME_RULES);
    const plain = map();
    plain.units = plain.units.map(({ aiMode: _mode, ...u }) => ({ ...u, ...(u.cargo ? { cargo: u.cargo.map(({ aiMode: _m, ...c }) => c) } : {}) }));
    plain.players[1] = { army: 'blueMoon', co: 'aw1:olaf' };
    const game = createGame(parseMapFile(file(map())), rules, 7);
    // The computer player (packages/ai/src/gba) reads them from the state: modes on units and cargo, the profile on the army.
    expect(game.units.map((u) => u.aiMode)).toEqual(map().units.flatMap((u) => [u.aiMode, ...(u.cargo ?? []).map((c) => c.aiMode)]));
    expect(game.players[1]!.gbaAiProfile).toEqual(map().players[1]!.gbaAiProfile);
    for (const u of game.units) delete u.aiMode;
    delete game.players[1]!.gbaAiProfile;
    expect(game).toEqual(createGame(plain, rules, 7));
  });
});

describe("the GBA AI's service state, stepped at a computer army's turn start (service.md § 1, AW1 0x080688B0)", () => {
  /** The game of `map()` with Blue Moon (Olaf's profile: Tank repair under 15 HP, supply under 25 % fuel) played by the computer. */
  function game(profiled = true) {
    const m = map();
    m.players[1] = { ...m.players[1]!, ai: true, ...(profiled ? {} : { gbaAiProfile: undefined }) };
    const rules = resolveRuleset(m.rules, GAME_RULES);
    const s = createGame(m, rules, 7);
    const tank = s.units.find((u) => u.type === 'tank')!;
    // Away from the APC, which would resupply it at each turn start.
    tank.y = 0;
    /** Ends turns until Blue Moon's next turn starts. */
    const nextBlueTurn = () => {
      do applyAction(s, rules, { type: 'endTurn' });
      while (s.current !== 1);
    };
    return { s, tank, nextBlueTurn };
  }

  it('enters repair under the row’s HP and keeps it until over 91 HP', () => {
    const { tank, nextBlueTurn } = game();
    tank.hp = 14;
    nextBlueTurn();
    expect(tank.aiService).toBe('repair');
    tank.hp = 91;
    nextBlueTurn();
    expect(tank.aiService).toBe('repair');
    tank.hp = 92;
    nextBlueTurn();
    expect(tank.aiService).toBeUndefined();
  });

  it('makes one step a turn: a repair left with no ammo becomes supply only at the next turn start', () => {
    const { tank, nextBlueTurn } = game();
    tank.hp = 10;
    nextBlueTurn();
    tank.hp = 100;
    tank.ammo = 0;
    nextBlueTurn();
    expect(tank.aiService).toBeUndefined();
    nextBlueTurn();
    expect(tank.aiService).toBe('supply');
  });

  it('leaves supply once fuel is over max − 5, even with no ammo', () => {
    const { tank, nextBlueTurn } = game();
    tank.fuel = 17; // 24 % of 70
    nextBlueTurn();
    expect(tank.aiService).toBe('supply');
    tank.fuel = 65;
    nextBlueTurn();
    expect(tank.aiService).toBe('supply');
    tank.fuel = 66;
    tank.ammo = 0;
    nextBlueTurn();
    expect(tank.aiService).toBeUndefined();
  });

  it('with `supplyAmmo` fixed in AW1, stays in supply until the unit has ammo too', () => {
    const { s, tank, nextBlueTurn } = game();
    s.fixBugs = ['supplyAmmo'];
    tank.ammo = 0;
    nextBlueTurn();
    expect(tank.aiService).toBe('supply');
    nextBlueTurn();
    expect(tank.aiService).toBe('supply');
    tank.ammo = 1;
    nextBlueTurn();
    expect(tank.aiService).toBeUndefined();
    // An unarmed unit has no ammo to wait for.
    const apc = s.units.find((u) => u.type === 'apc')!;
    Object.assign(apc, { aiService: 'supply', ammo: 0 });
    nextBlueTurn();
    expect(apc.aiService).toBeUndefined();
  });

  it('takes the default thresholds without a profile and leaves the person’s army alone', () => {
    const { s, tank, nextBlueTurn } = game(false);
    const infantry = s.units.find((u) => u.owner === 0)!;
    infantry.hp = 5;
    tank.hp = 19;
    nextBlueTurn();
    nextBlueTurn();
    expect(tank.aiService).toBe('repair');
    expect(infantry.aiService).toBeUndefined();
  });
});
