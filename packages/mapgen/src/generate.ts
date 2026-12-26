/** From a seed to a challenge: a plan, then layouts until one passes the checks. */
import { GAME_RULES, isProperty, resolveRuleset, type MapDef, type MapTile, type Ruleset } from '@awm/engine';
import { advantage, roughen } from './balance.js';
import { layoutProblems } from './checks.js';
import { drawLandscape } from './families.js';
import { compensate, deploy, reinforce } from './forces.js';
import { Board, type Spot } from './grid.js';
import { drawPlan } from './plan.js';
import { Draw } from './random.js';
import { layRoads } from './roads.js';
import { placeHq, placeProperties } from './sites.js';
import { MAX_HANDICAP, type Challenge, type Economy, type Features, type GenerateOptions, type Plan } from './types.js';

/** Layouts that tip the board further than this towards one army are drawn again. */
const MAX_ADVANTAGE = 0.15;
const ATTEMPTS = 60;
/** The war chest that goes with the strongest reinforcement, so it also builds faster. */
const HANDICAP_FUNDS = 6000;
const FUNDS: Record<Economy, number | undefined> = { poor: 500, normal: undefined, rich: 1500 };

/** A board tile's place on the finished map: flipped, then turned upright when the armies face top to bottom. */
function place(plan: Plan, board: Board, u: number, v: number): [number, number] {
  const a = plan.flipAlong ? board.length - 1 - u : u;
  const c = plan.flipAcross ? board.width - 1 - v : v;
  return plan.vertical ? [c, a] : [a, c];
}

function toMapDef(plan: Plan, board: Board, handicap: number): MapDef {
  const tiles = new Array<MapTile>(plan.width * plan.height);
  for (const [u, v] of board.spots()) {
    const [x, y] = place(plan, board, u, v);
    const { terrain, owner } = board.get(u, v);
    tiles[y * plan.width + x] = isProperty(terrain) ? { terrain, owner } : { terrain };
  }
  const units = board.units.map((unit) => {
    const [x, y] = place(plan, board, unit.u, unit.v);
    return { type: unit.type, owner: unit.owner, x, y };
  });
  const [army, other] = plan.armies;
  const funds = FUNDS[plan.economy];
  const chest = (owner: number) => (Math.abs(handicap) === MAX_HANDICAP && (handicap > 0 ? 0 : 1) === owner ? { funds: HANDICAP_FUNDS } : {});
  return {
    formatVersion: 1,
    name: `Challenge ${plan.seed}`,
    width: plan.width,
    height: plan.height,
    tiles,
    units,
    players: [
      { army, co: plan.cos[0], ...chest(0) },
      { army: other, co: plan.cos[1], ai: true, ...chest(1) },
    ],
    rules: { base: plan.base },
    ...(plan.fog ? { fog: true } : {}),
    ...(plan.weather !== 'clear' ? { weather: plan.weather } : {}),
    ...(funds ? { fundsPerProperty: funds } : {}),
  };
}

interface Layout {
  board: Board;
  map: MapDef;
  advantage: number;
}

/** One layout of the plan; null when it cannot be laid out or tips too far. */
function layout(plan: Plan, rules: Ruleset, draw: Draw): Layout | null {
  const length = plan.vertical ? plan.height : plan.width;
  const board = new Board(length, plan.vertical ? plan.width : plan.height, plan.symmetry);
  const { crossings } = drawLandscape(board, draw, plan);
  const hq = placeHq(board, draw, plan);
  if (!hq) return null;
  placeProperties(board, draw, plan, rules, hq);
  layRoads(board, draw, hq, crossings);
  deploy(board, draw, plan, rules);
  roughen(board, draw);
  if (draw.chance(65)) compensate(board, draw, rules);
  const hqs: [Spot, Spot] = [hq, board.partner(...hq)];
  const edge = advantage(board, rules, hqs);
  return Math.abs(edge) <= MAX_ADVANTAGE ? { board, map: toMapDef(plan, board, 0), advantage: Math.round(edge * 1000) / 1000 } : null;
}

/** The first coherent layout of a plan, with the handicap's reinforcements added to it: the layout itself never depends on them. */
function firstCoherent(seed: number, redraw: number, plan: Plan, handicap: number): { map: MapDef; advantage: number } | null {
  const rules = resolveRuleset({ base: plan.base }, GAME_RULES);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const draw = new Draw(seed, 1 + attempt + redraw * ATTEMPTS);
    const made = layout(plan, rules, draw);
    if (!made || layoutProblems(made.map).length) continue;
    if (!handicap) return made;
    if (!reinforce(made.board, draw, rules, handicap)) continue;
    const map = toMapDef(plan, made.board, handicap);
    if (!layoutProblems(map).length) return { map, advantage: made.advantage };
  }
  return null;
}

function features(plan: Plan, map: MapDef): Features {
  const has = (terrain: string) => map.tiles.some((t) => t.terrain === terrain);
  const { family, base, size, width, height, cos, economy, fog, weather } = plan;
  return { family, base, size, width, height, cos, economy, fog, weather, silos: has('silo'), comTowers: has('comTower'), airports: has('airport'), ports: has('port'), predeployed: map.units.length > 1 };
}

/** The challenge of a seed: the same seed (and options) always gives the same map. */
export function generateChallenge(seed: number, options: GenerateOptions = {}): Challenge {
  const handicap = Math.max(-MAX_HANDICAP, Math.min(MAX_HANDICAP, options.handicap ?? 0));
  // A plan whose every layout fails is redrawn, keeping the seed as the challenge's name.
  for (let redraw = 0; redraw < 5; redraw++) {
    const plan = { ...drawPlan((seed + redraw * 0x1000003) >>> 0, options), seed };
    const made = firstCoherent(seed, redraw, plan, handicap);
    if (made) return { seed, map: made.map, family: plan.family, features: features(plan, made.map), advantage: made.advantage, handicap };
  }
  throw new Error(`no coherent map for seed ${seed}`);
}
