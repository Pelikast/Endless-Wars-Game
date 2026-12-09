import { GAME_RULES, type MapDef, type MapEvent } from '@awm/engine';
import { GbaRom, longestRun, lz77, lz77Size } from './bytes.js';
import { ARMIES, COS, DEFAULT_CO, decodeTiles, isUnitList, mapTileIds, readUnits, validArmies } from './gba.js';
import { factoryEvents, findFactoryRecords, readAw2Script } from './aw2script.js';
import { hardTest, readAw2Dialogues, triggerScripts } from './gbadialogue.js';
import { findTileLists, HANDLED_STRUCTURES, toMapStructures } from './structures.js';
import { addProfiles, findProfileTables, type ProfileTables } from './gbaai.js';
import { RomError, withRank, type MissionGroup, type MissionIssue, type RomMission } from './types.js';

/**
 * Advance Wars 2 map table (0x085C77A0 in the US ROM, 0x5C bytes per entry,
 * entry 0 unused). Field names follow the aw2bhr decompilation
 * (struct Unk085C77A0); details in docs/research/README.md.
 */
const STRIDE = 0x5c;
const F = {
  events: 0x04,
  /** Script run before the first turn (the objectives, told by a CO). */
  briefing: 0x08,
  name: 0x14,
  fog: 0x17,
  players: 0x18,
  category: 0x1a,
  /** Speed par days, normal then hard (sub_080263A4). */
  par: 0x20,
  dayLimit: 0x24,
  /** Campaign mission number: the AI profile's selector row; 0 lets the facility mix pick it (sub_08061788). */
  aiMission: 0x27,
  maps: 0x2c,
  units: 0x34,
  cos: 0x3c,
  armies: 0x40,
  teams: 0x44,
  /** Countdown (state) and interval (startState) of the cannons and lasers (sub_0803E3D8). */
  structureCountdown: 0x1c,
  structureInterval: 0x1e,
  chapter: 0x58,
} as const;
/** Text id of "Plain", used to find the string table. */
const TEXT_PLAIN = 0x92c;

function isEntry(rom: GbaRom, off: number): boolean {
  const map = rom.ptrAt(off + F.maps);
  if (map === null) return false;
  const size = lz77Size(rom, map);
  if (size < 6 || size > 0x4000) return false;
  const players = rom.u8(off + F.players);
  return players >= 2 && players <= 4 && validArmies(rom, off + F.armies, players);
}

/** Finds the longest run of valid entries; returns the file offset of entry 1 and the count. */
export function findTable(rom: GbaRom): { start: number; count: number } | null {
  const best = longestRun(rom, STRIDE, (off) => isEntry(rom, off));
  return best && best.count >= 20 ? best : null;
}

/** File offset of the string table (text id 0), found through a pointer to the English "Plain" (id `TEXT_PLAIN`). */
export function findTextTable(rom: GbaRom): number | null {
  const enc = [0, ...'Plain'.split('').map((c) => c.charCodeAt(0)), 0];
  for (let at = rom.find(enc); at !== -1; at = rom.find(enc, at + 1)) {
    const addr = GbaRom.BASE + at + 1;
    const pat = [addr & 0xff, (addr >> 8) & 0xff, (addr >> 16) & 0xff, addr >>> 24];
    const loc = rom.find(pat);
    if (loc !== -1 && loc % 4 === 0) return loc - TEXT_PLAIN * 4;
  }
  return null;
}

function group(category: number): MissionGroup | null {
  if (category === 1) return 'campaign';
  if (category === 7) return 'warRoom';
  if (category >= 2 && category <= 6) return 'versus';
  return null;
}

/**
 * `tileTable` is the ROM's tile id -> terrain table (`findTileTable`); `onMap` sees each map's raw
 * tile ids (the graphics reader learns from them how the game draws terrain).
 */
export function readAw2(rom: GbaRom, tileTable: Uint8Array | null, onMap?: (ids: Uint16Array, w: number, h: number) => void): RomMission[] {
  const table = findTable(rom);
  if (!table || !tileTable) throw new RomError('tablesNotFound', 'AW2 map table not found');
  const texts = findTextTable(rom);
  // The volcano's two tile lists, picked by the day's low bit (sub_0803ED60).
  const volcano = findTileLists(rom, 2, false);
  // Campaign entries are contiguous; the AI's mission records (factory production) follow their order.
  const campaign = [...Array(table.count).keys()].filter((i) => group(rom.u16(table.start + i * STRIDE + F.category)) === 'campaign');
  const firstCampaign = campaign.length ? campaign[0]! + 1 : 0;
  const records = campaign.length ? findFactoryRecords(rom, firstCampaign, campaign.length) : null;
  const textOf = (id: number) => {
    const p = texts === null ? null : rom.ptrAt(texts + id * 4);
    return p === null ? null : rom.cString(p, 2000);
  };
  const hardFn = hardTest(rom, campaign.flatMap((i) => triggerScripts(rom, rom.ptrAt(table.start + i * STRIDE + F.events))));
  const ctx: Ctx = { tileTable, volcano, records, firstCampaign, onMap, textOf, hardTest: hardFn, profiles: findProfileTables(rom, 'aw2') };
  const missions: RomMission[] = [];
  // After the last chapter, the campaign goes back to Orange Star: those entries
  // replace its missions in the hard campaign (Advance Campaign) and only exist there.
  const seenChapters = new Set<number>();
  let lastChapter = -1;
  let revisit = false;
  for (let i = 0; i < table.count; i++) {
    const e = table.start + i * STRIDE;
    const index = i + 1;
    const g = group(rom.u16(e + F.category));
    if (!g) continue;
    const textPtr = texts === null ? null : rom.ptrAt(texts + rom.u16(e + F.name) * 4);
    const name = (textPtr !== null ? rom.cString(textPtr).trim() : '') || `Map ${index}`;
    if (g === 'campaign') {
      const chapter = rom.u8(e + F.chapter);
      if (chapter !== lastChapter && seenChapters.has(chapter)) revisit = true;
      seenChapters.add(chapter);
      lastChapter = chapter;
    }
    const replacement = g === 'campaign' && revisit;
    for (const hard of g === 'campaign' ? (replacement ? [true] : [false, true]) : [false]) {
      const m = readEntry(rom, e, index, g, name, hard, ctx);
      if (!m) continue;
      // Hard campaign: keep only entries whose map or units differ.
      if (hard && !replacement) {
        const sameAs = (f: number) => [0, rom.u32(e + f)].includes(rom.u32(e + f + 4));
        if (sameAs(F.maps) && sameAs(F.units)) continue;
      }
      missions.push(m);
    }
  }
  return missions;
}

interface Ctx {
  tileTable: Uint8Array;
  volcano: [number, number][][] | null;
  /** AI mission records (factory production tables), and the map index of the first one. */
  records: number | null;
  firstCampaign: number;
  onMap?: ((ids: Uint16Array, w: number, h: number) => void) | undefined;
  textOf: (id: number) => string | null;
  /** The hard campaign's test in the scripts (op 0x1e). */
  hardTest: number | null;
  profiles: ProfileTables | null;
}

function readEntry(rom: GbaRom, e: number, index: number, g: MissionGroup, name: string, hard: boolean, ctx: Ctx): RomMission | null {
  const { tileTable, volcano } = ctx;
  const issues: MissionIssue[] = [];
  const mapPtr = (hard ? rom.ptrAt(e + F.maps + 4) : null) ?? rom.ptrAt(e + F.maps)!;
  const raw = lz77(rom, mapPtr);
  if (!raw || raw.length < 2) return null;
  const w = raw[0]!;
  const h = raw[1]!;
  if (w === 0 || h === 0 || raw.length < 2 + w * h * 2) return null;
  const ids = mapTileIds(raw, 2, w * h);
  ctx.onMap?.(ids, w, h);

  const playerCount = rom.u8(e + F.players);
  const { tiles, structures } = decodeTiles(ids, w, tileTable, playerCount);

  // No list in this difficulty: the mission starts without units (sub_080196C0 deploys
  // nothing and no campaign script deploys any); each side builds.
  const unitsOff = rom.ptrAt(e + F.units + (hard ? 4 : 0));
  const units = unitsOff !== null && isUnitList(rom, unitsOff) ? readUnits(rom, 'aw2', unitsOff, playerCount, w, h) : [];

  const coChoice: number[] = [];
  const players: MapDef['players'] = [];
  for (let s = 0; s < playerCount; s++) {
    const army = ARMIES[rom.u8(e + F.armies + s)] ?? 'orangeStar';
    const coId = rom.u8(e + F.cos + s);
    const co = COS[coId];
    if (!co) coChoice.push(s);
    players.push({ army, team: rom.u8(e + F.teams + s) || s + 1, co: `aw2:${co ?? DEFAULT_CO[army]}` });
  }
  const mission = rom.u8(e + F.aiMission);
  if (ctx.profiles) addProfiles(rom, ctx.profiles, mission ? { row: mission, base: null } : null, { tiles, players });

  const placed = toMapStructures(structures, players, {
    countdown: rom.u16(e + F.structureCountdown),
    interval: rom.u16(e + F.structureInterval),
    upInterval: GAME_RULES.aw2.structures?.blackCannon?.upInterval,
    volcano: () => volcano,
  });
  const dayLimit = rom.u16(e + F.dayLimit);
  const script = g === 'campaign' ? readAw2Script(rom, rom.ptrAt(e + F.events)) : null;
  const objectives = script?.objectives ?? [];
  if (g === 'campaign' && dayLimit && !objectives.some((o) => o.type === 'day')) issues.push({ type: 'dayLimit', days: dayLimit });
  if (script?.unread) issues.push({ type: 'objectiveUnread', count: script.unread });
  if (script?.deploys) issues.push({ type: 'scripted' });
  // Factory production (sub_080607E8), from the AI's mission record.
  const events: MapEvent[] = [];
  const factory = placed.find((p) => p.type === 'factory');
  const rec = ctx.records !== null && g === 'campaign' ? ctx.records + (index - ctx.firstCampaign) * 0x30 : null;
  const prodTable = rec !== null && rom.u8(rec) === (index & 0xff) ? rom.ptrAt(rec + (hard ? 0x28 : 0x24)) : null;
  if (factory && factory.owner !== undefined && prodTable !== null) events.push(...factoryEvents(rom, prodTable, factory, factory.owner, w, h));
  const left = [...new Set(structures.map((s) => s.kind))].filter(
    (k) => (!HANDLED_STRUCTURES.has(k) && !(k === 'factory' && events.length)) || (k === 'volcano' && !placed.some((p) => p.targets)),
  );
  if (left.length) issues.push({ type: 'structures', kinds: left });

  // Dialogue: kept on the device only (`rom`), never published.
  const briefing = rom.u32(e + F.briefing);
  const talk =
    g === 'campaign'
      ? readAw2Dialogues(rom, rom.isPtr(briefing) ? briefing : null, rom.ptrAt(e + F.events), {
          game: 'aw2',
          map: { width: w, height: h, players },
          hard,
          hardTest: ctx.hardTest,
          textOf: ctx.textOf,
        })
      : null;

  const map: MapDef = {
    formatVersion: 1,
    name,
    width: w,
    height: h,
    tiles,
    units,
    ...(placed.length ? { structures: placed } : {}),
    players,
    rules: { base: 'aw2' },
    fog: rom.u8(e + F.fog) !== 0,
    // Versus maps keep their day limit (the engine's day-limit victory).
    ...(g !== 'campaign' && dayLimit ? { dayLimit } : {}),
    ...(objectives.length ? { objectives } : {}),
    ...(events.length ? { events } : {}),
    ...(talk?.dialogues.length ? { dialogues: talk.dialogues } : {}),
    // Dual Strike flags its campaign maps so that the computer never breaks a pipe seam (MapHeader.unk_42,
    // func_0209dec0); AW2's seams are the campaign's objectives (Liberation, Factory Blues, The Hunt's End,
    // Great Sea Battle), which Black Hole does not break for the player: the same for its campaign.
    ...(g === 'campaign' ? { aiSparesSeams: true } : {}),
  };
  const chapter = ARMIES[rom.u8(e + F.chapter)];
  // sub_080346FC: in the campaign every army but Black Hole is the player's (controller 1), the allies
  // too; Black Hole is the computer's (2). No campaign script changes a controller (op 0x1f).
  const humans = g === 'campaign' ? players.flatMap((p, s) => (s > 0 && p.army !== 'blackHole' ? [s] : [])) : [];
  return {
    id: `aw2:${index}${hard ? ':hard' : ''}`,
    game: 'aw2',
    group: g,
    ...(g === 'campaign' && chapter ? { chapter } : {}),
    index,
    name,
    hard,
    map,
    coChoice,
    ...(humans.length ? { humans } : {}),
    structures,
    issues,
    playable: true,
    ...withRank(g, rom.u16(e + F.par + (hard ? 2 : 0))),
  };
}
