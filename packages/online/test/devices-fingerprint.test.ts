import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import { checkFingerprint, mapFingerprint, sameFingerprint, type MapFingerprint } from '../src/index.js';
import { DEMO_MAPS } from './match-games.js';

/** The fingerprint of a ROM map (docs/MATCHES.md § 13.1): what a joiner's device proves it owns without the server holding the map. */

const island = (): MapDef => structuredClone(DEMO_MAPS.island!);

describe('mapFingerprint', () => {
  it('gives the same hash to the same map, whatever its name and dialogues', async () => {
    const a = await mapFingerprint('aw2', 'aw2:147:hard', 3, island());
    const renamed = { ...island(), name: 'Another name', dialogues: [] };
    const b = await mapFingerprint('aw2', 'aw2:147:hard', 3, renamed);
    expect(b).toEqual(a);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toMatchObject({ game: 'aw2', mission: 'aw2:147:hard', reader: 3 });
  });

  it('changes with a unit, however small the change', async () => {
    const a = await mapFingerprint('aw2', 'aw2:147:hard', 3, island());
    const moved = island();
    moved.units[0] = { ...moved.units[0]!, x: moved.units[0]!.x + 1 };
    const b = await mapFingerprint('aw2', 'aw2:147:hard', 3, moved);
    expect(b.hash).not.toBe(a.hash);
    expect(sameFingerprint(a, b)).toBe(false);
  });

  it('is the same only when all four fields are', async () => {
    const a = await mapFingerprint('aw2', 'aw2:147:hard', 3, island());
    expect(sameFingerprint(a, { ...a })).toBe(true);
    expect(sameFingerprint(a, { ...a, reader: 4 })).toBe(false);
    expect(sameFingerprint(a, { ...a, mission: 'aw2:147' })).toBe(false);
    expect(sameFingerprint(a, { ...a, game: 'aw1' })).toBe(false);
  });
});

describe('checkFingerprint', () => {
  const good: MapFingerprint = { game: 'awds', mission: 'awds:237', reader: 5, hash: 'ab'.repeat(32) };
  it('accepts a well-formed fingerprint and keeps only its fields', () => {
    expect(checkFingerprint(good)).toEqual(good);
    expect(checkFingerprint({ ...good, extra: 1 })).toEqual(good);
  });

  it('refuses each bad field', () => {
    for (const bad of [
      null,
      'x',
      { ...good, game: 'aw3' },
      { ...good, mission: 'aw2:147' },
      { ...good, mission: 'awds:nope' },
      { ...good, reader: 0 },
      { ...good, reader: 1001 },
      { ...good, reader: 1.5 },
      { ...good, hash: 'AB'.repeat(32) },
      { ...good, hash: 'ab'.repeat(31) },
      { ...good, hash: 7 },
    ]) {
      expect(checkFingerprint(bad)).toBeNull();
    }
  });
});
