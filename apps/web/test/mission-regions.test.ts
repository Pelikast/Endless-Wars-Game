import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { missionContentOf, missionHash } from '@awm/online';
import { readRom, type RomLanguage } from '@awm/rom';

// One leaderboard per mission whatever the region or the language of the player's ROM: the
// fingerprint of a ranked mission (what the server keeps) has no text, so it must be the same.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));

/** The leaderboard fingerprint of each mission that has one (ranked, versus map), by mission id. */
async function fingerprints(file: string, language?: RomLanguage): Promise<Map<string, string>> {
  const info = readRom(new Uint8Array(readFileSync(romPath(file))), () => {}, language ? { language } : {});
  const out = new Map<string, string>();
  for (const m of info.missions) {
    const content = missionContentOf(m);
    if (content) out.set(m.id, await missionHash(content));
  }
  return out;
}

/** The GBA games read in both regions: their European ROM in each of its languages ranks the North American missions. */
const GAMES = [
  { title: 'Advance Wars 2', us: 'AdvanceWars2.gba', eu: 'AdvanceWars2-EU.gba', boards: 205, differ: [], languages: ['en', 'fr', 'de', 'es', 'it'] },
  // One versus map is not the same in Europe: each content has its own leaderboard.
  { title: 'Advance Wars', us: 'AdvanceWars1.gba', eu: 'AdvanceWars1-EU.gba', boards: 197, differ: ['aw1:53'], languages: ['en', 'fr', 'de', 'es'] },
] as const;

for (const game of GAMES) {
  describe.skipIf(![game.us, game.eu].every((f) => existsSync(romPath(f))))(`${game.title} in Europe and in North America`, () => {
    it('every mission with a leaderboard has the same content, in each of the European languages', async () => {
      const us = await fingerprints(game.us);
      expect(us.size).toBe(game.boards);
      for (const language of game.languages) {
        const eu = await fingerprints(game.eu, language);
        expect([...eu.keys()], language).toEqual([...us.keys()]);
        expect([...us.keys()].filter((id) => us.get(id) !== eu.get(id)), language).toEqual(game.differ);
      }
    }, 60_000);
  });
}
