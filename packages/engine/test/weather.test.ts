import { describe, expect, it } from 'vitest';
import {
  applyAction,
  createGame,
  GAME_RULES,
  parseMapFile,
  resolveRuleset,
  rollMod,
  stepWeather,
  weatherChances,
  type GameId,
  type GameState,
  type MapDef,
} from '../src/index.js';

// The games' random weather (weather.ts): AW1 0x080353A8 / AW2 0x08035170 draw twice (snow, then rain) at
// `rand % 10000 < p * 100`, Dual Strike's Weather_PickNext once (`% 100`, cumulative limits); only while the
// weather is clear, and a hit lasts until the same player's next turn start.

type Rules = ReturnType<typeof resolveRuleset>;

/** A 5-tile strip with a player per entry of `cos` (two by default), an infantry each; `cos` names their CO of `base`'s game. */
function strip(base: GameId, over: Partial<MapDef> = {}, cos: (string | undefined)[] = []): { s: GameState; rules: Rules } {
  const armies = ['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet'] as const;
  const n = cos.length || 2;
  const map: MapDef = {
    formatVersion: 1,
    name: 'weather',
    width: 5,
    height: 1,
    tiles: Array.from({ length: 5 }, () => ({ terrain: 'plain' as const })),
    units: Array.from({ length: n }, (_, i) => ({ type: 'infantry' as const, owner: i, x: i, y: 0 })),
    players: Array.from({ length: n }, (_, i) => ({ army: armies[i]!, ...(cos[i] ? { co: `${base}:${cos[i]}` } : {}) })),
    rules: { base },
    ...over,
  };
  const rules = resolveRuleset(map.rules, GAME_RULES);
  return { s: createGame(map, rules, 7), rules };
}

/** Clear weather, no timer, these chances: the next turn start's draws are known. */
function force(s: GameState, chances: { snow: number; rain: number; sandstorm?: number }): void {
  s.weather = s.defaultWeather = 'clear';
  s.weatherDaysLeft = 0;
  s.randomWeather = chances;
}

const endTurn = (s: GameState, rules: Rules) => applyAction(s, rules, { type: 'endTurn' });

/** The stream after `n` draws of `mod`: what the state's must equal when the game drew that often. */
function afterDraws(s: GameState, n: number, mod: number): GameState['rng'] {
  const copy = [...s.rng] as GameState['rng'];
  for (let i = 0; i < n; i++) rollMod(copy, mod);
  return copy;
}

describe('the chances', () => {
  it('AW1 and AW2: 6 minus the armies, plus the COs: Captain Drake! is snow 4 %, rain 11 %', () => {
    for (const base of ['aw1', 'aw2'] as const) {
      expect(strip(base, { randomWeather: true }).s.randomWeather).toEqual({ snow: 4, rain: 4 });
      expect(strip(base, { randomWeather: true }, ['drake', undefined]).s.randomWeather).toEqual({ snow: 4, rain: 11 });
      expect(strip(base, { randomWeather: true }, [undefined, undefined, undefined]).s.randomWeather).toEqual({ snow: 3, rain: 3 });
      // Each Drake army adds its +7 to the rain.
      expect(strip(base, { randomWeather: true }, ['drake', 'drake', 'andy', undefined]).s.randomWeather).toEqual({ snow: 2, rain: 16 });
    }
  });

  it('the ROM tables are the source: only Drake adds anything, to the rain', () => {
    for (const base of ['aw1', 'aw2'] as const) {
      const added = Object.values(GAME_RULES[base].cos).filter((co) => co.weatherChance);
      expect(added.map((co) => [co.id, co.weatherChance])).toEqual([['drake', { rain: 7 }]]);
    }
  });

  it('Dual Strike: 6 minus the players for each of snow, rain and sandstorm, no CO term', () => {
    expect(strip('awds', { randomWeather: true }, ['drake', 'drake']).s.randomWeather).toEqual({ snow: 4, rain: 4, sandstorm: 4 });
    const s = strip('awds', { randomWeather: true }, [undefined, undefined, undefined, undefined]);
    expect(s.s.randomWeather).toEqual({ snow: 2, rain: 2, sandstorm: 2 });
  });

  it('never negative', () => {
    expect(weatherChances({ players: [] }, resolveRuleset({ base: 'aw1' }, GAME_RULES))).toEqual({ snow: 6, rain: 6 });
    const seven = { players: Array.from({ length: 7 }, () => strip('aw1').s.players[0]!) };
    expect(weatherChances(seven, resolveRuleset({ base: 'awds' }, GAME_RULES))).toEqual({ snow: 0, rain: 0, sandstorm: 0 });
  });
});

describe('no random weather', () => {
  it('a map without the flag has no state and never touches the stream', () => {
    const { s, rules } = strip('aw1');
    expect(s.randomWeather).toBeUndefined();
    const before = [...s.rng];
    for (let i = 0; i < 6; i++) endTurn(s, rules);
    expect(s.rng).toEqual(before);
    expect(s.weather).toBe('clear');
  });
});

describe('the draws', () => {
  it('AW1 / AW2: a snow hit takes one draw; a miss takes two, and clear stays clear', () => {
    for (const base of ['aw1', 'aw2'] as const) {
      const { s, rules } = strip(base, { randomWeather: true });
      force(s, { snow: 100, rain: 0 });
      let expected = afterDraws(s, 1, 10000);
      stepWeather(s, rules);
      expect(s.weather).toBe('snow');
      expect(s.rng).toEqual(expected);

      force(s, { snow: 0, rain: 0 });
      expected = afterDraws(s, 2, 10000);
      stepWeather(s, rules);
      expect(s.weather).toBe('clear');
      expect(s.rng).toEqual(expected);
    }
  });

  it('AW1 / AW2: the second draw gives rain', () => {
    const { s, rules } = strip('aw1', { randomWeather: true });
    force(s, { snow: 0, rain: 100 });
    const expected = afterDraws(s, 2, 10000);
    stepWeather(s, rules);
    expect(s.weather).toBe('rain');
    expect(s.rng).toEqual(expected);
  });

  it('Dual Strike: one roll, snow then rain then sandstorm by cumulative limits', () => {
    const { s, rules } = strip('awds', { randomWeather: true });
    for (const [chances, weather] of [
      [{ snow: 100, rain: 0, sandstorm: 0 }, 'snow'],
      [{ snow: 0, rain: 100, sandstorm: 0 }, 'rain'],
      [{ snow: 0, rain: 0, sandstorm: 100 }, 'sandstorm'],
      [{ snow: 0, rain: 0, sandstorm: 0 }, 'clear'],
    ] as const) {
      force(s, chances);
      const expected = afterDraws(s, 1, 100);
      stepWeather(s, rules);
      expect(s.weather).toBe(weather);
      expect(s.rng).toEqual(expected);
    }
    // The limits are cumulative: a roll of 5 with snow 3 and rain 4 lands in the rain.
    force(s, { snow: 3, rain: 4, sandstorm: 4 });
    const probe = [...s.rng] as GameState['rng'];
    const roll = rollMod(probe, 100);
    stepWeather(s, rules);
    expect(s.weather).toBe(roll < 3 ? 'snow' : roll < 7 ? 'rain' : roll < 11 ? 'sandstorm' : 'clear');
  });

  it('draws nothing while the weather is not clear', () => {
    const { s, rules } = strip('aw1', { randomWeather: true });
    force(s, { snow: 100, rain: 100 });
    s.weather = 'rain';
    const before = [...s.rng];
    stepWeather(s, rules);
    expect(s.rng).toEqual(before);
    expect(s.weather).toBe('rain');
  });

  it('the first turn of day 1 is not a turn change: no draw there, the next turn start draws', () => {
    const { s, rules } = strip('aw1', { randomWeather: true });
    expect(s.rng).toEqual(strip('aw1').s.rng);
    expect(s.weather).toBe('clear');
    const expected = afterDraws(s, 2, 10000);
    force(s, { snow: 0, rain: 0 });
    endTurn(s, rules);
    expect(s.rng).toEqual(expected);
  });

  it('rates match the chances: Captain Drake! snow 4 %, then rain 11 % of the rest', () => {
    const { s, rules } = strip('aw1', { randomWeather: true }, ['drake', undefined]);
    const chances = s.randomWeather!;
    let snow = 0;
    let rain = 0;
    const trials = 20000;
    for (let i = 0; i < trials; i++) {
      force(s, chances);
      stepWeather(s, rules);
      if (s.weather === 'snow') snow++;
      else if (s.weather === 'rain') rain++;
    }
    expect(snow / trials).toBeCloseTo(0.04, 2);
    expect(rain / trials).toBeCloseTo(0.96 * 0.11, 2);
  });
});

describe('how long it lasts', () => {
  it('one full cycle: kept until the same player\'s next turn, which reverts with no draw', () => {
    const { s, rules } = strip('aw1', { randomWeather: true });
    force(s, { snow: 100, rain: 0 });
    s.current = 1; // the player whose turn start it is
    stepWeather(s, rules);
    expect(s.weather).toBe('snow');
    expect(s.weatherDaysLeft).toBe(2);

    stepWeather(s, rules); // the other player's start
    expect(s.weather).toBe('snow');
    const before = [...s.rng];
    stepWeather(s, rules); // the same player's next start: back to clear, no draw
    expect(s.weather).toBe('clear');
    expect(s.rng).toEqual(before);

    stepWeather(s, rules); // the one after draws again
    expect(s.weather).toBe('snow');
    expect(s.rng).not.toEqual(before);
  });

  it('through real turns, with 3 players: held for 3 turn starts', () => {
    const { s, rules } = strip('aw1', { randomWeather: true }, [undefined, undefined, undefined]);
    force(s, { snow: 100, rain: 0 });
    stepWeather(s, rules);
    expect(s.weatherDaysLeft).toBe(3);
    endTurn(s, rules);
    // Whatever the draw gave to the next player's start, it was a clear turn only if the snow had ended.
    expect(s.weather).toBe('snow');
    endTurn(s, rules);
    expect(s.weather).toBe('snow');
    endTurn(s, rules);
    expect(s.weather).toBe('clear');
  });

  it('the map\'s own weather comes back, not clear', () => {
    const { s, rules } = strip('aw1', { randomWeather: true, weather: 'rain' });
    s.weather = 'snow';
    s.weatherDaysLeft = 1;
    stepWeather(s, rules);
    expect(s.weather).toBe('rain');
    const before = [...s.rng];
    stepWeather(s, rules);
    expect(s.rng).toEqual(before);
  });
});

describe('scripted weather and determinism', () => {
  it('a scripted weather event still overrides the draw of its turn', () => {
    const { s, rules } = strip('aw1', { randomWeather: true, events: [{ day: 2, player: 0, weather: 'rain' }] });
    force(s, { snow: 100, rain: 0 });
    endTurn(s, rules); // day 1, player 1: draws snow
    expect(s.weather).toBe('snow');
    endTurn(s, rules); // day 2, player 0: the snow is still held, the event then sets the rain for good
    expect(s.day).toBe(2);
    expect(s.weather).toBe('rain');
    expect(s.weatherDaysLeft).toBe(0);
    const before = [...s.rng];
    endTurn(s, rules);
    expect(s.weather).toBe('rain');
    expect(s.rng).toEqual(before);
  });

  it('the same seed gives the same weather every turn', () => {
    const run = () => {
      const { s, rules } = strip('aw2', { randomWeather: true }, ['drake', undefined]);
      const seen: string[] = [];
      for (let i = 0; i < 400; i++) {
        endTurn(s, rules);
        seen.push(s.weather);
      }
      return seen;
    };
    const a = run();
    expect(run()).toEqual(a);
    expect(new Set(a).size).toBeGreaterThan(1);
  });
});

describe('the map file', () => {
  const base = (extra: object) =>
    JSON.stringify({
      formatVersion: 1,
      name: 'w',
      width: 5,
      height: 5,
      tiles: Array.from({ length: 25 }, () => ({ terrain: 'plain' })),
      units: [
        { type: 'infantry', owner: 0, x: 0, y: 0 },
        { type: 'infantry', owner: 1, x: 1, y: 0 },
      ],
      players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
      rules: { base: 'aw1' },
      ...extra,
    });

  it('reads the flag when it is true and nothing else', () => {
    expect(parseMapFile(base({ randomWeather: true })).randomWeather).toBe(true);
    expect(parseMapFile(base({ randomWeather: 'yes' })).randomWeather).toBeUndefined();
    expect(parseMapFile(base({ randomWeather: false })).randomWeather).toBeUndefined();
    expect(parseMapFile(base({})).randomWeather).toBeUndefined();
  });
});
