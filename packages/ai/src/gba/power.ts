import { canUsePower, playerAt, powerCost, type Action } from '@awm/engine';
import { DsRng, mix } from '../ds/random.js';
import type { Turn } from './context.js';

/**
 * CO power checks (docs/research/gba-ai/power.md): AW2 sub_0805DB70 (Super
 * first if the CO's hook agrees, else the CO Power past a share of the way to
 * the Super and a `rand % 100` under the CO's chance), AW1 0x080648BC (no
 * Super, no draw). Eagle's restart of the phases is
 * turn.ts `afterPower`'s (AW2's replay takes every refreshed unit again from the first phase). Every CO's
 * numbers and hook were checked against power.md in session 55.
 */

/** Which check of the turn: the first (phase 0), a middle one (AW2 phase 4) or the last (AW2 17, AW1 16; fog 21 / 20). */
export type Check = 'first' | 'middle' | 'last';

/** AW2 CO table +0x17 pct, +0x18 chance, +0x1C hook. */
interface Aw2Co {
  pct: number;
  chance: number;
  hook: 'first' | 'andy' | 'olaf' | 'eagle' | 'always';
}

const AW2: Record<string, Aw2Co> = {
  sonja: { pct: 15, chance: 70, hook: 'first' }, sensei: { pct: 15, chance: 70, hook: 'first' }, lash: { pct: 10, chance: 70, hook: 'first' },
  hachi: { pct: 20, chance: 90, hook: 'first' }, sturm: { pct: 0, chance: 0, hook: 'first' }, adder: { pct: 35, chance: 95, hook: 'first' },
  andy: { pct: 25, chance: 95, hook: 'andy' }, olaf: { pct: 15, chance: 70, hook: 'olaf' }, eagle: { pct: 15, chance: 70, hook: 'eagle' },
  drake: { pct: 35, chance: 95, hook: 'always' }, hawke: { pct: 25, chance: 95, hook: 'always' },
};
/** Nell, Max, Sami, Grit, Kanbei, Flak, Colin, Jess. */
const AW2_DEFAULT: Aw2Co = { pct: 25, chance: 95, hook: 'first' };

/** Salt of the power checks' stream. */
const POWER = 11;

/** A unit at 90 HP or less; AW1's walk of the slots counts the carried ones too (ShouldUsePowerToRepair 0x08063274). */
const hurtUnit = (t: Turn) => t.s.units.some((u) => u.owner === t.me && (t.game === 'aw1' || u.carriedBy === null) && u.hp <= 90);

/**
 * ShouldAiUseSnowPower 0x080632D4: not while it snows, except under a weather mode that holds it (2 fixed by a mission's
 * script, 3 chosen in the rules): the map's own weather, not clear and never drawn (MapDef.randomWeather is mode 1).
 */
const aw1SnowAllowed = ({ s }: Turn) => s.weather !== 'snow' || (!s.randomWeather && s.defaultWeather !== 'clear');

/** AW2 hooks sub_0805C1C4 (first check), sub_0805C208 (Andy), sub_0805C268 (Olaf: not while snowing), sub_0805C1D8 (Eagle), sub_0805C1C0 (Drake, Hawke). */
function aw2Hook(t: Turn, co: Aw2Co, check: Check, superPower: boolean): boolean {
  switch (co.hook) {
    case 'first':
      return check === 'first';
    case 'andy':
      return check === 'first' && hurtUnit(t);
    case 'olaf':
      return t.s.weather !== 'snow';
    case 'eagle':
      return superPower ? check === 'last' : check === 'first';
    case 'always':
      return true;
  }
}

/** AW1 hooks 0x08063248 (first check), 0x08063274 (Andy), 0x080632D4 (Olaf), 0x0806325C (Eagle: the second check only). */
function aw1Hook(t: Turn, id: string, check: Check): boolean {
  if (id === 'eagle') return check === 'last';
  if (check !== 'first') return false;
  if (id === 'andy') return hurtUnit(t);
  return id !== 'olaf' || aw1SnowAllowed(t);
}

/** The power this check uses, or null. `index` is the check's phase (its draw comes from a stream of the turn, the phase and the power state). */
export function tryUsePower(t: Turn, check: Check, index: number, pass: number): Action | null {
  const { s, rules, me } = t;
  const co = playerAt(s, me).co;
  if (!co) return null;
  if (t.game === 'aw1') return canUsePower(s, rules, me, 'power') && aw1Hook(t, co.id, check) ? { type: 'power', which: 'power' } : null;
  const table = AW2[co.id] ?? AW2_DEFAULT;
  if (canUsePower(s, rules, me, 'superPower') && aw2Hook(t, table, check, true)) return { type: 'power', which: 'superPower' };
  if (!canUsePower(s, rules, me, 'power')) return null;
  const cost = powerCost(s, rules, me, 'power');
  const threshold = cost + Math.trunc(((powerCost(s, rules, me, 'superPower') - cost) * table.pct) / 100);
  if (playerAt(s, me).charge < threshold) return null;
  const draw = new DsRng(mix(t.seed, POWER, index, pass)).below(100);
  return draw < table.chance && aw2Hook(t, table, check, false) ? { type: 'power', which: 'power' } : null;
}
