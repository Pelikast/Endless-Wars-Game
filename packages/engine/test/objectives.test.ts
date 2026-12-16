import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  GAME_RULES,
  mapIssues,
  parseMapFile,
  resolveRuleset,
  STRUCTURE_SIZE,
  tileIndex,
  type MapDef,
  type MapEvent,
  type MapStructure,
  type MapUnitPlacement,
  type Objective,
} from '../src/index.js';

function setup(opts: {
  units?: MapUnitPlacement[];
  structures?: MapStructure[];
  objectives?: Objective[];
  events?: MapEvent[];
  tiles?: Record<string, MapDef['tiles'][number]>;
  funds?: number[];
  base?: 'aw2' | 'awds';
}) {
  const w = 9;
  const h = 9;
  const tiles: MapDef['tiles'] = Array.from({ length: w * h }, () => ({ terrain: 'plain' }));
  for (const st of opts.structures ?? []) {
    const [sw, sh] = STRUCTURE_SIZE[st.type];
    for (let y = st.y; y < st.y + sh; y++) for (let x = st.x; x < st.x + sw; x++) tiles[y * w + x] = { terrain: 'structure' };
  }
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[w * h - 1] = { terrain: 'hq', owner: 1 };
  for (const [k, t] of Object.entries(opts.tiles ?? {})) {
    const [x, y] = k.split(',').map(Number) as [number, number];
    tiles[y * w + x] = t;
  }
  const map: MapDef = {
    formatVersion: 1,
    name: 'test',
    width: w,
    height: h,
    tiles,
    units: opts.units ?? [
      { type: 'infantry', owner: 0, x: 1, y: 1 },
      { type: 'infantry', owner: 1, x: 7, y: 7 },
    ],
    ...(opts.structures ? { structures: opts.structures } : {}),
    players: [{ army: 'orangeStar', ...(opts.funds ? { funds: opts.funds[0] } : {}) }, { army: 'blackHole', ...(opts.funds ? { funds: opts.funds[1] } : {}) }],
    rules: { base: opts.base ?? 'aw2' },
    ...(opts.objectives ? { objectives: opts.objectives } : {}),
    ...(opts.events ? { events: opts.events } : {}),
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 3), rules };
}

const endTurns = (g: ReturnType<typeof setup>, n: number) => {
  const all = [];
  for (let i = 0; i < n && g.s.winnerTeam === null; i++) all.push(...applyAction(g.s, g.rules, { type: 'endTurn' }));
  return all;
};

describe('objectives', () => {
  it('destroyStructures: destroying every enemy structure of the kind wins', () => {
    const g = setup({
      units: [
        { type: 'mdTank', owner: 0, x: 4, y: 5 },
        { type: 'infantry', owner: 1, x: 8, y: 0 },
      ],
      structures: [
        { type: 'minicannon', x: 4, y: 4, facing: 'up', owner: 1 },
        { type: 'minicannon', x: 0, y: 8, facing: 'up', owner: 1 },
      ],
      objectives: [{ type: 'destroyStructures', player: 0, kind: 'minicannon' }],
    });
    g.s.structures[0]!.hp = 1;
    const tank = g.s.units.find((u) => u.type === 'mdTank')!;
    applyAction(g.s, g.rules, { type: 'move', unit: tank.id, path: [], then: { type: 'attack', x: 4, y: 4 } });
    expect(g.s.structures[0]!.destroyed).toBe(true);
    expect(g.s.winnerTeam).toBeNull();
    g.s.structures[1]!.destroyed = true;
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(g.s.winnerTeam).toBe(g.s.players[0]!.team);
  });

  it('destroyStructures with a count wins after that many', () => {
    const g = setup({
      structures: [
        { type: 'laser', x: 4, y: 4, owner: 1 },
        { type: 'laser', x: 5, y: 5, owner: 1 },
      ],
      objectives: [{ type: 'destroyStructures', player: 0, count: 1 }],
    });
    g.s.structures[1]!.destroyed = true;
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(g.s.winnerTeam).toBe(g.s.players[0]!.team);
  });

  it('destroySeams: breaking the last pipe seam wins', () => {
    const g = setup({
      units: [
        { type: 'mdTank', owner: 0, x: 4, y: 5 },
        { type: 'infantry', owner: 1, x: 8, y: 0 },
      ],
      tiles: { '4,4': { terrain: 'pipeSeam' } },
      objectives: [{ type: 'destroySeams', player: 0 }],
    });
    g.s.tiles[tileIndex(g.s, 4, 4)]!.hp = 1;
    const tank = g.s.units.find((u) => u.type === 'mdTank')!;
    const ev = applyAction(g.s, g.rules, { type: 'move', unit: tank.id, path: [], then: { type: 'attack', x: 4, y: 4 } });
    expect(g.s.tiles[tileIndex(g.s, 4, 4)]!.terrain).toBe('brokenSeam');
    expect(ev.some((e) => e.type === 'objective' && e.met)).toBe(true);
    expect(g.s.winnerTeam).toBe(g.s.players[0]!.team);
  });

  it('capture: owning every listed tile wins (and an enemy capture objective is a city to protect)', () => {
    const g = setup({
      units: [
        { type: 'infantry', owner: 0, x: 3, y: 3 },
        { type: 'infantry', owner: 1, x: 7, y: 7 },
      ],
      tiles: { '3,3': { terrain: 'lab' }, '5,5': { terrain: 'city', owner: 0 } },
      objectives: [
        { type: 'capture', player: 0, tiles: [{ x: 3, y: 3 }] },
        { type: 'capture', player: 1, tiles: [{ x: 5, y: 5 }] },
      ],
    });
    const inf = g.s.units[0]!;
    for (let i = 0; i < 2 && g.s.winnerTeam === null; i++) {
      applyAction(g.s, g.rules, { type: 'move', unit: inf.id, path: [], then: { type: 'capture' } });
      endTurns(g, 2);
    }
    expect(g.s.winnerTeam).toBe(g.s.players[0]!.team);
  });

  it('reach: a unit on the tile wins', () => {
    const g = setup({ objectives: [{ type: 'reach', player: 0, x: 2, y: 1 }] });
    applyAction(g.s, g.rules, { type: 'move', unit: g.s.units[0]!.id, path: [[2, 1]], then: { type: 'wait' } });
    expect(g.s.winnerTeam).toBe(g.s.players[0]!.team);
  });

  it('day: the player wins when the named turn starts on that day (hold out / win before)', () => {
    const g = setup({ objectives: [{ type: 'day', player: 1, day: 3, turn: 1 }] });
    endTurns(g, 4); // day 3, player 0
    expect(g.s.winnerTeam).toBeNull();
    const ev = endTurns(g, 1); // day 3, player 1
    expect(ev.some((e) => e.type === 'objective')).toBe(true);
    expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
  });

  it('protectUnit: losing the unit loses the game', () => {
    const g = setup({
      units: [
        { type: 'infantry', owner: 0, x: 1, y: 1 },
        { type: 'infantry', owner: 0, x: 4, y: 4, hp: 1 },
        { type: 'mdTank', owner: 1, x: 4, y: 5 },
      ],
      objectives: [{ type: 'protectUnit', player: 0, unit: 1 }],
    });
    applyAction(g.s, g.rules, { type: 'endTurn' });
    const tank = g.s.units.find((u) => u.type === 'mdTank')!;
    applyAction(g.s, g.rules, { type: 'move', unit: tank.id, path: [], then: { type: 'attack', x: 4, y: 4 } });
    expect(g.s.players[0]!.defeated).toBe(true);
    expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
  });

  it('eliminateType: the target losing its last unit of the type wins', () => {
    const g = setup({
      units: [
        { type: 'infantry', owner: 0, x: 1, y: 1 },
        { type: 'lander', owner: 0, x: 4, y: 4, hp: 1 },
        { type: 'mdTank', owner: 1, x: 4, y: 5 },
      ],
      tiles: { '4,4': { terrain: 'shoal' } },
      objectives: [{ type: 'eliminateType', player: 1, target: 0, unit: 'lander' }],
    });
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(g.s.winnerTeam).toBe(null);
    const tank = g.s.units.find((u) => u.type === 'mdTank')!;
    applyAction(g.s, g.rules, { type: 'move', unit: tank.id, path: [], then: { type: 'attack', x: 4, y: 4 } });
    expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
  });

  it("timeLimit: the timed team's clock running out makes the other side win, on that team's turn only", () => {
    const objectives: Objective[] = [{ type: 'timeLimit', player: 1, timed: 0, seconds: 1800 }];
    const g = setup({ objectives });
    // Nothing on the engine's side runs the clock: turns pass without a winner.
    endTurns(g, 4);
    expect(g.s.winnerTeam).toBe(null);
    // The computer's turn is not counted: the action is refused there.
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(g.s.current).toBe(1);
    expect(() => applyAction(g.s, g.rules, { type: 'timeUp' })).toThrow(/no time limit/);
    applyAction(g.s, g.rules, { type: 'endTurn' });
    expect(applyAction(g.s, g.rules, { type: 'timeUp' })).toEqual([
      { type: 'objective', index: 0, player: 1, met: true },
      { type: 'gameOver', winnerTeam: g.s.players[1]!.team },
    ]);
    // Without a time limit, there is no clock to run out.
    const plain = setup({});
    expect(() => applyAction(plain.s, plain.rules, { type: 'timeUp' })).toThrow(/no time limit/);
  });

  it('a map file keeps a time limit only when well formed, and a limit on the winner\'s own team is an issue', () => {
    const base = setup({}).s;
    const map = (objective: Record<string, unknown>) =>
      JSON.stringify({ formatVersion: 1, name: 't', width: base.width, height: base.height, tiles: base.tiles.map((t) => ({ terrain: t.terrain, ...(t.owner !== null ? { owner: t.owner } : {}) })), units: [{ type: 'infantry', owner: 0, x: 1, y: 1 }, { type: 'infantry', owner: 1, x: 7, y: 7 }], players: [{ army: 'orangeStar' }, { army: 'blackHole' }], rules: { base: 'awds' }, objectives: [objective] });
    const read = (objective: Record<string, unknown>) => parseMapFile(map(objective)).objectives?.[0];
    expect(read({ type: 'timeLimit', player: 1, timed: 0, seconds: 3000, extra: 1 })).toEqual({ type: 'timeLimit', player: 1, timed: 0, seconds: 3000 });
    expect(read({ type: 'timeLimit', player: 1, timed: 2, seconds: 3000 })).toBeUndefined();
    expect(read({ type: 'timeLimit', player: 1, timed: 0, seconds: 0 })).toBeUndefined();
    const own = parseMapFile(map({ type: 'timeLimit', player: 1, timed: 1, seconds: 60 }));
    expect(mapIssues(own, resolveRuleset(own.rules, GAME_RULES)).some((i) => i.code === 'objective')).toBe(true);
  });
});

describe('scripted events', () => {
  it('changes the weather from the named turn on', () => {
    const g = setup({ events: [{ day: 2, player: 0, weather: 'snow' }] });
    expect(g.s.weather).toBe('clear');
    endTurns(g, 2);
    expect(g.s.weather).toBe('snow');
    endTurns(g, 4);
    expect(g.s.weather).toBe('snow');
  });

  it('deploys reinforcements at the start of the named turn, ready to act', () => {
    const g = setup({
      events: [{ day: 2, player: 1, units: [{ type: 'tank', owner: 1, x: 6, y: 6 }] }],
    });
    endTurns(g, 2); // day 2, player 0
    expect(g.s.units.some((u) => u.type === 'tank')).toBe(false);
    const ev = endTurns(g, 1);
    const d = ev.find((e) => e.type === 'deployed');
    expect(d).toMatchObject({ player: 1, kind: 'reinforcements' });
    const tank = g.s.units.find((u) => u.type === 'tank')!;
    expect(tank).toMatchObject({ owner: 1, x: 6, y: 6, done: false });
  });

  it('a factory event repeats and skips occupied tiles; funds are given', () => {
    const g = setup({
      funds: [0, 0],
      events: [
        { day: 1, player: 1, every: 2, kind: 'factory', units: [{ type: 'infantry', owner: 1, x: 7, y: 7 }, { type: 'mech', owner: 1, x: 6, y: 7 }] },
        { day: 1, player: 0, funds: [{ player: 0, amount: 5000 }] },
      ],
    });
    expect(g.s.players[0]!.funds).toBe(5000 + 1000); // + the HQ's income
    endTurns(g, 1); // day 1 player 1: 7,7 taken by the starting infantry
    expect(g.s.units.filter((u) => u.owner === 1).map((u) => u.type).sort()).toEqual(['infantry', 'mech']);
    endTurns(g, 2); // day 2 player 1: nothing
    expect(g.s.units.filter((u) => u.owner === 1).length).toBe(2);
    endTurns(g, 2); // day 3 player 1: both tiles taken
    expect(g.s.units.filter((u) => u.owner === 1).length).toBe(2);
  });

  it('a held event runs once, after the action that leaves the team owning its tiles (DS list 0c)', () => {
    const g = setup({
      units: [
        { type: 'infantry', owner: 0, x: 3, y: 3, hp: 100 },
        { type: 'infantry', owner: 1, x: 7, y: 7 },
      ],
      tiles: { '3,3': { terrain: 'city', owner: 1 }, '5,5': { terrain: 'city', owner: 0 } },
      structures: [{ type: 'volcano', x: 0, y: 4, targets: [[[1, 1]]] }],
      events: [{ day: 1, held: { player: 0, tiles: [{ x: 3, y: 3 }, { x: 5, y: 5 }] }, weather: 'clear', stopVolcanoes: true }],
    });
    g.s.weather = g.s.defaultWeather = 'snow';
    const inf = g.s.units.find((u) => u.owner === 0)!;
    // Not at a turn start: the event waits for the tiles.
    endTurns(g, 2);
    expect(g.s.weather).toBe('snow');
    applyAction(g.s, g.rules, { type: 'move', unit: inf.id, path: [], then: { type: 'capture' } });
    expect(g.s.events).toHaveLength(1);
    endTurns(g, 2);
    applyAction(g.s, g.rules, { type: 'move', unit: inf.id, path: [], then: { type: 'capture' } });
    expect(g.s.tiles[tileIndex(g.s, 3, 3)]!.owner).toBe(0);
    expect(g.s.weather).toBe('clear');
    expect(g.s.structures[0]!.targets).toEqual([]);
    expect(g.s.events).toHaveLength(0);
  });

  it('a stopped volcano hits nothing any more', () => {
    const mk = (events: MapEvent[]) => setup({
      units: [
        { type: 'tank', owner: 0, x: 1, y: 1 },
        { type: 'infantry', owner: 1, x: 7, y: 7 },
      ],
      tiles: { '5,5': { terrain: 'city', owner: 0 } },
      structures: [{ type: 'volcano', x: 4, y: 0, countdown: 2, interval: 1, targets: [[[1, 1]]] }],
      events,
    });
    const hpAfter = (events: MapEvent[]) => {
      const g = mk(events);
      const tank = g.s.units.find((u) => u.type === 'tank')!;
      applyAction(g.s, g.rules, { type: 'move', unit: tank.id, path: [], then: { type: 'wait' } });
      endTurns(g, 2);
      return tank.hp;
    };
    expect(hpAfter([])).toBe(50);
    expect(hpAfter([{ day: 1, held: { player: 0, tiles: [{ x: 5, y: 5 }] }, stopVolcanoes: true }])).toBe(100);
  });

  it('a map file keeps a held event only with a player and tiles of the map', () => {
    const base = setup({}).s;
    const file = (held: unknown) =>
      JSON.stringify({ formatVersion: 1, name: 't', width: base.width, height: base.height, tiles: base.tiles.map((t) => ({ terrain: t.terrain, ...(t.owner !== null ? { owner: t.owner } : {}) })), units: [{ type: 'infantry', owner: 0, x: 1, y: 1 }, { type: 'infantry', owner: 1, x: 7, y: 7 }], players: [{ army: 'orangeStar' }, { army: 'blackHole' }], rules: { base: 'awds' }, events: [{ day: 1, held, stopVolcanoes: true }] });
    expect(parseMapFile(file({ player: 0, tiles: [{ x: 2, y: 2 }] })).events?.[0]).toEqual({ day: 1, held: { player: 0, tiles: [{ x: 2, y: 2 }] }, stopVolcanoes: true });
    expect(parseMapFile(file({ player: 0, tiles: [{ x: 99, y: 2 }] })).events?.[0]?.held).toBeUndefined();
    expect(parseMapFile(file({ player: 5, tiles: [{ x: 2, y: 2 }] })).events?.[0]?.held).toBeUndefined();
  });

  it("a strike hits every army but the one it spares, within 2 tiles, never below 1 HP (Victory or Death!'s Black Arc)", () => {
    const g = setup({
      units: [
        { type: 'tank', owner: 0, x: 4, y: 4 },
        { type: 'infantry', owner: 0, x: 4, y: 6, hp: 50 },
        { type: 'infantry', owner: 0, x: 4, y: 7 },
        { type: 'tank', owner: 1, x: 5, y: 4 },
        { type: 'oozium', owner: 0, x: 3, y: 4 },
      ],
      base: 'awds',
      events: [{ day: 1, player: 1, every: 1, strike: { x: 4, y: 4, damage: 100, spares: 'blackHole' } }],
    });
    const hp = () => g.s.units.map((u) => u.hp);
    expect(hp()).toEqual([100, 50, 100, 100, 100]);
    const ev = endTurns(g, 1);
    expect(hp()).toEqual([1, 1, 100, 100, 100]);
    const [tank, inf] = g.s.units;
    expect(ev.find((e) => e.type === 'strike')).toEqual({ type: 'strike', x: 4, y: 4, hits: [{ unit: tank!.id, hp: 1 }, { unit: inf!.id, hp: 1 }] });
    // Not on the other army's turns; again on the next of its own.
    expect(endTurns(g, 1).some((e) => e.type === 'strike')).toBe(false);
    expect(endTurns(g, 1).some((e) => e.type === 'strike')).toBe(true);
  });

  it("deploys while a structure covers its tile and crushes another army's unit there (Means to an End's Oozium)", () => {
    const weakPoint: MapStructure = { type: 'gboltWeakPoint', x: 4, y: 3, owner: 1 };
    const g = setup({
      units: [
        { type: 'tank', owner: 0, x: 4, y: 4 },
        { type: 'infantry', owner: 0, x: 1, y: 1 },
        { type: 'infantry', owner: 1, x: 7, y: 7 },
      ],
      structures: [weakPoint],
      base: 'awds',
      events: [{ day: 2, player: 1, every: 2, units: [{ type: 'oozium', owner: 1, x: 4, y: 4 }, { type: 'oozium', owner: 1, x: 7, y: 7 }], whileStructure: { x: 4, y: 3 }, crush: true }],
    });
    const tank = g.s.units[0]!;
    endTurns(g, 3); // day 2, player 1
    expect(g.s.units.some((u) => u.id === tank.id)).toBe(false);
    expect(g.s.stats.unitsLost[0]).toBe(1);
    // Its own army's unit keeps the second tile.
    expect(g.s.units.filter((u) => u.type === 'oozium').map((u) => [u.x, u.y, u.owner])).toEqual([[4, 4, 1]]);
    // Once the weak point is destroyed, no more Oozium.
    g.s.units = g.s.units.filter((u) => u.type !== 'oozium');
    g.s.structures[0]!.destroyed = true;
    endTurns(g, 4); // day 4, player 1
    expect(g.s.units.some((u) => u.type === 'oozium')).toBe(false);
  });

  it('a crushed last unit routs its army', () => {
    const g = setup({
      units: [
        { type: 'tank', owner: 0, x: 4, y: 4 },
        { type: 'infantry', owner: 1, x: 7, y: 7 },
      ],
      base: 'awds',
      events: [{ day: 1, player: 1, units: [{ type: 'oozium', owner: 1, x: 4, y: 4 }], crush: true }],
    });
    const ev = endTurns(g, 1);
    expect(ev.some((e) => e.type === 'defeated' && e.player === 0)).toBe(true);
    expect(g.s.winnerTeam).toBe(g.s.players[1]!.team);
  });

  it('a map file keeps a strike, a structure condition and crush only when well formed', () => {
    const base = setup({}).s;
    const file = (event: Record<string, unknown>) =>
      JSON.stringify({ formatVersion: 1, name: 't', width: base.width, height: base.height, tiles: base.tiles.map((t) => ({ terrain: t.terrain, ...(t.owner !== null ? { owner: t.owner } : {}) })), units: [{ type: 'infantry', owner: 0, x: 1, y: 1 }, { type: 'infantry', owner: 1, x: 7, y: 7 }], players: [{ army: 'orangeStar' }, { army: 'blackHole' }], rules: { base: 'awds' }, events: [{ day: 1, ...event }] });
    const read = (event: Record<string, unknown>) => parseMapFile(file(event)).events?.[0];
    expect(read({ strike: { x: 2, y: 3, damage: 100, spares: 'blackHole' }, whileStructure: { x: 1, y: 1 }, crush: true })).toEqual({ day: 1, strike: { x: 2, y: 3, damage: 100, spares: 'blackHole' }, whileStructure: { x: 1, y: 1 }, crush: true });
    expect(read({ strike: { x: 2, y: 3, damage: 100, spares: 'purple' } })?.strike).toEqual({ x: 2, y: 3, damage: 100 });
    expect(read({ strike: { x: 20, y: 3, damage: 100 } })?.strike).toBeUndefined();
    expect(read({ strike: { x: 2, y: 3, damage: 500 } })?.strike).toBeUndefined();
    expect(read({ whileStructure: { x: -1, y: 0 }, crush: 'yes' })).toEqual({ day: 1 });
  });

  it('replays identically', () => {
    const mk = () => setup({ events: [{ day: 1, player: 1, every: 1, kind: 'factory', units: [{ type: 'tank', owner: 1, x: 5, y: 7 }] }] });
    const a = mk();
    const b = mk();
    endTurns(a, 5);
    endTurns(b, 5);
    expect(JSON.stringify(a.s)).toBe(JSON.stringify(b.s));
  });
});

describe('cargo in map placements', () => {
  it('starts loaded, unloads, and reinforcements bring their cargo', () => {
    const g = setup({
      units: [
        { type: 'apc', owner: 0, x: 3, y: 3, cargo: [{ type: 'infantry', hp: 50 }] },
        { type: 'infantry', owner: 1, x: 7, y: 7 },
      ],
      events: [{ day: 2, player: 0, units: [{ type: 'tCopter', owner: 0, x: 5, y: 1, cargo: [{ type: 'mech' }] }] }],
    });
    const apc = g.s.units.find((u) => u.type === 'apc')!;
    const inf = g.s.units.find((u) => u.carriedBy === apc.id)!;
    expect(apc.cargo).toEqual([inf.id]);
    expect(inf).toMatchObject({ type: 'infantry', owner: 0, hp: 50, x: 3, y: 3 });
    applyAction(g.s, g.rules, { type: 'move', unit: apc.id, path: [], then: { type: 'unload', drops: [{ unit: inf.id, x: 3, y: 4 }] } });
    expect(inf).toMatchObject({ carriedBy: null, x: 3, y: 4 });
    endTurns(g, 2);
    const cop = g.s.units.find((u) => u.type === 'tCopter')!;
    expect(g.s.units.find((u) => u.carriedBy === cop.id)?.type).toBe('mech');
  });

  it('unloads only where the cargo could stand under its transport: a copter over a river, not over the sea', () => {
    // AW1 (0x08025998) and AW2 keep a table of terrains each transport unloads on (a T-Copter: all but sea and reef); Dual Strike's
    // Transport_CanUnloadCargo (0x020DEF94) asks whether the cargo's move type enters the transport's own tile. Same result.
    const over = (terrain: 'sea' | 'river') => {
      const g = setup({
        tiles: { '3,3': { terrain } },
        units: [{ type: 'tCopter', owner: 0, x: 3, y: 3, cargo: [{ type: 'infantry' }] }, { type: 'infantry', owner: 1, x: 7, y: 7 }],
      });
      const cop = g.s.units.find((u) => u.type === 'tCopter')!;
      return () => applyAction(g.s, g.rules, { type: 'move', unit: cop.id, path: [], then: { type: 'unload', drops: [{ unit: cop.cargo[0]!, x: 3, y: 2 }] } });
    };
    expect(over('sea')).toThrow('cargo cannot stand there');
    expect(over('river')).not.toThrow();
  });

  it('refuses cargo the transport cannot carry', () => {
    expect(() => setup({ units: [{ type: 'apc', owner: 0, x: 3, y: 3, cargo: [{ type: 'tank' }] }, { type: 'infantry', owner: 1, x: 7, y: 7 }] })).toThrow();
  });
});
