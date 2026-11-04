import type { SaveSlot } from '@awm/online';
import { loadRecords, saveRecords } from '../records.js';
import { loadGame, saveGame } from '../settings.js';
import { localJson } from '../storage.js';
import type { SlotData } from './progress.js';
import type { SlotMeta } from './reconcile.js';

/**
 * The device's side of the cloud saves: the slots' data where the game keeps
 * them (`awm.save`, `awm.records`, unchanged) and what the device knows of
 * each slot's cloud copy (`awm.cloud`).
 */

/** Everything the cloud saves read and write on the device (a fake in tests). */
export interface LocalSlots {
  read<S extends SaveSlot>(slot: S): SlotData[S];
  write<S extends SaveSlot>(slot: S, data: SlotData[S]): void;
  meta(slot: SaveSlot): SlotMeta;
  setMeta(slot: SaveSlot, meta: SlotMeta): void;
}

const metaStore = localJson<unknown>('awm.cloud');

const isMeta = (v: unknown): v is SlotMeta => {
  if (!v || typeof v !== 'object') return false;
  const m = v as Partial<Record<keyof SlotMeta, unknown>>;
  return Number.isSafeInteger(m.revision) && typeof m.pending === 'boolean' && (m.user === null || typeof m.user === 'string');
};

/** Whether a slot holds anything worth sending. */
const hasData = (slot: SaveSlot, data: SlotData[SaveSlot]): boolean => (slot === 'game' ? data !== null : Object.keys(data ?? {}).length > 0);

/** Where the game keeps each slot's data. */
const STORES: { [S in SaveSlot]: { load(): SlotData[S]; save(data: SlotData[S]): void } } = {
  game: { load: loadGame, save: saveGame },
  records: { load: loadRecords, save: saveRecords },
};

export class DeviceSlots implements LocalSlots {
  read<S extends SaveSlot>(slot: S): SlotData[S] {
    return STORES[slot].load();
  }
  write<S extends SaveSlot>(slot: S, data: SlotData[S]): void {
    STORES[slot].save(data);
  }
  /** Progress kept before cloud saves existed counts as written on this device, not yet sent. */
  meta(slot: SaveSlot): SlotMeta {
    const all = metaStore.load();
    const m = all && typeof all === 'object' ? (all as Record<string, unknown>)[slot] : undefined;
    if (isMeta(m)) return m;
    const pending = hasData(slot, this.read(slot));
    return { revision: pending ? 1 : 0, pending, user: null };
  }
  setMeta(slot: SaveSlot, meta: SlotMeta): void {
    const all = metaStore.load();
    metaStore.save({ ...(all && typeof all === 'object' ? all : {}), [slot]: meta });
  }
}
