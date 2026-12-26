import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { missionContentOf, missionHash, missionRunLevel } from '@awm/online';
import { readRom, type RomMission } from '@awm/rom';
import { nextMissionSetup } from '../src/game/next-mission.js';
import { gameSetup, missionDraft } from '../src/game/setup-draft.js';
import { DEMO_MAPS } from '../src/maps/index.js';

const island = DEMO_MAPS.island;
const map = { ...island, players: island.players.map((p, i) => ({ ...p, co: i ? 'aw1:olaf' : 'aw1:andy' })) };
const mission = (index: number, ...startCos: (string | null)[]): RomMission => ({
  id: `aw1:${index}`,
  game: 'aw1',
  group: 'campaign',
  index,
  name: `M${index}`,
  hard: false,
  map,
  coChoice: [0],
  ...(startCos.length ? { startCos } : {}),
  structures: [],
  issues: [],
  playable: true,
});

describe("a mission's own CO", () => {
  it('is the one the setup starts with, the map left as it is', () => {
    const d = missionDraft(mission(1, 'aw1:max'));
    expect(d.cos).toEqual(['aw1:max', 'aw1:olaf']);
    expect(d.map).toBe(map);
  });

  it('is given per slot, the others keeping the map CO', () => {
    expect(missionDraft(mission(1, null, 'aw1:sami')).cos).toEqual(['aw1:andy', 'aw1:sami']);
    expect(missionDraft(mission(1, 'aw1:max', 'aw1:sami')).cos).toEqual(['aw1:max', 'aw1:sami']);
  });

  it("is the map's for a mission kept from an older reader, or without one", () => {
    expect(missionDraft(mission(1)).cos).toEqual(['aw1:andy', 'aw1:olaf']);
  });

  it('follows "Next mission", whatever the last one was played with', () => {
    const list = [mission(1, 'aw1:max'), mission(2, 'aw1:sami')];
    const played = { ...gameSetup(missionDraft(list[0]!), 1), cos: ['aw1:andy', 'aw1:olaf'] };
    expect(nextMissionSetup(list, played, 2)?.cos).toEqual(['aw1:sami', 'aw1:olaf']);
  });
});

/**
 * The digest of every mission's fingerprint (`missionHash`) as the ROMs read before the missions had COs of
 * their own: another value means the leaderboards would no longer be those of the missions being played.
 */
const BOARDS: Record<string, string> = {
  'AdvanceWars1.gba': '440e3977ea822a03e98a74985ae1cbad086533f7ffb9c6c77509d1f9bde77947',
  'AdvanceWars1-EU.gba': 'fa9246245f9e0fdb7c1440c34bb7e9135757db72f7cbe71fc2df70a6334059e8',
  'AdvanceWars2.gba': '3a7cf5861708b077dba370996b7a1ecde98d1f00b35089bd761dd6ab05a274d5',
  'AdvanceWars2-EU.gba': '3a7cf5861708b077dba370996b7a1ecde98d1f00b35089bd761dd6ab05a274d5',
  'AdvanceWars3.nds': '622598374473ac8641b59a418dd08778c3351261bfa8d50f467cbb3f518ec650',
  'AdvanceWars3-EU.nds': '88221c5b242a4ce87fc2bd1b40afbe51c64e5c90f2682a8711d19b7709bac87a',
};

const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));

for (const [rom, digest] of Object.entries(BOARDS)) {
  describe.skipIf(!existsSync(romPath(rom)))(`mission leaderboards (${rom})`, () => {
    it('are the same missions, and count a game with the COs the mission starts with', async () => {
      const { missions } = readRom(new Uint8Array(readFileSync(romPath(rom))));
      const lines: string[] = [];
      for (const m of missions) {
        const content = missionContentOf(m);
        lines.push(`${m.id} ${content ? await missionHash(content) : '-'}`);
        if (content && m.startCos) expect(missionRunLevel(gameSetup(missionDraft(m), 1), content), m.id).toBe('normal');
      }
      expect(createHash('sha256').update(lines.join('\n')).digest('hex')).toBe(digest);
    }, 30_000);
  });
}
