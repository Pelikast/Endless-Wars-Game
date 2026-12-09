import 'fake-indexeddb/auto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { EXTRACT_VERSION, RomError } from '@awm/rom';
import { bootScreen, devBoard, devBypass, legacyGames, mainRomGame } from '../src/ui/boot.js';
import { forgetRom, keepRom, listRoms, putRomRecord, readRomBytes } from '../src/rom/files.js';
import { clearGame, extractedGames, loadArt, loadMissions } from '../src/rom/store.js';
import { importRom, reextractStale, staleRoms, unpack } from '../src/rom/import.js';
import { isZip, zipEntries } from '../src/rom/zip.js';

/** The settings that matter to reading a ROM: Automatic texts, English interface. */
const english = { romLang: 'auto', lang: 'en' } as const;
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));

describe('boot guard', () => {
  it('opens on the import screen only when no game is on the device', () => {
    expect(bootScreen({ roms: [], extracted: [], bypass: false })).toBe('import');
    expect(bootScreen({ roms: ['aw2'], extracted: [], bypass: false })).toBe('title');
    // Players from before the ROMs were kept: their kits still count.
    expect(bootScreen({ roms: [], extracted: ['awds'], bypass: false })).toBe('title');
    // Tests and development go straight to the menu.
    expect(bootScreen({ roms: [], extracted: [], bypass: true })).toBe('menu');
    expect(legacyGames({ roms: ['aw2'], extracted: ['aw2', 'awds'], bypass: false })).toEqual(['awds']);
    expect(devBypass('?dev=norom')).toBe(true);
    expect(devBypass('?dev=1')).toBe(false);
    // The HD-2D board for one visit, with or without ROMs.
    expect(devBoard('?dev=hd2d')).toBe('hd2d');
    expect(devBoard('?dev=norom&dev=hd2d')).toBe('hd2d');
    expect(devBoard('?dev=classic')).toBe('classic');
    expect(devBypass('?dev=norom&dev=hd2d')).toBe(true);
    expect(devBoard('?dev=norom')).toBeNull();
  });

  it('picks the main ROM: the choice if still there, else the first imported', () => {
    const roms = [
      { game: 'awds' as const, addedAt: 20 },
      { game: 'aw1' as const, addedAt: 10 },
    ];
    expect(mainRomGame(roms, [], null)).toBe('aw1');
    expect(mainRomGame(roms, [], 'awds')).toBe('awds');
    expect(mainRomGame(roms, [], 'aw2')).toBe('aw1');
    expect(mainRomGame([], ['aw2'], null)).toBe('aw2');
    expect(mainRomGame([], [], 'aw2')).toBeNull();
  });
});

describe('ROM files', () => {
  it('keeps a ROM on the device (IndexedDB without OPFS), reads it back and forgets it', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    const rec = await keepRom({ game: 'aw1', name: 'a.gba', size: 5, title: 'T', code: 'AWRE' }, bytes);
    expect(rec.where).toBe('idb');
    expect((await listRoms()).map((r) => r.game)).toEqual(['aw1']);
    expect([...(await readRomBytes(rec))!]).toEqual([1, 2, 3, 4, 5]);
    // A new copy of the same game keeps its place in the order.
    const again = await keepRom({ game: 'aw1', name: 'b.gba', size: 5, title: 'T', code: 'AWRE' }, bytes);
    expect(again.addedAt).toBe(rec.addedAt);
    expect(staleRoms([again], english).length).toBe(1);
    expect(staleRoms([{ ...again, extracted: EXTRACT_VERSION }], english).length).toBe(0);
    await forgetRom('aw1');
    expect(await listRoms()).toEqual([]);
    expect(await readRomBytes(rec)).toBeNull();
  });

  it('takes the game out of a zip (stored or deflated)', async () => {
    const zip = (name: string, data: Uint8Array, deflate: boolean) => {
      const packed = deflate ? new Uint8Array(deflateRawSync(data)) : data;
      const n = new TextEncoder().encode(name);
      const local = new Uint8Array(30 + n.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(8, deflate ? 8 : 0, true);
      lv.setUint32(18, packed.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, n.length, true);
      local.set(n, 30);
      const central = new Uint8Array(46 + n.length);
      const cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(10, deflate ? 8 : 0, true);
      cv.setUint32(20, packed.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, n.length, true);
      cv.setUint32(42, 0, true);
      central.set(n, 46);
      const end = new Uint8Array(22);
      const ev = new DataView(end.buffer);
      ev.setUint32(0, 0x06054b50, true);
      ev.setUint16(10, 1, true);
      ev.setUint32(16, local.length + packed.length, true);
      return new Uint8Array([...local, ...packed, ...central, ...end]);
    };
    const data = new Uint8Array(1000).map((_, i) => i % 7);
    for (const deflate of [false, true]) {
      const z = zip('dir/Game.nds', data, deflate);
      expect(isZip(z)).toBe(true);
      expect(zipEntries(z).map((e) => e.name)).toEqual(['dir/Game.nds']);
      const out = await unpack('x.zip', z);
      expect(out.name).toBe('Game.nds');
      expect([...out.bytes]).toEqual([...data]);
    }
    expect((await unpack('a.gba', data)).bytes).toBe(data);
    // A damaged archive is refused with a RomError, never read as a partial game.
    for (const deflate of [false, true]) {
      const cut = zip('Game.gba', data, deflate);
      // Half of the entry's data, then the central directory moved up to follow it.
      const kept = 30 + 8 + (new DataView(cut.buffer).getUint32(18, true) >> 1);
      const short = new Uint8Array([...cut.subarray(0, kept), ...cut.subarray(cut.length - 22 - 46 - 8)]);
      new DataView(short.buffer).setUint32(short.length - 22 + 16, kept, true);
      expect(zipEntries(short).map((e) => e.name)).toEqual(['Game.gba']);
      await expect(unpack('x.zip', short)).rejects.toBeInstanceOf(RomError);
      const far = zip('Game.gba', data, deflate);
      new DataView(far.buffer).setUint32(far.length - 22 - 46 - 8 + 42, 0x7fffffff, true);
      await expect(unpack('x.zip', far)).rejects.toBeInstanceOf(RomError);
    }
    // A bomb: 64 MiB of zeros (about 64 KiB packed) announced as 1000 bytes. It is refused, and the
    // inflating stops near the announced size instead of filling memory with the whole entry first.
    const bomb = zip('Game.nds', new Uint8Array(64 << 20), true);
    new DataView(bomb.buffer).setUint32(bomb.length - 22 - 46 - 8 + 24, 1000, true);
    const Real = globalThis.DecompressionStream;
    let inflated = 0;
    const counting = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        inflated += chunk.length;
        out.enqueue(chunk);
      },
    });
    vi.stubGlobal('DecompressionStream', function (format: CompressionFormat) {
      const real = new Real(format);
      return { writable: real.writable, readable: real.readable.pipeThrough(counting) };
    });
    try {
      await expect(unpack('x.zip', bomb)).rejects.toBeInstanceOf(RomError);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(inflated).toBeGreaterThan(0);
    expect(inflated).toBeLessThan(4 << 20);
    // An entry announcing more than any cartridge holds is refused before anything is read.
    const huge = zip('Game.nds', data, false);
    new DataView(huge.buffer).setUint32(huge.length - 22 - 46 - 8 + 24, 0xffffffff, true);
    await expect(unpack('x.zip', huge)).rejects.toThrow('too large');
  });

  it('keeps nothing of a file it refuses: another region, or a header of ours over unreadable data', async () => {
    const gba = (code: string) => {
      const b = new Uint8Array(0x100000);
      b[0xb2] = 0x96;
      b.set(new TextEncoder().encode(`ADVANCEWARS2${code}`), 0xa0);
      return b;
    };
    const refused = async (bytes: Uint8Array) => importRom({ name: 'x.gba', bytes }, english).then(() => null, (e: unknown) => (e instanceof RomError ? e.code : e));
    expect(await refused(gba('AW2J'))).toBe('unsupported');
    expect(await refused(gba('ZZZE'))).toBe('unknown');
    // Before, the file was kept before it was read: a failed read left a game with no missions behind.
    expect(await refused(gba('AW2E'))).toBe('tablesNotFound');
    expect(await listRoms()).toEqual([]);
    expect(await extractedGames()).toEqual([]);
  });

  it.skipIf(!existsSync(romPath('AdvanceWars1.gba')))('imports a ROM, then reads it again by itself when a reader changes', async () => {
    const steps: string[] = [];
    const bytes = new Uint8Array(readFileSync(romPath('AdvanceWars1.gba')));
    const r = await importRom({ name: 'AdvanceWars1.gba', bytes }, english, (s) => steps.push(s));
    expect(r.game).toBe('aw1');
    expect(r.kept).toBe(true);
    expect(steps).toEqual(['reading', 'missions', 'art', 'sound', 'saving']);
    expect(await extractedGames()).toContain('aw1');
    expect((await listRoms())[0]!.extracted).toBe(EXTRACT_VERSION);
    // What the reader found about languages is kept with the record: a North American ROM is English only.
    expect(await listRoms()).toMatchObject([{ languages: ['en'], language: 'en' }]);
    expect((await loadMissions()).length).toBe(r.missions);
    // An older version extracted it: read again from the kept copy, without asking.
    await putRomRecord({ ...(await listRoms())[0]!, extracted: 'old' });
    const seen: string[] = [];
    const done = await reextractStale(english, (g) => seen.push(g));
    expect(done).toEqual({ updated: ['aw1'], missing: [] });
    expect(seen).toContain('aw1');
    expect((await listRoms())[0]!.extracted).toBe(EXTRACT_VERSION);
    expect((await loadArt()).map((k) => k.game)).toEqual(['aw1']);
    await clearGame('aw1');
    await forgetRom('aw1');
    expect(await extractedGames()).toEqual([]);
  }, 60_000);
});
