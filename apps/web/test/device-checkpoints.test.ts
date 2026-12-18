import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ann, openDevice, startBattle } from './device-battle.js';
import { keepCheckpoint, keptCheckpoint } from '../src/online/device-checkpoints.js';
import { openDatabase } from '../src/idb.js';

/** The checkpoint a device kept of a battle between devices: read back as written, per battle and player, bounded, and never trusted. */

async function checkpointOfAnn() {
  const { as, map, id } = await startBattle(false);
  const session = await openDevice(as(ann), id, map, 1);
  return { checkpoint: session.checkpoint(), id };
}

/** Puts a value in the store as it holds a record, to stand for what an older version or another tab left there. */
async function putRaw(record: unknown): Promise<void> {
  const db = await openDatabase('awm-match-devices', 1, (d) => d.createObjectStore('checkpoints', { keyPath: 'id' }));
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('checkpoints', 'readwrite');
    tx.objectStore('checkpoints').put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

afterEach(() => vi.restoreAllMocks());

describe('the checkpoint kept on this device', () => {
  it('reads back what it wrote, with the seat it was kept for', async () => {
    const { checkpoint, id } = await checkpointOfAnn();
    await keepCheckpoint(id, 'u-ann', 1, checkpoint);
    expect(await keptCheckpoint(id, 'u-ann')).toEqual({ seat: 1, checkpoint });
  });

  it('keeps one checkpoint per battle and per player', async () => {
    const { checkpoint, id } = await checkpointOfAnn();
    await keepCheckpoint(id, 'u-ann', 1, checkpoint);
    expect(await keptCheckpoint('another-battle', 'u-ann')).toBeNull();
    expect(await keptCheckpoint(id, 'u-bob')).toBeNull();
    await keepCheckpoint(id, 'u-ann', 1, { ...checkpoint, seq: checkpoint.seq + 1 });
    expect((await keptCheckpoint(id, 'u-ann'))?.checkpoint.seq).toBe(checkpoint.seq + 1);
  });

  it('answers none for a value it cannot read', async () => {
    const { checkpoint } = await checkpointOfAnn();
    await putRaw({ id: 'm1/u', at: 1, seat: 1, checkpoint: { seq: 'x' } });
    await putRaw({ id: 'm2/u', at: 1, seat: 1, checkpoint: { ...checkpoint, progress: null } });
    await putRaw({ id: 'm3/u', at: 1, checkpoint });
    await putRaw({ id: 'm4/u', at: 1, seat: 1 });
    await putRaw({ id: 'm5/u', at: 1, seat: 1, checkpoint: 'text' });
    for (const m of ['m1', 'm2', 'm3', 'm4', 'm5']) expect(await keptCheckpoint(`${m}`, 'u'), m).toBeNull();
  });

  it('forgets the least recently kept battles beyond its bound', async () => {
    const { checkpoint } = await checkpointOfAnn();
    // Later than what the tests before kept, so that the 20 newest are these.
    let now = Date.now() + 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now++);
    for (let n = 0; n < 25; n++) await keepCheckpoint(`battle-${n}`, 'u-ann', 1, checkpoint);
    expect(await keptCheckpoint('battle-0', 'u-ann')).toBeNull();
    expect(await keptCheckpoint('battle-4', 'u-ann')).toBeNull();
    expect(await keptCheckpoint('battle-5', 'u-ann')).not.toBeNull();
    expect(await keptCheckpoint('battle-24', 'u-ann')).not.toBeNull();
  });
});
