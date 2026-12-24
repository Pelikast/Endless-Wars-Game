import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { missionContentOf, missionHash } from '@awm/online';
import { readRom } from '@awm/rom';

// One game, two regions: the ranked missions and versus maps of the European Dual Strike share the North American
// leaderboards when their content (what the server replays) hashes the same.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const US = romPath('AdvanceWars3.nds');
const EU = romPath('AdvanceWars3-EU.nds');

/** Leaderboard fingerprint of every mission that has one, by id. */
async function fingerprints(file: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const m of readRom(new Uint8Array(readFileSync(file))).missions) {
    const content = missionContentOf(m);
    if (content) out.set(m.id, await missionHash(content));
  }
  return out;
}

describe.skipIf(!existsSync(US) || !existsSync(EU))('the European Dual Strike on the leaderboards', () => {
  it('has a board for the same missions as the North American build, with the same content but two War Room maps', async () => {
    const us = await fingerprints(US);
    const eu = await fingerprints(EU);
    expect([...eu.keys()]).toEqual([...us.keys()]);
    // 100 ranked missions and 138 versus maps.
    expect(us.size).toBe(238);
    // War Room maps 160 and 172 are one and two columns of sea wider in the European build
    // (docs/research/regions.md § 8.3): each content has its own leaderboard (owner's decision,
    // 09/12/2026; `mission_leaderboard` with the hash of the asker's ROM).
    expect([...us.keys()].filter((id) => us.get(id) !== eu.get(id))).toEqual(['awds:160', 'awds:172']);
  });
});
