import { unitStats, type Ruleset, type Unit } from '@awm/engine';

/**
 * The marks that blink on a unit short of fuel or ammunition, as each game shows them.
 *
 * AW1 and AW2 (`sub_08022618`, AW1 `0x0801FFE0`): a supply is low at a third of its maximum or
 * less; the mark sits in the tile's top-right quarter, on a 50-frame loop (`sub_0803678C`): shown
 * 40 frames then off 10, fuel then ammunition (20 frames each) when both are low.
 *
 * Dual Strike (`Map3d_DrawTileUnit`): low at half the maximum or less; the mark shares the corner
 * of the unit's badge (cargo, capture), on four 16-frame phases (`(frame & 0x30) >> 4`): two
 * showing the badge, then one for each low supply; without a badge the marks come first and the
 * corner is bare for two phases.
 */

export type Supply = 'fuel' | 'ammo';

/** What the mark's place shows for a while: a low supply, the unit's corner badge, or nothing. */
export type BlinkMark = Supply | 'badge' | null;

export interface SupplyBlink {
  /** Where the marks show: the tile's top-right quarter, or the corner badge's place, taking turns with it. */
  corner: 'topRight' | 'badge';
  /** What shows in turn, each for so many frames (60 a second), over and over. */
  steps: readonly { mark: BlinkMark; frames: number }[];
}

/** The supplies `unit` is short of by its game's rule; a unit type without a supply (no fuel tank, no main weapon) never is. */
export function lowSupplies(rules: Ruleset, unit: Pick<Unit, 'type' | 'fuel' | 'ammo'>): Supply[] {
  const stats = unitStats(rules, unit.type);
  const low = (have: number, max: number) => max !== 0 && have <= (rules.base === 'awds' ? max >> 1 : Math.floor(max / 3));
  const short: Supply[] = [];
  if (low(unit.fuel, stats.fuel)) short.push('fuel');
  if (low(unit.ammo, stats.ammo)) short.push('ammo');
  return short;
}

/** How `unit`'s supply marks blink, `badge` telling whether it shows a corner badge; null when it is short of nothing. */
export function supplyBlink(rules: Ruleset, unit: Pick<Unit, 'type' | 'fuel' | 'ammo'>, badge: boolean): SupplyBlink | null {
  const short = lowSupplies(rules, unit);
  const first = short[0];
  if (!first) return null;
  const second = short[1] ?? first;
  if (rules.base !== 'awds') {
    const shown = short.length > 1 ? [{ mark: first, frames: 20 }, { mark: second, frames: 20 }] : [{ mark: first, frames: 40 }];
    return { corner: 'topRight', steps: [...shown, { mark: null, frames: 10 }] };
  }
  const marks = [{ mark: first, frames: 16 }, { mark: second, frames: 16 }];
  return { corner: 'badge', steps: badge ? [{ mark: 'badge', frames: 32 }, ...marks] : [...marks, { mark: null, frames: 32 }] };
}

/** What `blink` shows at `frame` (60 a second, counted from any start: the loop only has to be the same for every unit). */
export function blinkMark(blink: SupplyBlink, frame: number): BlinkMark {
  let left = Math.floor(frame) % blink.steps.reduce((n, s) => n + s.frames, 0);
  for (const step of blink.steps) {
    if (left < step.frames) return step.mark;
    left -= step.frames;
  }
  return null;
}
