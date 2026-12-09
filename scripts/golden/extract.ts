// Golden check of the ROM readers: a stable hash of everything readRom (and readSave) return for
// the ROMs in roms/ (git-ignored; see CLAUDE.md to get them). Only hashes are printed: no ROM data.
// Usage: npm run golden:extract > /tmp/extract.txt && diff scripts/golden/reference/extract.txt /tmp/extract.txt
// A difference means the extraction changed: bump the version of the reader concerned (EXTRACT_VERSION).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readRom, readSave, EXTRACT_VERSION, type RomLanguage } from '@awm/rom';

const root = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '');
function stable(x: unknown): string {
  const hash = createHash('sha256');
  const seen = new Set<unknown>();
  const walk = (v: unknown, path: string): void => {
    if (v === null || typeof v !== 'object') { hash.update(path + '=' + (typeof v === 'number' && Number.isNaN(v) ? 'NaN' : String(v)) + ';'); return; }
    if (ArrayBuffer.isView(v)) { hash.update(path + ':' + v.constructor.name + ':'); hash.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); hash.update(';'); return; }
    if (v instanceof ArrayBuffer) { hash.update(path + ':AB:'); hash.update(new Uint8Array(v)); return; }
    if (seen.has(v)) { hash.update(path + '=<cycle>;'); return; }
    seen.add(v);
    if (Array.isArray(v)) { hash.update(path + '[' + v.length + ']'); v.forEach((e, i) => walk(e, path + '.' + i)); return; }
    if (v instanceof Map) { hash.update(path + 'Map'); for (const [k, e] of v) walk(e, path + '.' + String(k)); return; }
    if (v instanceof Set) { hash.update(path + 'Set'); let i = 0; for (const e of v) walk(e, path + '.' + i++); return; }
    for (const k of Object.keys(v as object).sort()) walk((v as Record<string, unknown>)[k], path + '.' + k);
  };
  walk(x, '');
  return hash.digest('hex');
}
console.log('EXTRACT_VERSION', EXTRACT_VERSION);
const kits = [];
for (const file of ['AdvanceWars1.gba', 'AdvanceWars2.gba', 'AdvanceWars3.nds']) {
  const p = `${root}/roms/${file}`;
  if (!existsSync(p)) continue;
  const steps: string[] = [];
  const info = readRom(new Uint8Array(readFileSync(p)), (s) => steps.push(s));
  if (info.kit) kits.push(info.kit);
  const { missions, art, sound, battle, ui, languages, language, ...rest } = info;
  // English-only ROMs (all of North America) have nothing to say here; another language set is hashed with the header.
  const texts = languages.length === 1 && language === 'en' ? {} : { languages, language };
  console.log(file, 'steps', steps.join(','), 'missions', missions.length, 'playable', missions.filter((m) => m.playable).length);
  console.log(file, 'header', stable({ ...rest, ...texts }));
  console.log(file, 'missions', stable(missions));
  console.log(file, 'art', stable(art ?? null));
  console.log(file, 'sound', stable(sound ?? null));
  console.log(file, 'battle', stable(battle ?? null));
  console.log(file, 'ui', stable(ui ?? null));
}
// European ROMs: their own lines; what depends on the language (header, missions, battle kit) once per language.
const EUROPE: [string, RomLanguage[]][] = [['AdvanceWars3-EU.nds', ['en', 'fr', 'de', 'es', 'it']]];
for (const [file, languages] of EUROPE) {
  const p = `${root}/roms/${file}`;
  if (!existsSync(p)) continue;
  const bytes = new Uint8Array(readFileSync(p));
  languages.forEach((language, i) => {
    const steps: string[] = [];
    const { missions, art, sound, battle, ui, ...rest } = readRom(bytes, (s) => steps.push(s), { language });
    const tag = `${file}[${language}]`;
    if (i === 0) console.log(file, 'steps', steps.join(','), 'missions', missions.length, 'playable', missions.filter((m) => m.playable).length);
    console.log(tag, 'header', stable(rest));
    console.log(tag, 'missions', stable(missions));
    console.log(tag, 'battle', stable(battle ?? null));
    if (i > 0) return;
    console.log(file, 'art', stable(art ?? null));
    console.log(file, 'sound', stable(sound ?? null));
    console.log(file, 'ui', stable(ui ?? null));
  });
}
for (const file of ['AdvanceWars1.sav', 'AdvanceWars2.sav', 'AdvanceWars3.sav']) {
  const p = `${root}/roms/${file}`;
  if (!existsSync(p)) continue;
  console.log(file, 'save', stable(readSave(new Uint8Array(readFileSync(p)), kits)));
}
