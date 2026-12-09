import { EXTRACT_VERSION, identifyRom, readRom, RomError, type RomErrorCode, type RomInfo, type RomStep } from '@awm/rom';
import type { GameId } from '@awm/engine';
import { keepRom, listRoms, putRomRecord, readRomBytes, type RomRecord } from './files.js';
import { isOtherLanguage, preferredLanguage, type LanguageWish } from './language.js';
import { saveArt, saveBattle, saveMissions, saveSound, saveUi } from './store.js';
import { isZip, zipEntries } from './zip.js';

/** What the player sees while a ROM is imported. */
export type ImportStep = 'reading' | 'unzip' | RomStep | 'saving';

/** Order of the steps, for a progress bar. */
export const IMPORT_STEPS: ImportStep[] = ['reading', 'unzip', 'missions', 'art', 'sound', 'battle', 'saving'];

export interface Imported {
  game: GameId;
  missions: number;
  /** False when the ROM file could not be kept (full or blocked storage): its kits are, but it cannot be read again. */
  kept: boolean;
}

/** Runs readRom in a worker when the browser has them (on the main thread otherwise: tests). */
async function extract(bytes: Uint8Array, onStep: (s: ImportStep) => void, wish: LanguageWish): Promise<RomInfo> {
  const language = preferredLanguage(wish);
  if (typeof Worker === 'undefined') return readRom(bytes, onStep, language ? { language } : {});
  const { default: ExtractWorker } = await import('./extract-worker.ts?worker&inline');
  const worker: Worker = new ExtractWorker();
  try {
    return await new Promise<RomInfo>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<{ step?: RomStep; info?: RomInfo; error?: RomErrorCode }>) => {
        if (e.data.step) onStep(e.data.step);
        else if (e.data.info) resolve(e.data.info);
        else reject(new RomError(e.data.error ?? 'unknown', 'ROM not read'));
      };
      worker.onerror = () => reject(new RomError('unknown', 'ROM reader failed'));
      // A copy: the caller keeps its bytes.
      worker.postMessage(language ? { bytes, language } : { bytes });
    });
  } finally {
    worker.terminate();
  }
}

/** Keeps what was extracted (missions, save kit, graphics, music, battle screen, title and menus). */
async function saveKits(info: RomInfo): Promise<void> {
  await saveMissions(info.missions, info.kit);
  if (info.art) await saveArt(info.art);
  if (info.sound) await saveSound(info.sound);
  if (info.battle) await saveBattle(info.battle);
  if (info.ui) await saveUi(info.ui);
}

/** The game inside a file the player picked: the file itself, or the first .nds/.gba of a zip. */
export async function unpack(name: string, bytes: Uint8Array, onStep: (s: ImportStep) => void = () => {}): Promise<{ name: string; bytes: Uint8Array }> {
  if (!isZip(bytes)) return { name, bytes };
  onStep('unzip');
  const entry = zipEntries(bytes).find((e) => /\.(nds|gba)$/i.test(e.name));
  if (!entry) throw new RomError('unknown', 'No game in this archive');
  return { name: entry.name.split('/').pop() ?? entry.name, bytes: await entry.read() };
}

/** What a record says about the extraction it was kept with: the reader's version and the languages. */
const extractedAs = (info: RomInfo) => ({ extracted: EXTRACT_VERSION, languages: info.languages, language: info.language });

/**
 * Imports one file: recognised by its header, read (in a worker, its texts in the language `wish`
 * asks for when the ROM has it), then kept on the device with its kits. Throws RomError when it
 * is not one of our games ('unknown'), not a version we read ('unsupported') or cannot be read:
 * then nothing is kept, so no half-imported game is left behind.
 */
export async function importRom(
  file: { name: string; bytes: Uint8Array; handle?: FileSystemFileHandle },
  wish: LanguageWish,
  onStep: (s: ImportStep) => void = () => {},
): Promise<Imported> {
  onStep('reading');
  const { name, bytes } = await unpack(file.name, file.bytes, onStep);
  const id = identifyRom(bytes);
  if (!id) throw new RomError('unknown', 'Not one of our games');
  if (!id.supported) throw new RomError('unsupported', `Version ${id.code} is not read yet`);
  const info = await extract(bytes, onStep, wish);
  onStep('saving');
  let rec: RomRecord | null = null;
  try {
    rec = await keepRom({ game: id.game, name, size: bytes.length, title: id.title, code: id.code, ...(file.handle ? { handle: file.handle } : {}) }, bytes);
  } catch {
    // Storage full or blocked: the kits below still work on this visit.
  }
  await saveKits(info);
  if (rec) await putRomRecord({ ...rec, ...extractedAs(info) });
  return { game: info.game, missions: info.missions.length, kept: !!rec };
}

/** Kept ROMs read by an older version of the readers, or in another language than the one wanted now. */
export const staleRoms = (list: RomRecord[], wish: LanguageWish, version = EXTRACT_VERSION) => list.filter((r) => r.extracted !== version || isOtherLanguage(r, wish));

/**
 * Reads again every kept ROM whose kits are out of date (a reader changed, or the language
 * wanted for the texts did). Returns the games updated and those whose file could not be read any more.
 */
export async function reextractStale(wish: LanguageWish, onGame: (game: GameId, step: ImportStep) => void = () => {}): Promise<{ updated: GameId[]; missing: GameId[] }> {
  const updated: GameId[] = [];
  const missing: GameId[] = [];
  for (const rec of staleRoms(await listRoms(), wish)) {
    if (!(await reextract(rec, wish, (s) => onGame(rec.game, s)))) missing.push(rec.game);
    else updated.push(rec.game);
  }
  return { updated, missing };
}

/** Reads one kept ROM again (`ask`: the player pressed a button, the browser may ask for the file). */
export async function reextract(rec: RomRecord, wish: LanguageWish, onStep: (s: ImportStep) => void = () => {}, ask = false): Promise<boolean> {
  onStep('reading');
  const bytes = await readRomBytes(rec, ask);
  if (!bytes) return false;
  const info = await extract(bytes, onStep, wish);
  onStep('saving');
  await saveKits(info);
  await putRomRecord({ ...rec, ...extractedAs(info) });
  return true;
}
