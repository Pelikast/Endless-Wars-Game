/** Draws a challenge's plan from its seed: family, game, size, options and the two sides. */
import type { GameId, Weather } from '@awm/engine';
import { drawSides } from './cos.js';
import { Draw } from './random.js';
import type { Economy, Family, GenerateOptions, Plan, SizeClass } from './types.js';

const FAMILY_WEIGHTS: Record<Family, number> = { plains: 16, highlands: 14, river: 16, coast: 16, islands: 12, passes: 12, battle: 14 };
const BASE_WEIGHTS: Record<GameId, number> = { aw1: 25, aw2: 40, awds: 35 };
const ECONOMY_WEIGHTS: Record<Economy, number> = { poor: 15, normal: 65, rich: 20 };

/** Width and height ranges of each size, landscape; a vertical map swaps them within the same bounds. */
const SIZES: Record<SizeClass, { width: [number, number]; height: [number, number] }> = {
  small: { width: [11, 14], height: [8, 11] },
  medium: { width: [15, 17], height: [10, 13] },
};

const SMALL_SHARE = 55;

/** The map's dimensions, facing and symmetry, within what the family's shapes can take. */
function drawShape(draw: Draw, family: Family, size: SizeClass): Pick<Plan, 'width' | 'height' | 'vertical' | 'symmetry'> {
  const width = draw.between(...SIZES[size].width);
  const height = draw.between(...SIZES[size].height);
  const vertical = width - height <= 3 && draw.chance(30);
  let length = vertical ? height : width;
  let symmetry: Plan['symmetry'] = draw.chance(55) ? 'rotate' : 'mirror';
  // Two rivers and their no man's land need a long board.
  if (family === 'river' && length < 14) symmetry = 'rotate';
  // A single line through the centre of a turning board only closes on an odd length.
  if (symmetry === 'rotate' && (family === 'river' || family === 'passes') && length % 2 === 0) length -= 1;
  return { width: vertical ? width : length, height: vertical ? length : height, vertical, symmetry };
}

function drawWeather(draw: Draw, base: GameId): Weather {
  if (draw.chance(78)) return 'clear';
  return draw.pick<Weather>(base === 'awds' ? ['rain', 'snow', 'sandstorm'] : ['rain', 'snow']);
}

export function drawPlan(seed: number, options: GenerateOptions = {}): Plan {
  const draw = new Draw(seed);
  const family = options.family ?? draw.weighted(FAMILY_WEIGHTS);
  const base = options.base ?? draw.weighted(BASE_WEIGHTS);
  const size = family === 'islands' ? 'medium' : (options.size ?? (draw.chance(SMALL_SHARE) ? 'small' : 'medium'));
  const { symmetry, ...shape } = drawShape(draw, family, size);
  const battle = family === 'battle';
  return {
    seed,
    family,
    base,
    size,
    ...shape,
    symmetry,
    flipAlong: draw.chance(50),
    flipAcross: draw.chance(50),
    economy: battle ? 'normal' : draw.weighted(ECONOMY_WEIGHTS),
    // Mostly on small maps: the computer thinks several times longer in fog, and its trials with it.
    fog: draw.chance(size === 'small' ? 30 : 6),
    weather: drawWeather(draw, base),
    silos: base !== 'aw1' && draw.chance(22),
    comTowers: base === 'awds' && draw.chance(30),
    airports: family === 'islands' || draw.chance(battle ? 10 : 30),
    ...drawSides(draw, base),
  };
}
