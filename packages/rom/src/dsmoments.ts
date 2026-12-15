import type { DialogueWhen, MapDef } from '@awm/engine';
import { moveDestCheck, noUnitTypeCheck, objectCountCheck, tileOwnerTests } from './arm.js';
import { codeSignature } from './armsig.js';
import { TERRAIN_CODES } from './ds.js';
import { OBJECT_KIND, type DsCode } from './dsscript.js';
import { UNITS } from './gba.js';

/**
 * The test functions of Dual Strike's dialogue triggers (overlay 1, ARM), as dialogue moments:
 * recognised by code signature (`codeSignature`: the same code relinked in the European build) or
 * by their shape (`arm.ts`), so nothing about a map is written here (docs/research/scripts-audit.md § 5).
 */

/**
 * By signature (sturmds names; US addresses): all the turn's player's units out of fuel
 * (0x02350708); one of their Stealths at half its fuel or less (0x02351174), or the selected one
 * (0x02351268); every one of the player's units has waited (Ov001_AllCurrentPlayerUnitsWaited,
 * 0x0235066c); the acting unit is a Carrier that has waited (ActingUnit_IsWaitedCarrier,
 * 0x023512ec); an Oozium on a tile in the player's sight (Map_HasOoziumOnMarkedTile, 0x02351444:
 * MapTiles.unk_2338, the sight grid UnitShowTask_CheckVisible reads).
 */
const DS_STATE_TESTS: Record<number, DialogueWhen> = {
  0x044ef1f3: { type: 'fuel' },
  0x8f8bd3b3: { type: 'fuel', unit: 'stealth', half: true },
  0xe7b619a8: { type: 'fuel', unit: 'stealth', half: true },
  0x51ac8c45: { type: 'allActed' },
  0x94a17ab1: { type: 'acted', unit: 'carrier' },
  0x3db863ee: { type: 'sees', unit: 'oozium' },
};

/**
 * Owners 1-based as the scripts count them: one player (`of`), or the players of exactly one
 * team ("owner 1 or 2" where players 1 and 2 are allies): `team`. Null otherwise.
 */
function ownersOf(owners: number[], players: MapDef['players']): { of: number; team?: true } | null {
  const of = owners[0]! - 1;
  if (owners.some((o) => o < 1 || o > players.length)) return null;
  if (owners.length === 1) return { of };
  const team = (i: number) => players[i]?.team ?? i + 1;
  const mates = players.map((_, i) => i).filter((i) => team(i) === team(of));
  const set = new Set(owners.map((o) => o - 1));
  return mates.length === set.size && mates.every((i) => set.has(i)) ? { of, team: true } : null;
}

/** The moment test function `fn` stands for, or undefined when it is not one we know. */
export function stateTestOf(code: DsCode, fn: number, players: MapDef['players']): DialogueWhen | undefined {
  const img = code.at(fn);
  if (!img) return undefined;
  const signature = codeSignature(img, fn);
  const known = signature === null ? undefined : DS_STATE_TESTS[signature];
  if (known) return known;
  // Before the fixed tiles: a destination test reads a tile through the same row table.
  const dest = moveDestCheck(img, fn);
  if (dest) {
    const terrain = TERRAIN_CODES[dest.terrain];
    const who = ownersOf(dest.owners, players);
    return terrain && who ? { type: 'moveEnd', terrain, ...who } : undefined;
  }
  const tiles = tileOwnerTests(img, fn);
  if (tiles) {
    const who = ownersOf(tiles[0]!.owners, players);
    const same = tiles.every((t) => t.owners.join() === tiles[0]!.owners.join());
    return who && same ? { type: 'owns', tiles: tiles.map(({ x, y }) => ({ x, y })), ...who } : undefined;
  }
  const none = noUnitTypeCheck(img, fn);
  if (none) {
    const unit = UNITS[none.type];
    return unit && none.player >= 1 && none.player <= players.length ? { type: 'noUnit', unit, of: none.player - 1 } : undefined;
  }
  const count = objectCountCheck(img, fn);
  const kind = count && OBJECT_KIND[count.kind];
  return count && kind ? { type: 'structures', kind, count: count.count, ...(count.full ? { full: true } : {}) } : undefined;
}
