import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { missionContentOf, missionHash } from '@awm/online';
import { readRom, type RomLanguage } from '@awm/rom';

// One leaderboard per mission whatever the region or the language of the player's ROM: the
// fingerprint of a ranked mission (what the server keeps) has no text, so it must be the same.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));

/** Each ranked mission's leaderboard fingerprint, by mission id. */
async function fingerprints(file: string, language?: RomLanguage): Promise<Map<string, string>> {
  const info = readRom(new Uint8Array(readFileSync(romPath(file))), () => {}, language ? { language } : {});
  const out = new Map<string, string>();
  for (const m of info.missions) {
    const content = missionContentOf(m);
    if (content) out.set(m.id, await missionHash(content));
  }
  return out;
}

describe.skipIf(!['AdvanceWars2.gba', 'AdvanceWars2-EU.gba'].every((f) => existsSync(romPath(f))))('Advance Wars 2 in Europe and in North America', () => {
  it('every ranked mission has the same leaderboard content, in each of the European languages', async () => {
    const us = await fingerprints('AdvanceWars2.gba');
    expect(us.size).toBe(98);
    for (const language of ['en', 'fr', 'de', 'es', 'it'] as const) {
      expect(await fingerprints('AdvanceWars2-EU.gba', language), language).toEqual(us);
    }
  }, 60_000);
});
