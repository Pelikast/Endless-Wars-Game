// Developer probe of one ROM (docs/research/regions.md): what each stage of the readers finds in it, run
// stage by stage past readRom's North American gate, each failure reported on its own line. Prints counts,
// addresses, sizes, hashes and DS file names only: no text, picture or sound of the ROM.
// Usage: npm run -s rom:probe -- <rom file> [--missions] [--files] [--language <code>] [--lane n]
//   --missions  one line per mission: id, group and the leaderboard fingerprint (missionHash) when ranked
//   --language  GBA: the language to read the texts in (one of the version's, readRom's choice otherwise)
//   --files     DS only: every file of the file system with its size and a short hash
//   --lane n    DS only: read the texts in language lane n (the game's language index; default 0)
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { missionContentOf, missionHash } from '@awm/online';
import { checkPlayable, GbaRom, identifyRom, isRomLanguage, languageChoice, NdsRom, readDsBattle, readDsSound, readDsUi, readGbaSound, RomError, type RomMission } from '@awm/rom';
import { findTable as findAw1Table, readAw1 } from '../packages/rom/src/aw1.js';
import { findTable as findAw2Table, readAw2 } from '../packages/rom/src/aw2.js';
import { readDs } from '../packages/rom/src/ds.js';
import { dsModules } from '../packages/rom/src/dsmodules.js';
import { readDsArt } from '../packages/rom/src/dsart.js';
import { readDsWalk } from '../packages/rom/src/dswalk.js';
import { findTileTable } from '../packages/rom/src/gba.js';
import { findProfileTables } from '../packages/rom/src/gbaai.js';
import { readAw1Art, readAw2Art } from '../packages/rom/src/gbaart.js';
import { readGbaPortraits } from '../packages/rom/src/gbaportraits.js';
import { readGbaMeteor } from '../packages/rom/src/gbameteor.js';
import { findTextTable } from '../packages/rom/src/gbatext.js';
import { lz77File } from '../packages/rom/src/nds.js';

type Maps = [Uint16Array, number, number][];

const hex = (v: number) => `0x${v.toString(16).toUpperCase().padStart(8, '0')}`;
const hash = (b: Uint8Array | string, n = 12) => createHash('sha256').update(b).digest('hex').slice(0, n);
const count = <T>(xs: T[], key: (x: T) => string) => {
  const by = new Map<string, number>();
  for (const x of xs) by.set(key(x), (by.get(key(x)) ?? 0) + 1);
  return [...by].map(([k, n]) => `${k} ${n}`).join(', ');
};

/** Runs one stage: prints its summary, or "not found" when it returns null, or the error it throws. */
function stage<T>(name: string, run: () => T | null | undefined, summary: (v: T) => string): T | null {
  try {
    const v = run();
    console.log(`${name}: ${v === null || v === undefined ? 'not found' : summary(v)}`);
    return v ?? null;
  } catch (e) {
    console.log(`${name}: FAILED ${e instanceof RomError ? `${e.code}: ` : ''}${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** Code points above U+007E with their counts ("e9×3"): how a build encodes its letters, without the text. */
function codePoints(texts: string[]): string {
  const by = new Map<number, number>();
  for (const t of texts) {
    for (const c of t) {
      const cp = c.codePointAt(0) ?? 0;
      if (cp > 0x7e) by.set(cp, (by.get(cp) ?? 0) + 1);
    }
  }
  return by.size ? [...by].sort((a, b) => a[0] - b[0]).map(([c, n]) => `${c.toString(16)}×${n}`).join(' ') : 'none';
}

/** Counts of what the missions reader returned, then their text and the leaderboard fingerprints. */
async function reportMissions(missions: RomMission[], listEach: boolean): Promise<void> {
  const dialogues = missions.flatMap((m) => m.map.dialogues ?? []);
  const lines = dialogues.flatMap((d) => d.lines.map((l) => l.text));
  console.log(`  groups: ${count(missions, (m) => m.group + (m.hard ? ' hard' : ''))}`);
  console.log(`  playable ${missions.filter((m) => m.playable).length}, with issues ${missions.filter((m) => m.issues.length).length}, ranked ${missions.filter((m) => m.rank).length}`);
  console.log(`  names: ${missions.length}, unnamed (Map n) ${missions.filter((m) => /^Map \d+$/.test(m.name)).length}, characters ${missions.reduce((n, m) => n + m.name.length, 0)}, code points above 0x7E: ${codePoints(missions.map((m) => m.name))}`);
  console.log(`  dialogue: ${missions.filter((m) => m.map.dialogues?.length).length} missions, ${dialogues.length} scenes, ${lines.length} lines, ${lines.reduce((n, l) => n + l.length, 0)} characters, code points above 0x7E: ${codePoints(lines)}`);
  const ranked: string[] = [];
  for (const m of missions) {
    const content = missionContentOf(m);
    const fingerprint = content ? await missionHash(content) : null;
    if (fingerprint) ranked.push(`${m.id}=${fingerprint}`);
    if (listEach) console.log(`    ${m.id.padEnd(14)} ${m.group.padEnd(8)} ${fingerprint?.slice(0, 16) ?? '-'}`);
  }
  console.log(`  leaderboard fingerprints: ${ranked.length} missions, combined ${hash(ranked.join('\n'), 16)}`);
}

async function probeGba(bytes: Uint8Array, game: 'aw1' | 'aw2', code: string, listMissions: boolean, requested: string | undefined): Promise<void> {
  const rom = new GbaRom(bytes);
  const { languages, language } = languageChoice(game, code, isRomLanguage(requested) ? requested : undefined);
  const texts = { count: Math.max(1, languages.length), index: Math.max(0, languages.indexOf(language)), code: language };
  console.log(`languages: ${languages.join(', ') || 'none listed (read as one)'}; texts read in ${language} (index ${texts.index} of ${texts.count})`);
  const tiles = stage('tile table', () => findTileTable(rom), (t) => `${hex(GbaRom.BASE + rom.find(t))}, ${t.length} bytes`);
  stage('map table', () => (game === 'aw2' ? findAw2Table(rom) : findAw1Table(rom)), (t) => `${hex(GbaRom.BASE + t.start)}, ${t.count} entries`);
  // AW1's US build points at its strings; its European build, like AW2, names them by text id.
  const aw1Fields = game === 'aw1' ? findAw1Table(rom)?.fields : undefined;
  if (game === 'aw2' || aw1Fields?.textIds) {
    stage('text table', () => findTextTable(rom, texts.count), (t) => `${hex(GbaRom.BASE + t.start)}, ${t.ids} ids × ${t.languages} language${t.languages > 1 ? 's' : ''}`);
  }
  stage('AI profile tables', () => findProfileTables(rom, game, aw1Fields?.aiBase), (p) => `records ${hex(GbaRom.BASE + p.records)}, selector ${hex(GbaRom.BASE + p.selector)}, mix rows ${hex(GbaRom.BASE + p.mixRows)}${p.lastMissionMap === null ? '' : `, last mission map ${p.lastMissionMap}`}`);
  const maps: Maps = [];
  const missions = stage(
    'missions',
    () => (game === 'aw2' ? readAw2(rom, tiles, (ids, w, h) => void maps.push([ids, w, h]), texts) : readAw1(rom, tiles, (ids, w, h) => void maps.push([ids, w, h]), texts)).map(checkPlayable),
    (ms) => `${ms.length} missions, ${maps.length} maps`,
  );
  if (missions) await reportMissions(missions, listMissions);
  stage('art', () => (tiles ? (game === 'aw2' ? readAw2Art : readAw1Art)(rom, tiles, maps) : null), (a) => `${a.bgTiles.length >> 5} map tiles, ${Object.keys(a.units).length} unit types, ${Object.keys(a.tallBuildings ?? {}).length} buildings`);
  stage('dialogue portraits', () => readGbaPortraits(rom, game), (p) => `${Object.keys(p).length} faces`);
  stage('meteor', () => readGbaMeteor(rom), () => 'found');
  stage('sound', () => readGbaSound(bytes, game), (s) => `${Object.keys(s.themes).length} CO themes, ${Object.keys(s.m4aSongs).length} songs, ${s.segments.length} segments, mix rate ${s.driver.mixRate}`);
}

async function probeDs(bytes: Uint8Array, listMissions: boolean, listFiles: boolean, lane: number): Promise<void> {
  const nds = new NdsRom(bytes);
  const paths = nds.paths();
  const languages = new Map<string, number>();
  for (const p of paths) {
    const tag = /_(?:lang|cg)_([A-Z])$/.exec(p)?.[1];
    if (tag) languages.set(tag, (languages.get(tag) ?? 0) + 1);
  }
  console.log(`file system: ${paths.length} files; ${count(paths, (p) => p.split('/').slice(0, -1).join('/') || '.')}`);
  console.log(`  language-tagged files (_lang_X, _cg_X): ${[...languages].map(([l, n]) => `${l} ${n}`).join(', ') || 'none'}; /national: ${paths.filter((p) => p.startsWith('national/')).join(' ') || 'none'}`);
  for (const p of listFiles ? paths : []) {
    const data = nds.file(p);
    console.log(`    ${p} ${data ? `${data.length} ${hash(data)}` : '-'}`);
  }
  const arm9 = nds.arm9();
  console.log(`arm9: ${hex(arm9.base)}, ${arm9.size} bytes unpacked`);
  const modules = dsModules(nds);
  const role = (ov: GbaRom) =>
    [ov === modules?.data ? 'data' : '', ov === modules?.scripts ? 'scripts' : '', ...(modules?.texts ?? []).map((t, lane) => (t === ov ? `text lane ${lane}` : ''))].filter((r) => r).join(', ');
  for (let id = 0; id < 32; id++) {
    const ov = nds.overlay(id);
    if (!ov) continue;
    // dsModules decompresses its own copies: compare by load address and size.
    const same = [modules?.data, modules?.scripts, ...(modules?.texts ?? [])].find((m) => m && m.base === ov.base && m.size === ov.size && m.bytes.every((b, i) => b === ov.bytes[i]));
    console.log(`overlay ${id}: ${hex(ov.base)}, ${ov.size} bytes${same ? ` (${role(same)})` : ''}`);
  }
  stage('modules', () => modules, (m) => `map table ${hex(m.data.base + m.table.start)}, ${m.table.count} entries; text banks ${m.banks.length} of ${m.banks[0]?.strings.length ?? 0} lanes; text found for lanes ${m.texts.map((t, i) => (t ? i : null)).filter((i) => i !== null).join(' ') || 'none'}`);
  const tilesRaw = nds.file('bmap/003');
  const tiles = stage('tile table (bmap/003)', () => tilesRaw && lz77File(tilesRaw), (t) => `${t.length} bytes`);
  const maps: Maps = [];
  const missions = stage('missions', () => readDs(nds, tiles, (ids, w, h) => void maps.push([ids, w, h]), lane).map(checkPlayable), (ms) => `${ms.length} missions, ${maps.length} maps`);
  if (missions) await reportMissions(missions, listMissions);
  stage('art', () => (tiles ? readDsArt(nds, tiles, maps) : null), (a) => `${a.bgTiles.length >> 5} map tiles, ${Object.keys(a.units).length} unit types, ${Object.keys(a.tallBuildings ?? {}).length} buildings`);
  stage('unit walk', () => readDsWalk(nds), () => 'found');
  stage('sound', () => readDsSound(nds), (s) => `sdat ${s.sdat.length} bytes, ${Object.keys(s.themes).length} CO themes, ${Object.keys(s.songs).length} songs, ${Object.keys(s.effects).length} effects`);
  const battle = stage('battle', () => readDsBattle(nds, lane), (b) => `${b.textures.length} textures, ${Object.keys(b.units).length} unit types, ${b.sprites.length} sprites`);
  if (battle) {
    const some = <T>(xs: (T | null)[] | undefined) => (xs ? `${xs.filter((x) => x).length}/${xs.length}` : 'absent');
    const kits = { hud: battle.hud, capture: battle.capture, explosions: battle.explosions, shots: battle.shots, weather: battle.weather, day: battle.day, labels: battle.labels, pipe: battle.pipe };
    console.log(`  faces ${some(battle.faces)}, portraits ${some(battle.portraits)}, quotes ${battle.quotes ? `${battle.quotes.lines.length} lines, ${battle.quotes.bubbles.length} bubbles` : 'absent'}`);
    const powers = battle.powers;
    const cos = powers?.cos.filter((c) => c !== null) ?? [];
    console.log(`  powers ${powers ? `${cos.length} COs, ${cos.filter((c) => c.names.every((n) => n)).length} with both names, ${cos.reduce((n, c) => n + c.quotes.length, 0)} quotes, ${powers.font.glyphs.filter((g) => g).length} letters, super layers ${powers.superLayers ? 'yes' : 'no'}, bolt ${powers.bolt ? 'yes' : 'no'}` : 'absent'}`);
    console.log(`  power texts: code points above 0x7E: ${codePoints(cos.flatMap((c) => [...c.names, ...c.quotes]))}`);
    console.log(`  ${Object.entries(kits).map(([k, v]) => `${k} ${v ? 'yes' : 'no'}`).join(', ')}`);
  }
  stage('ui', () => readDsUi(nds, lane), (u) => `backdrop ${u.backdrop ? 'yes' : 'no'}`);
}

const [file, ...flags] = process.argv.slice(2);
if (!file) {
  console.log('usage: npm run -s rom:probe -- <rom file> [--missions] [--files] [--lane n]');
  process.exit(2);
}
const bytes = new Uint8Array(readFileSync(file));
const id = identifyRom(bytes);
console.log(`file: ${bytes.length} bytes, sha256 ${hash(bytes, 64)}`);
if (!id) {
  console.log('header: not one of our games');
  process.exit(1);
}
console.log(`header: ${id.platform}, title "${id.title}", code ${id.code}, game ${id.game}, read by readRom today: ${id.supported ? 'yes' : 'no (gate bypassed below)'}`);
const flagValue = (name: string) => flags[flags.indexOf(name) + 1];
if (id.platform === 'gba') await probeGba(bytes, id.game === 'aw2' ? 'aw2' : 'aw1', id.code, flags.includes('--missions'), flags.includes('--language') ? flagValue('--language') : undefined);
else await probeDs(bytes, flags.includes('--missions'), flags.includes('--files'), flags.includes('--lane') ? Number(flagValue('--lane')) || 0 : 0);
