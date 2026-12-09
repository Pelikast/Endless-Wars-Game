import type { GameId } from '@awm/engine';
import type { RomLanguage } from '@awm/rom';
import { BYTES, ROMS, transact } from './db.js';

/**
 * The player's ROM files, kept on this device only so that what is extracted
 * from them can be read again when a reader changes (nothing is ever sent).
 * The bytes go to the origin private file system (OPFS) when the browser has
 * it, else to IndexedDB. Where the File System Access API exists, the file's
 * handle is kept too, to remember where the file is on the disk.
 */
export interface RomRecord {
  game: GameId;
  /** File name as the player picked it. */
  name: string;
  size: number;
  /** Header title and game code. */
  title: string;
  code: string;
  addedAt: number;
  /** Where the copy is: the private file system or IndexedDB. */
  where: 'opfs' | 'idb';
  /** `EXTRACT_VERSION` of what was last extracted from it ('' while it is being read). */
  extracted: string;
  /** Languages the ROM holds, and the one its kits were extracted in; absent on records from before (English only). */
  languages?: RomLanguage[];
  language?: RomLanguage;
  handle?: FileSystemFileHandle;
}

const fileName = (game: GameId) => `rom-${game}.bin`;

async function opfsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return (await navigator.storage?.getDirectory?.()) ?? null;
  } catch {
    return null;
  }
}

/** Asks the browser not to clear the site's data under storage pressure (best effort). */
export async function persistStorage(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** The ROMs kept on this device, oldest first. */
export async function listRoms(): Promise<RomRecord[]> {
  try {
    const list = (await transact<RomRecord[]>([ROMS], 'readonly', (t) => t.objectStore(ROMS).getAll())) ?? [];
    return list.sort((a, b) => a.addedAt - b.addedAt);
  } catch {
    return [];
  }
}

export async function putRomRecord(rec: RomRecord): Promise<void> {
  await transact([ROMS], 'readwrite', (t) => void t.objectStore(ROMS).put(rec));
}

/**
 * Keeps a copy of a ROM (replacing the one of the same game). Tries the private
 * file system first, then IndexedDB. Throws when neither can hold it.
 */
export async function keepRom(
  meta: Omit<RomRecord, 'where' | 'extracted' | 'addedAt'>,
  bytes: Uint8Array,
): Promise<RomRecord> {
  const old = (await listRoms()).find((r) => r.game === meta.game);
  let where: RomRecord['where'] = 'idb';
  const dir = await opfsDir();
  if (dir) {
    try {
      const file = await dir.getFileHandle(fileName(meta.game), { create: true });
      const out = await file.createWritable();
      await out.write(bytes as Uint8Array<ArrayBuffer>);
      await out.close();
      where = 'opfs';
    } catch {
      // Safari before 17 has no createWritable on the main thread: IndexedDB below.
    }
  }
  if (where === 'idb') await transact([BYTES], 'readwrite', (t) => void t.objectStore(BYTES).put(new Blob([bytes as Uint8Array<ArrayBuffer>]), meta.game));
  else await transact([BYTES], 'readwrite', (t) => void t.objectStore(BYTES).delete(meta.game)).catch(() => {});
  const rec: RomRecord = { ...meta, where, extracted: '', addedAt: old?.addedAt ?? Date.now() };
  if (!rec.handle) delete rec.handle;
  await putRomRecord(rec);
  void persistStorage();
  return rec;
}

/** Bytes of a kept ROM: the local copy, else the remembered file (asking for permission). */
export async function readRomBytes(rec: RomRecord, ask = false): Promise<Uint8Array | null> {
  try {
    if (rec.where === 'opfs') {
      const dir = await opfsDir();
      const file = await dir?.getFileHandle(fileName(rec.game));
      if (file) return new Uint8Array(await (await file.getFile()).arrayBuffer());
    } else {
      const blob = await transact<Blob>([BYTES], 'readonly', (t) => t.objectStore(BYTES).get(rec.game));
      if (blob) return new Uint8Array(await blob.arrayBuffer());
    }
  } catch {
    // The copy is gone (site data cleared): try the file itself.
  }
  const h = rec.handle as (FileSystemFileHandle & { queryPermission?(o: object): Promise<string>; requestPermission?(o: object): Promise<string> }) | undefined;
  if (!h) return null;
  try {
    let state = (await h.queryPermission?.({ mode: 'read' })) ?? 'granted';
    // Asking needs a user gesture: only when the player pressed a button.
    if (state !== 'granted' && ask) state = (await h.requestPermission?.({ mode: 'read' })) ?? 'denied';
    if (state !== 'granted') return null;
    return new Uint8Array(await (await h.getFile()).arrayBuffer());
  } catch {
    return null;
  }
}

/** Forgets a ROM: its copy and its record (the kits extracted from it are cleared by the caller). */
export async function forgetRom(game: GameId): Promise<void> {
  const dir = await opfsDir();
  await dir?.removeEntry(fileName(game)).catch(() => {});
  await transact([ROMS, BYTES], 'readwrite', (t) => {
    t.objectStore(ROMS).delete(game);
    t.objectStore(BYTES).delete(game);
  });
}
