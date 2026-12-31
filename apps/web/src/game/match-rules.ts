/**
 * The match rules of a War Room, versus or Design Room map that the player may change before playing, as the
 * cartridges allow: fog, weather, funds, the day and property limits, CO powers. Pure: read from the map,
 * walked through value by value, and written into a copy of the map.
 */
import { isProperty, WEATHERS, type GameId, type MapDef, type Weather } from '@awm/engine';

export interface MatchRules {
  fog: boolean;
  /** `random`: the games' random weather (`MapDef.randomWeather`). */
  weather: Weather | 'random';
  /** Null: as the map gives each army, where they do not all start with the same. */
  startingFunds: number | null;
  fundsPerProperty: number;
  /** Null: no limit. */
  dayLimit: number | null;
  captureLimit: number | null;
  powers: boolean;
}

export type MatchRule = keyof MatchRules;

/** The rules, in the order their lines are shown. */
export const MATCH_RULES: readonly MatchRule[] = ['fog', 'weather', 'startingFunds', 'fundsPerProperty', 'dayLimit', 'captureLimit', 'powers'];

const range = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);
const STARTING_FUNDS = range(0, 30000, 1000);
const FUNDS_PER_PROPERTY = range(1000, 9500, 500);
const DAY_LIMITS = [5, 10, 15, 20, 25, 30, 40, 50, 75, 99];
/** The fewest properties a capture limit asks for. */
const MIN_CAPTURE_LIMIT = 5;

/** What an army of `map` starts with (`createGame`). */
const fundsOf = (map: MapDef) => map.players.map((p) => p.funds ?? map.startingFunds ?? 0);

/** The rules `map` plays with as it is. */
export function matchRulesOf(map: MapDef): MatchRules {
  const funds = fundsOf(map);
  return {
    fog: map.fog ?? false,
    weather: map.randomWeather ? 'random' : (map.weather ?? 'clear'),
    startingFunds: funds.every((n) => n === funds[0]) ? (funds[0] ?? 0) : null,
    fundsPerProperty: map.fundsPerProperty ?? 1000,
    dayLimit: map.dayLimit ?? null,
    captureLimit: map.captureLimit ?? null,
    powers: map.rules.custom?.general?.powers !== false && !map.players.every((p) => p.powerLocked),
  };
}

export function matchRulesChanged(map: MapDef, rules: MatchRules): boolean {
  const own = matchRulesOf(map);
  return MATCH_RULES.some((k) => rules[k] !== own[k]);
}

/** The values of a list in order, the map's own among them: added where the list lacks it. */
function withOwn(list: readonly number[], own: number): number[] {
  return list.includes(own) ? [...list] : [...list, own].sort((a, b) => a - b);
}

/** Off first (null), then the numbers. */
const offThen = (list: readonly number[], own: number | null) => [null, ...(own === null ? list : withOwn(list, own))];

/** The weathers of `base`'s game: the sandstorm is Dual Strike's (engine `weather.ts`). */
function weathers(base: GameId, own: MatchRules['weather']): MatchRules['weather'][] {
  return [...WEATHERS.filter((w) => w !== 'sandstorm' || base === 'awds' || w === own), 'random'];
}

/**
 * The property limits of a map: up to all its properties, and above what any side holds at the start (a
 * limit already reached would end the game at its first action).
 */
function captureLimits(map: MapDef): number[] {
  const held = new Map<number, number>();
  for (const { terrain, owner } of map.tiles) {
    if (owner === undefined || owner === null || !isProperty(terrain)) continue;
    const team = map.players[owner]?.team ?? owner;
    held.set(team, (held.get(team) ?? 0) + 1);
  }
  const from = Math.max(MIN_CAPTURE_LIMIT, ...[...held.values()].map((n) => n + 1));
  const properties = map.tiles.filter((t) => isProperty(t.terrain)).length;
  return from > properties ? [] : range(from, properties, 1);
}

type Choices = { [K in MatchRule]: (map: MapDef, base: GameId, own: MatchRules[K]) => MatchRules[K][] };

const CHOICES: Choices = {
  fog: () => [false, true],
  weather: (_map, base, own) => weathers(base, own),
  startingFunds: (_map, _base, own) => (own === null ? [null, ...STARTING_FUNDS] : withOwn(STARTING_FUNDS, own)),
  fundsPerProperty: (_map, _base, own) => withOwn(FUNDS_PER_PROPERTY, own),
  dayLimit: (_map, _base, own) => offThen(DAY_LIMITS, own),
  captureLimit: (map, _base, own) => offThen(captureLimits(map), own),
  powers: () => [false, true],
};

/** The values the line of `rule` walks through on `map`, played with `base`'s rules. */
export function matchRuleChoices<K extends MatchRule>(map: MapDef, base: GameId, rule: K): MatchRules[K][] {
  return CHOICES[rule](map, base, matchRulesOf(map)[rule]);
}

/** `rules` with `rule` set to the choice written `value` (the setup window walks its values as text). */
export function pickMatchRule(rules: MatchRules, map: MapDef, base: GameId, rule: MatchRule, value: string): MatchRules {
  const choice = matchRuleChoices(map, base, rule).find((v) => String(v) === value);
  return choice === undefined ? rules : { ...rules, [rule]: choice };
}

function setWeather(map: MapDef, weather: MatchRules['weather']): void {
  delete map.weather;
  delete map.randomWeather;
  if (weather === 'random') map.randomWeather = true;
  else if (weather !== 'clear') map.weather = weather;
}

/**
 * CO powers off: every meter locked (AW1 stores it so). A Dual Strike tag partner brings its own meter at a
 * swap, which the lock does not reach, so the ruleset's switch is set too.
 */
function setPowers(map: MapDef, on: boolean): void {
  map.players = map.players.map(({ powerLocked: _locked, ...p }) => (on ? p : { ...p, powerLocked: true }));
  const { powers: _powers, ...general } = map.rules.custom?.general ?? {};
  const { general: _general, ...others } = map.rules.custom ?? {};
  const custom = { ...others, ...(on ? (Object.keys(general).length ? { general } : {}) : { general: { ...general, powers: false } }) };
  const { custom: _custom, ...choice } = map.rules;
  map.rules = Object.keys(custom).length ? { ...choice, custom } : choice;
}

/**
 * `map` played with `rules`: a copy in which only the changed rules are written, or `map` itself when none
 * is (saves and leaderboards read the map).
 */
export function withMatchRules(map: MapDef, rules: MatchRules): MapDef {
  if (!matchRulesChanged(map, rules)) return map;
  const own = matchRulesOf(map);
  const out: MapDef = { ...map };
  if (rules.fog !== own.fog) out.fog = rules.fog;
  if (rules.weather !== own.weather) setWeather(out, rules.weather);
  if (rules.startingFunds !== own.startingFunds && rules.startingFunds !== null) {
    out.startingFunds = rules.startingFunds;
    out.players = out.players.map(({ funds: _own, ...p }) => p);
  }
  if (rules.fundsPerProperty !== own.fundsPerProperty) out.fundsPerProperty = rules.fundsPerProperty;
  for (const k of ['dayLimit', 'captureLimit'] as const) {
    const limit = rules[k];
    if (limit === own[k]) continue;
    if (limit === null) delete out[k];
    else out[k] = limit;
  }
  if (rules.powers !== own.powers) setPowers(out, rules.powers);
  return out;
}
