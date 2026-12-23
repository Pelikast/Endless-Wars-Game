import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyAction, createGame, GAME_RULES, parseMapFile, resolveRuleset, type MapDef, type Objective } from '@awm/engine';
import { readRom, type RomInfo } from '../src/index.js';

// The end conditions of AW1's missions, read from their unit lists and setup scripts (aw1goals.ts).
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));

/** "2 mech, 1 sub": how many of each, in the order they first appear. */
const counted = (names: string[]) => [...new Set(names)].map((n) => `${names.filter((x) => x === n).length} ${n}`).join(', ');

/** An objective with the units it names by type (and place, when it names one). */
function words(o: Objective, map: MapDef): string {
  const unit = (i: number) => `${map.units[i]?.type} ${map.units[i]?.x},${map.units[i]?.y} of ${map.units[i]?.owner}`;
  if (o.type === 'protectUnit') return `keep ${o.player}: ${unit(o.unit)}`;
  // A group by its count of each type only: the whole army's places are the map's, not a rule.
  if (o.type === 'protectGroup') return `keep one of ${o.player}: ${counted(o.units.map((i) => `${map.units[i]?.type} of ${map.units[i]?.owner}`))}`;
  if (o.type === 'day') return `${o.player} wins on day ${o.day}${o.turn === undefined ? '' : ` (turn of ${o.turn})`}`;
  return o.type;
}

/** Normal difficulty's goals by map (players from 0: 0 is the person). */
const GOALS: Record<number, string[]> = {
  125: ['keep 0: tCopter 11,2 of 0', 'keep 0: lander 5,7 of 0'],
  133: ['0 wins on day 6'],
  135: ['keep one of 0: 2 mech of 0, 2 infantry of 0, 2 cruiser of 0, 2 sub of 0, 2 battleship of 0, 2 lander of 0'],
  139: ['keep one of 0: 2 mech of 0, 2 infantry of 0, 2 mdTank of 0, 1 cruiser of 0, 3 sub of 0, 1 battleship of 0, 2 lander of 0'],
  150: ['keep 0: missiles 4,8 of 0', '0 wins on day 10'],
  151: ['1 wins on day 15'],
  152: ['keep 0: lander 9,13 of 0', 'keep 0: lander 4,15 of 0'],
  156: ['keep 1: lander 11,12 of 1'],
  158: ['keep 0: infantry 15,7 of 0', '0 wins on day 8'],
};
/** The Advance Campaign's: the same, but for the groups (no flag there) and 156's Lander. */
const HARD_GOALS: Record<number, string[]> = { ...GOALS, 135: [], 139: [], 156: ['keep 1: lander 12,6 of 1'] };

for (const rom of ['AdvanceWars1.gba', 'AdvanceWars1-EU.gba']) {
  describe.skipIf(!existsSync(romPath(rom)))(`AW1 mission goals (${rom})`, () => {
    let info: RomInfo;
    beforeAll(() => {
      info = readRom(new Uint8Array(readFileSync(romPath(rom))));
    });
    const mapOf = (id: string) => info.missions.find((m) => m.id === id)!.map;

    it('reads the essential units, the groups and the day limits, and no other objective', () => {
      const listed = info.missions.filter((m) => m.game === 'aw1');
      for (const m of listed) {
        const expected = (m.hard ? HARD_GOALS : GOALS)[m.index] ?? [];
        expect((m.map.objectives ?? []).map((o) => words(o, m.map)), m.id).toEqual(expected);
      }
      for (const index of Object.keys(GOALS)) expect(listed.some((m) => m.index === Number(index)), index).toBe(true);
      // Lander's missions exist in both difficulties, each with its own place.
      expect(mapOf('aw1:156:hard').objectives).toHaveLength(1);
      // 128's tutorial ends its mission from its guided part: no day limit.
      expect(mapOf('aw1:128').objectives).toBeUndefined();
    });

    it('switches the rout off on 156 only', () => {
      expect(info.missions.filter((m) => m.map.noRout).map((m) => m.id)).toEqual(['aw1:156', 'aw1:156:hard']);
    });

    it('gives maps a map file keeps whole', () => {
      for (const index of Object.keys(GOALS)) {
        const map = mapOf(`aw1:${index}`);
        const read = parseMapFile(JSON.stringify(map));
        expect([read.objectives, read.noRout], index).toEqual([map.objectives, map.noRout]);
      }
    });

    it('plays 156: the Lander lost ends it, every other unit lost does not', () => {
      const map = mapOf('aw1:156');
      const start = () => {
        const rules = resolveRuleset(map.rules, GAME_RULES);
        return { s: createGame(map, rules, 1), rules };
      };
      const lost = start();
      // Its fuel gone, the Lander sinks as its turn starts.
      lost.s.units.find((u) => u.owner === 1 && u.type === 'lander')!.fuel = 0;
      applyAction(lost.s, lost.rules, { type: 'endTurn' });
      expect(lost.s.winnerTeam).toBe(lost.s.players[0]!.team);

      for (const owner of [0, 1]) {
        const g = start();
        g.s.units = g.s.units.filter((u) => u.owner !== owner || (owner === 1 && u.type === 'lander'));
        g.s.stats.unitsLost[owner] = 1;
        applyAction(g.s, g.rules, { type: 'endTurn' });
        expect(g.s.winnerTeam, `units of ${owner} gone`).toBeNull();
      }
    });
  });
}
