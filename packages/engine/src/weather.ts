import { rollMod } from './rng.js';
import type { Ruleset } from './rules.js';
import type { GameState } from './state.js';

/**
 * The games' random weather (mission flag `MapDef.randomWeather`). At every player's turn start the game
 * looks at the weather: while it is clear and the mode is "random" it draws, and a hit holds for one full
 * cycle (back to the map's weather at the start of the same player's next turn, with no draw on that turn).
 *
 * - AW1 (picker 0x080353A8, chances set by 0x080356C0) and AW2 (0x08035170, 0x08035490): two draws in
 *   a row, `chance(p) = rand32 % 10000 < p * 100`: snow first, rain only when snow missed. Each chance
 *   starts at 6 and loses 1 per army, then each army's CO adds its own (`CoDef.weatherChance`: only
 *   Drake's rain, +7).
 * - Dual Strike (`Weather_PickNext`): ONE roll of `Rng_Next() % 100` against cumulative limits (snow, then
 *   rain, then sandstorm), each chance 6 minus the players, no CO term.
 * The cartridges' generator is not reproduced: the draws come from the game's own stream (rng.ts), with the
 * games' timing and number of draws.
 */

/** Chances in percent, computed once when the game is created (the games do it at the map's set-up). */
export interface WeatherChances {
  snow: number;
  rain: number;
  /** Dual Strike only. */
  sandstorm?: number;
}

/** Every chance starts here and loses 1 per army (0x080356C0, 0x08035490, `Weather_ResetChances`). */
const BASE_CHANCE = 6;

/** The chances of a game of `s`'s armies and COs, for the ruleset's base game. */
export function weatherChances(s: Pick<GameState, 'players'>, rules: Ruleset): WeatherChances {
  const base = Math.max(0, BASE_CHANCE - s.players.length);
  if (rules.base === 'awds') return { snow: base, rain: base, sandstorm: base };
  let snow = base;
  let rain = base;
  for (const p of s.players) {
    snow += p.co?.weatherChance?.snow ?? 0;
    rain += p.co?.weatherChance?.rain ?? 0;
  }
  return { snow, rain };
}

/** A weather held by a timer reverts to the map's at its end; otherwise, a random weather may arrive. */
export function stepWeather(s: GameState, rules: Ruleset): void {
  if (s.weatherDaysLeft > 0) {
    // The turn it reverts does not draw: the games draw only while the weather is clear on entry.
    if (--s.weatherDaysLeft === 0) s.weather = s.defaultWeather;
  } else if (s.randomWeather && s.weather === 'clear') drawWeather(s, s.randomWeather, rules);
}

function drawWeather(s: GameState, c: WeatherChances, rules: Ruleset): void {
  let hit: 'snow' | 'rain' | 'sandstorm' | null = null;
  if (rules.base === 'awds') {
    const roll = rollMod(s.rng, 100);
    const snow = c.snow;
    const rain = snow + c.rain;
    hit = roll < snow ? 'snow' : roll < rain ? 'rain' : roll < rain + (c.sandstorm ?? 0) ? 'sandstorm' : null;
  } else if (rollMod(s.rng, 10000) < c.snow * 100) hit = 'snow';
  else if (rollMod(s.rng, 10000) < c.rain * 100) hit = 'rain';
  if (!hit) return;
  s.weather = hit;
  // Until the same player's next turn start, like Olaf's snow (powers.ts).
  s.weatherDaysLeft = s.players.length;
}
