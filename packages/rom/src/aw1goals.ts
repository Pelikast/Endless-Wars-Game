/**
 * The end conditions of AW1's missions beyond the rout and the HQ capture: units whose loss defeats their
 * army, day limits and maps without rout (docs/research/emulator.md § 5 (h)).
 */
import type { MapDef, Objective } from '@awm/engine';
import type { GbaRom } from './bytes.js';
import { missionWinner, walkAw1Clock } from './aw1clock.js';
import type { GbaUnitLine } from './gba.js';
import { walkScript, type GbaScriptOpts } from './gbadialogue.js';

/** Unit flags (0x0802AB00): losing any essential unit loses; a group, only its last unit. */
const ESSENTIAL = 0x40;
const GROUP = 0x80;

/**
 * Setup script op 0x20 writes `a` to settings+4, which is 3 when none runs (0x08034BFC). Bit 0: an army with
 * no unit left loses (0x08028850). Bit 1, the HQ capture (0x080287BC), is clear on the training maps 115,
 * 116 and 128 and left out: only read in the code, what a captured HQ does there is not measured.
 */
const OP_END_RULES = 0x20;
const DEFAULT_END_RULES = 3;
const ROUT = 0x01;

type ScriptPath = Pick<GbaScriptOpts, 'hard' | 'hardTest'>;

/** The goals the unit flags set, naming units by their index among `lines`. */
function guardGoals(lines: GbaUnitLine[]): Objective[] {
  const essential = lines.flatMap(({ unit, flags }, i): Objective[] => (flags & ESSENTIAL ? [{ type: 'protectUnit', player: unit.owner, unit: i }] : []));
  const owners = [...new Set(lines.filter((l) => l.flags & GROUP).map((l) => l.unit.owner))];
  const groups = owners.map((player): Objective => {
    const units = lines.flatMap(({ unit, flags }, i) => (flags & GROUP && unit.owner === player ? [i] : []));
    return { type: 'protectGroup', player, units };
  });
  return [...essential, ...groups];
}

/** The script's day limit: a wait for a turn, then the call that makes an army win (0x08018D58), met as that turn starts. */
function dayGoals(rom: GbaRom, setup: number, path: ScriptPath, players: number): Objective[] {
  const army = (p: number) => p >= 1 && p <= players;
  for (const { c, day, player } of walkAw1Clock(rom, setup, path, players)) {
    const winner = missionWinner(rom, c);
    if (winner === null) continue;
    if (day <= 1 || !army(player) || !army(winner)) return [];
    return [{ type: 'day', player: winner - 1, day, ...(player === winner ? {} : { turn: player - 1 }) }];
  }
  return [];
}

function routs(rom: GbaRom, setup: number, path: ScriptPath): boolean {
  let rules = DEFAULT_END_RULES;
  for (const { c } of walkScript(rom, setup, path)) if (c.op === OP_END_RULES) rules = c.a;
  return (rules & ROUT) !== 0;
}

/** What a mission's unit lines and setup script (an address) add to its map, for one difficulty. */
export function readAw1Goals(rom: GbaRom, setup: number, path: ScriptPath, lines: GbaUnitLine[], players: number): Pick<MapDef, 'objectives' | 'noRout'> {
  const objectives = [...guardGoals(lines), ...dayGoals(rom, setup, path, players)];
  return { ...(objectives.length ? { objectives } : {}), ...(routs(rom, setup, path) ? {} : { noRout: true }) };
}
