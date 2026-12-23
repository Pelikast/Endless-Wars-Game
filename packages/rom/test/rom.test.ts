import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset } from '@awm/engine';
import { EXTRACT_VERSION, identifyRom, NdsRom, readRom, RomError, type RomInfo } from '../src/index.js';

// Working ROMs live in roms/ (ignored by git, see CLAUDE.md). Tests skip without them
// and only check the shape of what is extracted, never its contents.
const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const load = (name: string): RomInfo | null =>
  existsSync(romPath(name)) ? readRom(new Uint8Array(readFileSync(romPath(name)))) : null;

function checkMissions(info: RomInfo) {
  for (const m of info.missions) {
    const map = m.map;
    expect(map.tiles.length, m.id).toBe(map.width * map.height);
    expect(map.players.length).toBeGreaterThanOrEqual(2);
    for (const u of map.units) {
      expect(u.owner).toBeLessThan(map.players.length);
      expect(u.x).toBeLessThan(map.width);
      expect(u.y).toBeLessThan(map.height);
    }
    for (const t of map.tiles) if (t.owner != null) expect(t.owner).toBeLessThan(map.players.length);
    const rules = resolveRuleset(map.rules, GAME_RULES);
    const s = createGame(map, rules, 1);
    expect(s.players.length).toBe(map.players.length);
  }
}

describe('readRom', () => {
  it('rejects files that are not Advance Wars ROMs', () => {
    expect(() => readRom(new Uint8Array(4096))).toThrow(RomError);
    const fake = new Uint8Array(0x200000);
    fake[0xb2] = 0x96;
    fake.set([...'ZELDA'].map((c) => c.charCodeAt(0)), 0xac);
    expect(() => readRom(fake)).toThrowError(/Unknown GBA game/);
  });

  const aw2 = load('AdvanceWars2.gba');
  it.skipIf(!aw2)('extracts the AW2 campaign, War Room and versus maps', () => {
    const info = aw2!;
    expect(info.game).toBe('aw2');
    const campaign = info.missions.filter((m) => m.group === 'campaign' && !m.hard);
    // 34 missions, and 8 that replace Orange Star's in the hard campaign only.
    expect(campaign.length).toBe(34);
    expect(new Set(info.missions.filter((m) => m.group === 'campaign').map((m) => m.index)).size).toBe(42);
    expect(info.missions.filter((m) => m.group === 'warRoom').length).toBeGreaterThan(20);
    expect(info.missions.some((m) => m.hard)).toBe(true);
    expect(campaign.some((m) => m.map.fog)).toBe(true);
    expect(campaign.filter((m) => m.structures.length > 0).length).toBeGreaterThan(10);
    expect(campaign.every((m) => m.chapter)).toBe(true);
    // Most missions deploy units from the table; the others start empty in normal mode.
    expect(campaign.filter((m) => m.map.units.length > 0).length).toBeGreaterThan(20);
    // Objectives and factory production read from the scripts and the AI records.
    expect(campaign.filter((m) => m.map.objectives?.length).length).toBeGreaterThan(15);
    expect(campaign.filter((m) => m.map.events?.some((e) => e.kind === 'factory')).length).toBeGreaterThanOrEqual(3);
    expect(campaign.every((m) => m.playable)).toBe(true);
    // Every script condition is read (Sinking Feeling: sink the enemy's battleships).
    expect(info.missions.some((m) => m.issues.some((i) => i.type === 'objectiveUnread'))).toBe(false);
    expect(campaign.some((m) => m.map.objectives?.some((o) => o.type === 'eliminateType' && o.unit === 'battleship'))).toBe(true);
    checkMissions(info);
  });

  it.skipIf(!aw2)('follows pointers when a hack moves the map table and a map', () => {
    const src = new Uint8Array(readFileSync(romPath('AdvanceWars2.gba')));
    const original = aw2!.missions.find((m) => m.group === 'campaign')!;
    // Find the table again through the first campaign entry's map pointer.
    const view = new DataView(src.buffer);
    let entry = -1;
    for (let o = 0; o < src.length - 4 && entry < 0; o += 4) {
      const p = view.getUint32(o, true);
      if (p >= 0x08000000 && p < 0x08000000 + src.length && o >= 0x2c) {
        const e = o - 0x2c;
        if (src[e + 0x1a] === 1 && src[e + 0x18] === original.map.players.length && view.getUint32(e + 0x30, true) === 0
          && view.getUint32(e + 0x34, true) !== 0 && view.getUint16(e + 0x1a, true) === 1) entry = e;
      }
    }
    expect(entry).toBeGreaterThan(0);
    // Move the whole table and the first campaign map into a 1 MB extension, wipe the originals.
    const start = entry - (original.index - 1) * 0x5c;
    const size = 200 * 0x5c;
    const rom = new Uint8Array(src.length + 0x100000);
    rom.set(src);
    const newTable = src.length + 0x1000;
    rom.set(src.subarray(start, start + size), newTable);
    rom.fill(0, start, start + size);
    const mapAt = view.getUint32(entry + 0x2c, true) - 0x08000000;
    const mapSize = (view.getUint32(mapAt, true) >>> 8) + 0x400;
    const newMap = src.length + 0x80000;
    rom.set(src.subarray(mapAt, mapAt + mapSize), newMap);
    rom.fill(0, mapAt, mapAt + 4);
    new DataView(rom.buffer).setUint32(newTable + (original.index - 1) * 0x5c + 0x2c, 0x08000000 + newMap, true);
    const moved = readRom(rom).missions.find((m) => m.id === original.id)!;
    expect(moved.map).toEqual(original.map);
  });

  const aw1 = load('AdvanceWars1.gba');
  it.skipIf(!aw1)('extracts the AW1 campaign, Field Training and War Room maps', () => {
    const info = aw1!;
    expect(info.game).toBe('aw1');
    const campaign = info.missions.filter((m) => m.group === 'campaign' && !m.hard);
    expect(campaign.length).toBe(34);
    expect(info.missions.filter((m) => m.group === 'training' && !m.hard).length).toBe(14);
    expect(campaign.every((m) => m.map.units.length > 0)).toBe(true);
    expect(campaign.some((m) => m.map.fog)).toBe(true);
    // Property goals and armies the player commands come from the setup scripts.
    expect(campaign.some((m) => m.map.captureLimit)).toBe(true);
    expect(campaign.some((m) => m.map.players.length === 4 && m.humans?.length)).toBe(true);
    // Enigma's setup script locks Sturm's CO Power Meter (0x0803804C), in both campaigns; no other map does.
    const locked = info.missions.filter((m) => m.group === 'campaign' && m.map.players.some((p) => p.powerLocked)).map((m) => `${m.name}${m.hard ? ' (hard)' : ''}`);
    expect(locked).toEqual(['Enigma', 'Enigma (hard)']);
    // Field Training keeps CO powers off (settings+7, never turned on by its scripts); the War Room has them.
    const training = info.missions.filter((m) => m.group === 'training');
    expect(training.length).toBe(14);
    expect(training.every((m) => m.map.players.every((p) => p.powerLocked))).toBe(true);
    expect(info.missions.filter((m) => m.group === 'warRoom').some((m) => m.map.players.some((p) => p.powerLocked))).toBe(false);
    expect(info.missions.find((m) => m.name === 'Enigma')!.map.players.map((p) => p.powerLocked ?? false)).toEqual([false, true]);
    // Fog that only the Advance Campaign branch of the setup script turns on (0x08037F8D after the 0x1E branch).
    const fogOnlyHard = info.missions.filter((m) => m.hard && m.map.fog && !info.missions.find((n) => n.id === m.id.replace(':hard', ''))!.map.fog);
    expect(fogOnlyHard.map((m) => m.id)).toEqual(['aw1:143:hard', 'aw1:153:hard', 'aw1:154:hard', 'aw1:157:hard', 'aw1:160:hard', 'aw1:162:hard']);
    expect(campaign.every((m) => m.playable)).toBe(true);
    // Every army of a campaign map starts with units or properties.
    for (const m of campaign)
      m.map.players.forEach((_, p) =>
        expect(m.map.units.some((u) => u.owner === p) || m.map.tiles.some((t) => t.owner === p), m.id).toBe(true),
      );
    checkMissions(info);
  });

  const dsPath = romPath('AdvanceWars3.nds');
  const dsBytes = existsSync(dsPath) ? new Uint8Array(readFileSync(dsPath)) : null;
  const ds = dsBytes && readRom(dsBytes);
  it.skipIf(!ds)('extracts the Dual Strike campaign, War Room and versus maps', () => {
    const info = ds!;
    expect(info.game).toBe('awds');
    const campaign = info.missions.filter((m) => m.group === 'campaign' && !m.hard);
    // 28 missions, 5 of them on two maps.
    expect(campaign.length).toBe(33);
    expect(campaign.filter((m) => m.issues.some((i) => i.type === 'twoFronts')).length).toBe(10);
    // Landscapes of the battle screen: snow, desert and wasteland missions.
    expect(new Set(campaign.map((m) => m.map.landscape ?? 'normal'))).toEqual(new Set(['normal', 'snow', 'desert', 'wasteland']));
    expect(info.missions.filter((m) => m.group === 'campaign' && m.hard).length).toBe(33);
    expect(info.missions.filter((m) => m.group === 'warRoom').length).toBeGreaterThan(40);
    // Five War Room battles on two maps: the second map (case 8, "… DS") is ranked with its main map only.
    const fronts = info.missions.filter((m) => m.group === 'warRoom' && m.issues.some((i) => i.type === 'twoFronts'));
    expect(fronts.map((m) => [m.name, !!m.rank])).toEqual([
      ['Jelly Island', true], ['Whiplash', true], ['Silo Nation', true], ['Risky Duo', true], ['Helix Peninsula', true],
      ['Jelly Island DS', false], ['Whiplash DS', false], ['Silo Nation DS', false], ['Risky Duo DS', false], ['Helix DS', false],
    ]);
    expect(info.missions.filter((m) => m.group === 'versus').length).toBeGreaterThan(100);
    expect(campaign.every((m) => m.map.units.length > 0)).toBe(true);
    expect(campaign.some((m) => m.map.fog)).toBe(true);
    expect(campaign.some((m) => m.map.weather)).toBe(true);
    expect(campaign.some((m) => m.tagCos?.some(Boolean))).toBe(true);
    expect(campaign.some((m) => m.map.players.some((p) => p.tagCo?.startsWith('awds:')))).toBe(true);
    expect(campaign.some((m) => m.map.units.some((u) => u.type === 'oozium'))).toBe(true);
    const kinds = new Set(campaign.flatMap((m) => m.structures.map((s) => s.kind)));
    for (const k of ['minicannon', 'blackCannon', 'blackCrystal', 'blackObelisk', 'volcano', 'grandBolt']) expect(kinds).toContain(k);
    for (const m of info.missions)
      for (const p of m.map.players) expect(Object.keys(GAME_RULES.awds.cos)).toContain(p.co!.slice(5));
    // Map scripts (overlay 1): win conditions and weather changes are read; nothing stays "scripted".
    const all = info.missions.filter((m) => m.group === 'campaign');
    expect(all.some((m) => m.issues.some((i) => i.type === 'scripted'))).toBe(false);
    const types = new Set(all.flatMap((m) => (m.map.objectives ?? []).map((o) => o.type)));
    for (const t of ['destroyStructures', 'day', 'capture', 'eliminateType']) expect(types).toContain(t);
    expect(all.filter((m) => m.map.objectives?.length).length).toBeGreaterThan(20);
    expect(all.some((m) => m.map.events?.some((e) => e.weather))).toBe(true);
    expect(all.some((m) => m.issues.some((i) => i.type === 'timeLimit'))).toBe(false);
    // Every day counter of the campaign is a script's day objective.
    expect(all.some((m) => m.issues.some((i) => i.type === 'dayLimit'))).toBe(false);
    expect(info.missions.every((m) => m.playable)).toBe(true);
    checkMissions(info);
  });

  it.skipIf(!ds)('loads the units placed in transports (Omens and Signs, Pincer Strike)', () => {
    const loaded = ds!.missions.flatMap((m) => m.map.units.filter((u) => u.cargo).map((u) => ({ name: m.name, u })));
    expect(ds!.missions.some((m) => m.issues.some((i) => i.type === 'cargo'))).toBe(false);
    expect(loaded.filter((l) => l.name === 'Omens and Signs' && l.u.type === 'carrier' && l.u.cargo![0]!.type === 'stealth').length).toBe(14);
    expect(loaded.filter((l) => l.name === 'Pincer Strike' && l.u.type === 'apc' && l.u.cargo![0]!.type === 'infantry').length).toBe(2);
  });

  it.skipIf(!ds)('reads who commands the allies, the second fronts without rank and the scripts run once tiles are held', () => {
    const byId = (id: string) => ds!.missions.find((m) => m.id === id)!;
    // SetupMapRules: the computer plays only the last slot of a campaign map; the player commands the allies.
    expect(byId('awds:242').humans).toEqual([1, 2]);
    expect(byId('awds:240').humans).toEqual([1]);
    expect(byId('awds:224').humans).toBeUndefined();
    // func_0209dec0: the campaign maps but Dark Ambition keep the computer off the pipe seams.
    expect(byId('awds:240').map.aiSparesSeams).toBe(true);
    expect(byId('awds:243').map.aiSparesSeams).toBeUndefined();
    expect(ds!.missions.filter((m) => m.group === 'versus').some((m) => m.map.aiSparesSeams)).toBe(false);
    // A two-front battle is ranked on its main map only.
    expect(byId('awds:245').rank?.par).toBe(20);
    expect([252, 253, 254, 255, 256].map((n) => byId(`awds:${n}`).rank)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    // Dark Ambition: the snow stops once Orange Star holds (8,2) and (8,15) (Weather_Change(0) in trigger list 0c).
    expect(byId('awds:243').map.events).toEqual([{ day: 1, held: { player: 0, tiles: [{ x: 8, y: 2 }, { x: 8, y: 15 }] }, weather: 'clear' }]);
    // Ring of Fire: the four cities ringing the volcano quieten it (MapObject_ClearVariant), the row reused for two columns.
    const tiles = [{ x: 7, y: 7 }, { x: 7, y: 12 }, { x: 12, y: 7 }, { x: 12, y: 12 }];
    expect(byId('awds:245').map.events).toEqual([{ day: 1, held: { player: 0, tiles }, stopVolcanoes: true }]);
    expect(byId('awds:245').issues.some((i) => i.type === 'scriptEffects')).toBe(false);
  });

  it.skipIf(!ds)("reads Victory or Death!'s Black Arc strike and Means to an End's Oozium as events", () => {
    const byId = (id: string) => ds!.missions.find((m) => m.id === id)!;
    // func_ov001_02350d44: func_020eee1c(13, 5, 100, NULL), the blast task with effect 1 (Black Hole spared), every Black Hole turn.
    for (const id of ['awds:232', 'awds:232:hard']) {
      expect(byId(id).map.events).toEqual([{ day: 1, player: 1, every: 1, strike: { x: 13, y: 5, damage: 100, spares: 'blackHole' } }]);
      expect(byId(id).issues.some((i) => i.type === 'scriptEffects')).toBe(false);
    }
    // Every sixth day, an Oozium under each Grand Bolt weak point still standing (Ov001_CanSpawnOozium…, …SpawnOozium…).
    const oozium = (x: number, y: number, cx: number, cy: number) => ({ day: 6, player: 1, every: 6, units: [{ type: 'oozium', owner: 1, x, y }], whileStructure: { x: cx, y: cy }, crush: true });
    for (const id of ['awds:248', 'awds:248:hard']) {
      expect(byId(id).map.events).toEqual([oozium(9, 12, 9, 11), oozium(3, 10, 3, 9), oozium(15, 10, 15, 9)]);
      expect(byId(id).issues.some((i) => i.type === 'scriptEffects')).toBe(false);
    }
    // The weak points the spawns need cover those tiles.
    const points = byId('awds:248').map.structures!.filter((st) => st.type === 'gboltWeakPoint').map((st) => [st.x, st.y]);
    expect(points).toEqual(expect.arrayContaining([[9, 11], [3, 9], [15, 9]]));
  });

  it.skipIf(!ds)("reads Reclaim the Skies' and Crystal Calamity's real-time limits as objectives (scripts-audit.md § 5.2)", () => {
    const byId = (id: string) => ds!.missions.find((m) => m.id === id)!;
    // Op 90's 108,000 and 180,000 frames; list 6's TimeLimit_GetRemaining test runs op 65 for Black Hole.
    for (const [id, seconds, winner] of [['awds:227', 1800, 1], ['awds:227:hard', 1800, 1], ['awds:242', 3000, 3], ['awds:242:hard', 3000, 3]] as const) {
      expect(byId(id).map.objectives).toContainEqual({ type: 'timeLimit', player: winner, timed: 0, seconds });
      expect(byId(id).issues.some((i) => i.type === 'timeLimit')).toBe(false);
    }
  });

  it.skipIf(!ds)("reads Crystal Calamity's Black Onyx and places its scenes (scripts-audit.md § 5.3)", () => {
    const byId = (id: string) => ds!.missions.find((m) => m.id === id)!;
    const moments = (id: string) => (byId(id).map.dialogues ?? []).flatMap((d) => (d.when.type === 'satellite' ? [d.when.is] : [])).sort();
    for (const id of ['awds:242', 'awds:242:hard']) {
      // func_020f3604(9, 0x8CA0): 9 HP, ten minutes of charge; event 50 makes Black Hole (slot 3) win.
      expect(byId(id).map.satellite).toEqual({ owner: 3, hp: 9, charge: 600 });
      // Event 50's win is the satellite's: no objective is left unread.
      expect(byId(id).issues.some((i) => i.type === 'objectiveUnread')).toBe(false);
    }
    expect(moments('awds:242')).toEqual(['charged', 'discharged', 'down', 'fired', 'seized']);
    // The hard campaign leaves out the normal-only hints (the laser's explanation and the missile's advice).
    expect(moments('awds:242:hard')).toEqual(['charged', 'down', 'seized']);
    // "Black Onyx has stopped moving!" needs the 90 % scene (story flag 2) to have been shown.
    const discharged = byId('awds:242').map.dialogues!.find((d) => d.when.type === 'satellite' && d.when.is === 'discharged')!;
    expect(discharged.needs).toEqual([2]);
    expect(ds!.missions.filter((m) => m.map.satellite).map((m) => m.id)).toEqual(['awds:242', 'awds:242:hard']);
  });

  it.skipIf(!ds)("reads the computer player's settings: profile sets, orders and targets (Map_PlacePredeployedUnits)", () => {
    const byId = (id: string) => ds!.missions.find((m) => m.id === id)!.map;
    // Victory or Death!: profile set 10, seven guns told to fire from their own tile (order 8), a Fighter guarding its own (9).
    const vod = byId('awds:232');
    expect(vod.aiProfileSet).toBe(10);
    const guards = vod.units.filter((u) => u.aiOrder === 8);
    expect(guards.map((u) => u.type).sort()).toEqual(['antiAir', 'antiAir', 'antiAir', 'artillery', 'artillery', 'missiles', 'missiles']);
    expect(guards.every((u) => u.aiTarget?.x === u.x && u.aiTarget.y === u.y)).toBe(true);
    expect(vod.units.filter((u) => u.aiOrder === 9)).toMatchObject([{ type: 'fighter', owner: 1, aiTarget: { x: 22, y: 6 } }]);
    // Tag Battle: the Piperunner holds its position (order 7, no target).
    expect(byId('awds:231').units.find((u) => u.type === 'piperunner')).toMatchObject({ x: 4, y: 7, aiOrder: 7, aiRoamsFar: true });
    expect(byId('awds:231').units.find((u) => u.type === 'piperunner')!.aiTarget).toBeUndefined();
    // Every placed unit, carried ones too, has an order and searches far (unk_0a = 1 in every row).
    const all = ds!.missions.flatMap((m) => m.map.units.flatMap((u) => [u, ...(u.cargo ?? [])]));
    expect(all.every((u) => u.aiOrder !== undefined && u.aiOrder <= 10 && u.aiRoamsFar === true)).toBe(true);
    expect(all.every((u) => (u.aiTarget !== undefined) === (u.aiOrder! >= 8))).toBe(true);
    // Campaign maps have their own set (2-34); versus maps 0 (set 1) or 38 (no APCs).
    const campaignSets = ds!.missions.filter((m) => m.group === 'campaign').map((m) => m.map.aiProfileSet!);
    expect(Math.min(...campaignSets)).toBe(2);
    expect(Math.max(...campaignSets)).toBe(34);
    expect(new Set(ds!.missions.filter((m) => m.group === 'versus').map((m) => m.map.aiProfileSet))).toEqual(new Set([0, 38, 39]));
  });

  it.skipIf(!ds)('reads the campaign dialogue: briefings, turns, units, victory and defeat, CO variants', () => {
    const campaign = ds!.missions.filter((m) => m.group === 'campaign' && !m.hard);
    expect(campaign.every((m) => m.map.dialogues?.length)).toBe(true);
    expect(ds!.missions.filter((m) => m.group !== 'campaign').some((m) => m.map.dialogues)).toBe(false);
    const all = campaign.flatMap((m) => m.map.dialogues!);
    expect(all.every((d) => d.rom && d.lines.every((l) => /^(awds:|soldier:)/.test(l.face) && l.text && !/[\x00-\x09\x0b-\x0b\x0d-\x1f]/.test(l.text)))).toBe(true);
    for (const t of ['start', 'turn', 'select', 'end'] as const) expect(all.filter((d) => d.when.type === t).length, t).toBeGreaterThan(10);
    const jake = campaign.find((m) => m.name === "Jake's Trial")!.map.dialogues!;
    const day1 = jake.find((d) => d.when.type === 'turn' && d.when.day === 1)!;
    expect(day1.lines[0]).toMatchObject({ face: 'awds:rachel', text: 'The orange units on the map are\nyours, Jake.', focus: { x: 7, y: 5 } });
    expect(day1.lines[0]!.marks).toEqual([{ x: 3, y: 6 }, { x: 5, y: 7 }, { x: 6, y: 7 }]);
    expect(day1.lines.at(-1)).toMatchObject({ face: 'awds:jake', text: "Cool. I'll give it a shot." });
    expect(jake.find((d) => d.when.type === 'select' && d.when.unit === 'infantry')).toBeTruthy();
    // Max Attacks: Jake happy after a win, Max angry after a loss.
    const max = campaign.find((m) => m.name === 'Max Attacks')!.map.dialogues!;
    expect(max.find((d) => d.when.type === 'end' && d.when.winner === 0)!.lines[0]).toMatchObject({ face: 'awds:jake', mood: 1, text: 'You won, Max!\fLet\'s grab that Lash and get her to tell\nus all about Black Hole\'s numbers.' });
    const lost = max.filter((d) => d.when.type === 'end' && d.when.winner === 1);
    expect(lost.map((d) => d.lines[0]!.face)).toEqual(['awds:max']);
    expect(lost[0]!.lines[0]!.mood).toBe(2);
    // The hard campaign keeps only its own scene.
    const hard = ds!.missions.find((m) => m.name === 'Max Attacks' && m.hard)!.map.dialogues!;
    expect(hard).toHaveLength(1);
    expect(hard[0]!.lines[0]).toMatchObject({ face: 'awds:lash', mood: 1, right: true });
    // Neverending War: the briefing (day 0) with its song; then a line for the CO the player picked.
    const war = campaign.find((m) => m.name === 'Neverending War')!.map.dialogues!;
    expect(war[0]).toMatchObject({ when: { type: 'start' } });
    expect(war[0]!.lines[0]).toMatchObject({ face: 'awds:max', song: 25 });
    // The player picks a CO there: the first one the dialogue speaks for.
    expect(campaign.find((m) => m.name === 'Neverending War')!.map.players[0]!.co).toBe('awds:jake');
    const powers = war.find((d) => d.when.type === 'turn' && d.when.day === 1 && d.when.player === 0)!;
    expect(powers.lines.slice(1).map((l) => l.if)).toEqual([[{ player: 0, cos: ['awds:jake'] }], [{ player: 0, cos: ['awds:rachel'] }], [{ player: 0, cos: ['awds:max'] }]]);
    expect(war.find((d) => d.when.type === 'turn' && d.when.player === 1)!.lines[1]).toMatchObject({ face: 'soldier:blackHole', right: true });
    const omens = campaign.find((m) => m.name === 'Omens and Signs')!.map.dialogues!.filter((d) => d.when.type === 'fuel');
    expect(omens.map((d) => d.when)).toEqual([{ type: 'fuel', unit: 'stealth', half: true, player: 0, onTurn: true }]);
  });

  it.skipIf(!ds)('places the after-action, event and story-flag scenes (scripts-audit.md § 5)', () => {
    // A two-front battle's second map has no rank of its own.
    const scene = (name: string, hard: boolean, text: RegExp, front = 1) => {
      const m = ds!.missions.find((x) => x.name === name && x.hard === hard && x.group === 'campaign' && !x.rank === (front === 2))!;
      return m.map.dialogues!.find((d) => text.test(d.lines[0]!.text.replace(/\s+/g, ' ')));
    };
    const second = (name: string, hard: boolean, text: RegExp) => scene(name, hard, text, 2)?.when;
    const when = (name: string, text: RegExp, hard = false) => scene(name, hard, text)?.when;
    expect(when("Jake's Trial", /^When you've given commands/)).toEqual({ type: 'allActed', day: 1, player: 0 });
    expect(when('Tag Battle', /^With that airport/)).toEqual({ type: 'moveEnd', terrain: 'airport', of: 0 });
    expect(when('Tag Battle', /^No! No! No! They blew it up!/)).toEqual({ type: 'noUnit', unit: 'piperunner', of: 1 });
    expect(when('Verdant Hills', /^What's this\? My megatank/)).toEqual({ type: 'noUnit', unit: 'megatank', of: 2 });
    expect(when('Frozen Fortress', /^We've captured a com tower!/)).toEqual({ type: 'moveEnd', terrain: 'comTower', of: 0, team: true });
    for (const hard of [false, true]) {
      expect(when('Black Boats Ahoy!', /^Commander Rachel! We've secured a map/, hard)).toEqual({ type: 'owns', tiles: [{ x: 9, y: 1 }], of: 0 });
      expect(when('Frozen Fortress', /^Lady Sasha! We've found a map/, hard)).toEqual({ type: 'owns', tiles: [{ x: 17, y: 1 }], of: 0, team: true });
      expect(when('Muck Amok!', /^The oozium\.\.\. It's vanishing!/, hard)).toEqual({ type: 'owns', tiles: [{ x: 14, y: 1 }], of: 0, team: true });
      expect(when('Dark Ambition', /^Commander! We found an unidentified/, hard)).toEqual({ type: 'owns', tiles: [{ x: 8, y: 2 }, { x: 8, y: 15 }], of: 0 });
      expect(second('Means to an End', hard, /^Commander! We have shattered/)).toEqual({ type: 'structures', kind: 'blackCrystal', count: 3 });
    }
    expect(when('Into the Woods', /^Whoa! What's up with that jiggly/)).toEqual({ type: 'sees', unit: 'oozium' });
    expect(when("Lash's Test", /^Whoa! Kaboom!/)).toEqual({ type: 'blast', player: 0 });
    expect(second('Victory or Death!', false, /^Hey! Take a look at the top screen!/)).toEqual({ type: 'structures', kind: 'minicannon', count: 4 });
    // Omens and Signs: the Carrier hint, a cannon hit (story flag 5), then "I found the energy
    // source!" on the player's next turn once flag 5 is set (flag 4, the second front won, never is here).
    const omens = (text: RegExp) => scene('Omens and Signs', false, text)!;
    expect(omens(/^Carriers can also engage/).when).toEqual({ type: 'acted', unit: 'carrier' });
    expect(omens(/^Hey! What gives\?/)).toMatchObject({ when: { type: 'structures', kind: 'minicannon', count: 4, full: true }, flag: 5 });
    expect(omens(/^Listen up, everyone!/)).toMatchObject({ when: { type: 'turn', player: 0 }, needs: [5] });
    // Delete and Send have no counterpart here: their scenes are left out.
    expect(scene('The New Black', false, /^Hey! What's up\? You can't let that unit/)).toBeUndefined();
    expect(scene('Victory or Death!', false, /^Nice work! Now the unit you transferred/)).toBeUndefined();
  });

  it.skipIf(!aw2 || !aw1)("reads AW2's HQ-rush AI mode as Dual Strike's order 2; AW1 maps carry no order", () => {
    const foul = aw2!.missions.find((m) => m.name === 'Foul Play' && !m.hard)!.map;
    // Mode 1 (sub_0805AD90: march on the enemy HQ): the five soldiers by Black Hole's HQ.
    expect(foul.units.filter((u) => u.aiOrder === 2).map((u) => u.type).sort()).toEqual(['infantry', 'infantry', 'mech', 'mech', 'mech']);
    // Other modes have no Dual Strike order: drawn by the computer.
    const all = aw2!.missions.flatMap((m) => m.map.units);
    expect(all.every((u) => u.aiOrder === undefined || u.aiOrder === 2)).toBe(true);
    expect(all.some((u) => u.aiOrder === undefined)).toBe(true);
    expect(aw1!.missions.some((m) => m.map.units.some((u) => u.aiOrder !== undefined))).toBe(false);
  });

  it.skipIf(!aw2)('gives the player every AW2 campaign army but Black Hole (sub_080346FC)', () => {
    const byName = (name: string, hard = false) => aw2!.missions.find((m) => m.name === name && m.hard === hard && m.group === 'campaign')!;
    expect(byName('Cleanup').humans).toBeUndefined();
    expect(byName('T Minus 15').humans).toEqual([1]);
    expect(byName("Drake's Dilemma", true).humans).toEqual([1]);
    expect(byName('Final Front').humans).toEqual([1, 2]);
    expect(byName('Great Sea Battle').humans).toEqual([1, 2]);
    expect(aw2!.missions.filter((m) => m.group !== 'campaign').some((m) => m.humans)).toBe(false);
  });

  it.skipIf(!aw2)("reads AW2's per-map seam flag (entry byte +0x28, read at 0x08058850)", () => {
    // Set for the whole campaign and for Pay Dirt, Long Road, The Trident, Banker Hills, Lost Basin, Risky Vale
    // and The Ring in War Room; sub_08035000 returns entry n at 0x085C77A0 + n * 0x5C, n being the map's own number.
    const warRoom = [128, 129, 131, 132, 134, 135, 136];
    for (const m of aw2!.missions) {
      expect(m.map.aiSparesSeams, m.id).toBe(m.group === 'campaign' || warRoom.includes(m.index) ? true : undefined);
    }
    expect(warRoom.every((i) => aw2!.missions.some((m) => m.index === i))).toBe(true);
  });

  it.skipIf(!aw2)('reads the AW2 dialogue and its portraits', () => {
    const campaign = aw2!.missions.filter((m) => m.group === 'campaign');
    expect(campaign.every((m) => m.map.dialogues?.length)).toBe(true);
    expect(aw2!.missions.filter((m) => m.group !== 'campaign').some((m) => m.map.dialogues)).toBe(false);
    const all = campaign.flatMap((m) => m.map.dialogues!);
    expect(all.every((d) => d.rom && d.lines.every((l) => /^(aw2:|soldier:)/.test(l.face) && l.text && !/[\x00-\x09\x0b\x0d-\x1f\x7f-\xff]/.test(l.text)))).toBe(true);
    for (const t of ['start', 'turn', 'select', 'end'] as const) expect(all.filter((d) => d.when.type === t).length, t).toBeGreaterThan(10);
    const cleanup = campaign.find((m) => m.name === 'Cleanup' && !m.hard)!.map.dialogues!;
    expect(cleanup[0]).toMatchObject({ when: { type: 'start' }, lines: [{ face: 'aw2:nell', text: 'If you want to win, capture the enemy\nHQ or defeat all the enemy units.' }] });
    const tutorial = cleanup.filter((d) => d.when.type === 'turn' && d.when.day === 1 && d.when.player === 0)[1]!;
    expect(tutorial.lines[0]).toMatchObject({ face: 'aw2:nell', focus: { x: 14, y: 0 }, marks: [{ x: 2, y: 7 }, { x: 1, y: 8 }, { x: 0, y: 5 }, { x: 2, y: 9 }] });
    expect(cleanup.find((d) => d.when.type === 'turn' && d.when.player === 1)!.lines[0]).toMatchObject({ face: 'aw2:flak', right: true, text: "That woman's tough...\nCan I win with these units?\fHah! This is where the fun starts." });
    expect(cleanup.find((d) => d.when.type === 'select' && d.when.unit === 'apc')!.lines[1]).toMatchObject({ face: 'aw2:andy', mood: 2, text: 'Oh, weak!' });
    expect(cleanup.find((d) => d.when.type === 'end' && d.when.winner === 0)!.lines[1]).toMatchObject({ face: 'aw2:nell', mood: 1, text: 'You did it, Andy!\nThis area has been liberated!' });
    expect(cleanup.find((d) => d.when.type === 'end' && d.when.winner === 1)!.lines[0]!.face).toBe('aw2:nell');
    // Its End scene holds until an infantry and the APC were given orders (script flags 3 and 6,
    // set by the after-action list), not whenever a unit is left.
    expect(cleanup.find((d) => d.when.type === 'endTurn')!.when).toEqual({
      type: 'endTurn',
      orders: [
        [{ unit: 'infantry' }, { unit: 'apc', fewer: true }],
        [{ unit: 'infantry', fewer: true }, { unit: 'apc' }],
        [{ unit: 'infantry', fewer: true }, { unit: 'apc', fewer: true }],
      ],
    });
    // The arrows at the game's Cursor Intel window (pixel 56, 80, off the tile grid) are not put on the map.
    const intel = cleanup.flatMap((d) => d.lines).filter((l) => /Cursor Intel window|Capture Number/.test(l.text));
    expect(intel).toHaveLength(3);
    expect(intel.some((l) => l.marks)).toBe(false);
    expect(cleanup.flatMap((d) => d.lines).flatMap((l) => l.marks ?? [])).toEqual([{ x: 2, y: 7 }, { x: 1, y: 8 }, { x: 0, y: 5 }, { x: 2, y: 9 }, { x: 12, y: 2 }, { x: 2, y: 8 }]);
    // The CO the player picks has their own line.
    const lab = campaign.find((m) => m.name === 'Neotanks!?')!.map.dialogues!.flatMap((d) => d.lines).filter((l) => l.if);
    expect(lab.slice(0, 3).map((l) => [l.face, l.if])).toEqual([
      ['aw2:olaf', [{ player: 0, cos: ['aw2:olaf'] }]],
      ['aw2:grit', [{ player: 0, cos: ['aw2:grit'] }]],
      ['aw2:colin', [{ player: 0, cos: ['aw2:colin'] }]],
    ]);
    // Scenes on the game state: the CO Power Meter, a CO Power on, fuel, a hurt unit.
    const flak = campaign.find((m) => m.name === 'Flak Attack' && !m.hard)!.map.dialogues!;
    expect(flak.filter((d) => d.when.type === 'meter').map((d) => [d.when, d.lines[0]!.text.replace(/\s+/g, ' ')])).toEqual([
      [{ type: 'meter', of: 0, full: false, player: 0, onTurn: true }, 'Max! Are you OK?'],
      [{ type: 'meter', full: true, of: 0, player: 0, onTurn: true }, 'Max! Your CO Power Meter is full!'],
    ]);
    expect(campaign.find((m) => m.name === "Andy's Time" && !m.hard)!.map.dialogues!.find((d) => d.when.type === 'power')!.when).toEqual({ type: 'power', of: 0, player: 1, onTurn: true });
    expect(campaign.find((m) => m.name === 'Orange Dawn' && !m.hard)!.map.dialogues!.find((d) => d.when.type === 'hurt')!.when).toEqual({ type: 'hurt', unit: 'bCopter', player: 0, onTurn: true });
    // The after-action list's scenes (scripts-audit.md § 4): intel found in a captured city (the
    // tile's owner tested), Green Earth joining up with Orange Star, Cleanup's units all given
    // orders (script flags 3-6), and the cannons' event 0x2C.
    const scene = (name: string, hard: boolean, text: RegExp) => {
      const m = campaign.find((x) => x.name === name && x.hard === hard)!;
      const d = m.map.dialogues!.find((x) => text.test(x.lines[0]!.text))!;
      // Not the player's at the start: the scene waits for its capture.
      return { when: d.when, ours: d.when.type === 'owns' && d.when.tiles.some(({ x, y }) => m.map.tiles[y * m.map.width + x]!.owner === 0) };
    };
    const owns = (x: number, y: number) => ({ when: { type: 'owns', tiles: [{ x, y }], of: 0 }, ours: false });
    expect(scene('Flak Attack', false, /^Commander! We recovered this in\na city/)).toEqual(owns(13, 5));
    expect(scene('Toy Box', false, /^Commander! We recovered this\nfrom a property/)).toEqual(owns(3, 8));
    expect(scene('Show Stopper', false, /^Commander! This was found/)).toEqual(owns(6, 8));
    for (const hard of [false, true]) {
      expect(scene('Sinking Feeling', hard, /^Commander! We found this/)).toEqual(owns(0, 9));
      expect(scene('To the Rescue', hard, /^Commander, we successfully joined\nup/).when).toEqual({ type: 'meet', armies: ['orangeStar', 'greenEarth'] });
    }
    expect(scene("Andy's Time", true, /^Commander! We discovered this/)).toEqual(owns(15, 2));
    expect(scene('Cleanup', false, /^When you've finished deploying/).when).toEqual({ type: 'orders', orders: [[{ unit: 'infantry', count: 3 }, { unit: 'apc' }]], day: 1, player: 0 });
    expect(scene("Andy's Time", false, /^Yippee!/).when).toEqual({ type: 'cannon' });
    // Op 0x41's songs play at their line, from the sound kit.
    const songs = new Set(all.flatMap((d) => d.lines).filter((l) => l.song !== undefined).map((l) => (expect(l.songOf).toBe('aw2'), l.song!)));
    expect([...songs].sort()).toEqual([220, 402, 409, 411, 413, 420, 421, 422, 423]);
    const kit = aw2!.sound as { m4aSongs: Record<number, unknown> };
    expect([...songs].every((s) => kit.m4aSongs[s])).toBe(true);
    const p = aw2!.art!.portraits!;
    expect(Object.keys(p)).toHaveLength(24);
    expect(Object.values(p).every((f) => f.moods.length === 3 && f.moods.every((m) => m.length === 0x480) && f.palette.length === 16)).toBe(true);
  });

  it.skipIf(!aw1)('reads the AW1 dialogue and its portraits', () => {
    const story = aw1!.missions.filter((m) => m.group === 'campaign' || m.group === 'training');
    // Field Training's lines are its guidance's (aw1guide.test.ts); some have end scenes too.
    expect(story.every((m) => m.map.dialogues?.length || m.map.guide)).toBe(true);
    const all = story.flatMap((m) => m.map.dialogues ?? []);
    expect(all.every((d) => d.rom && d.lines.every((l) => /^aw1:/.test(l.face) && l.text && !/[\x00-\x09\x0b\x0d-\x1f\x7f-\xff]/.test(l.text)))).toBe(true);
    const war = story.find((m) => m.name === "It's War!" && !m.hard)!.map.dialogues!;
    expect(war[0]!.when).toEqual({ type: 'start' });
    expect(war[0]!.lines.slice(0, 2)).toMatchObject([
      { face: 'aw1:nell', text: 'Commander! Andy!\nDo you read me?' },
      { face: 'aw1:andy', mood: 3, text: 'Nell? Is that you?\nIs this a transceiver?' },
    ]);
    expect(war[0]!.lines.some((l) => l.marks?.length)).toBe(true);
    // The end script says one thing to the winner, this advice to the loser (aw1-end-scenes.test.ts).
    expect(war.slice(1).map((d) => d.when)).toEqual([{ type: 'end', winner: 0 }, { type: 'end', winner: 1 }]);
    expect(war[2]!.lines).toMatchObject([{ face: 'aw1:nell', text: expect.stringMatching(/^Olaf's Power isn't fair/) }]);
    const p = aw1!.art!.portraits!;
    expect(Object.keys(p)).toHaveLength(11);
    expect([p.nell!.moods.length, p.andy!.moods.length, p.sturm!.moods.length]).toEqual([5, 5, 3]);
  });

  it.skipIf(!aw1 || !aw2 || !ds)('reads what the rank needs: par days, AW1 Advance Campaign and Special Intel', () => {
    const rank = (info: RomInfo | null, name: string, hard = false) => info!.missions.find((m) => m.name === name && m.hard === hard)?.rank;
    expect(rank(aw2, 'Cleanup')).toEqual({ par: 8 });
    expect(rank(aw2, 'Toy Box', true)).toEqual({ par: 27 });
    expect(rank(ds, "Jake's Trial")).toEqual({ par: 7 });
    expect(rank(ds, "Jake's Trial", true)).toEqual({ par: 15 });
    expect(rank(aw1, "It's War!")).toEqual({ par: 8 });
    // The Advance Campaign's own par table (0x080248E2); power and technique count as 100 there.
    expect(rank(aw1, "It's War!", true)).toEqual({ par: 5, fullPower: true, fullTechnique: true });
    expect(rank(aw1, 'Special Intel')).toEqual({ par: 3, fullPower: true });
    expect(rank(aw1, 'Spann Island')).toEqual({ par: 10 });
    // Versus maps have no rank.
    expect(aw2!.missions.filter((m) => m.group === 'versus').every((m) => !m.rank)).toBe(true);
  });

  it.skipIf(!aw1 || !aw2 || !ds)('names the scenes the readers could not place (scripts-audit.md § 1)', () => {
    const unplaced = [aw1, aw2, ds].flatMap((info) => info!.missions.flatMap((m) => m.issues.flatMap((i) => (i.type === 'scenesUnplaced' ? [[m.id, i.count]] : []))));
    // Special Intel's lessons of the map menu, the L button, the fog trap, deployment and Yield (aw1guide.ts):
    // no counterpart in Endless Wars. Dual Strike's Delete and Send answers are left out on purpose (dsdialogue.ts).
    expect(unplaced).toEqual([['aw1:128', 8]]);
  });

  it.skipIf(!ds)('finds the overlay and files through the header when a hack moves them', () => {
    const src = dsBytes!;
    const v = new DataView(src.buffer, src.byteOffset, src.byteLength);
    const rom = new Uint8Array(src.length + 0x200000);
    rom.set(src);
    const out = new DataView(rom.buffer);
    const fat = v.getUint32(0x48, true);
    // Store overlay 0 uncompressed at the end of the ROM, wipe the original.
    const ovt = v.getUint32(0x50, true);
    const fileId = v.getUint32(ovt + 0x18, true);
    const ov = new NdsRom(src).overlay(0)!.bytes;
    const at = src.length + 0x100;
    rom.set(ov, at);
    rom.fill(0, v.getUint32(fat + fileId * 8, true), v.getUint32(fat + fileId * 8 + 4, true));
    out.setUint32(fat + fileId * 8, at, true);
    out.setUint32(fat + fileId * 8 + 4, at + ov.length, true);
    out.setUint32(ovt + 0x1c, v.getUint32(ovt + 0x1c, true) & ~0x01000000, true);
    const moved = readRom(rom).missions;
    expect(moved.length).toBe(ds!.missions.length);
    expect(moved.map((m) => m.map)).toEqual(ds!.missions.map((m) => m.map));
  });
});

describe('identifyRom', () => {
  it('recognises our games by their header only', () => {
    const gba = new Uint8Array(0x100000);
    gba[0xb2] = 0x96;
    gba.set(new TextEncoder().encode('ADVANCEWARS2AW2E'), 0xa0);
    expect(identifyRom(gba)).toEqual({ game: 'aw2', title: 'ADVANCEWARS2', code: 'AW2E', platform: 'gba', supported: true });
    gba.set(new TextEncoder().encode('AWRE'), 0xac);
    expect(identifyRom(gba)?.game).toBe('aw1');
    gba.set(new TextEncoder().encode('ABCD'), 0xac);
    expect(identifyRom(gba)).toBeNull();
    const nds = new Uint8Array(0x200);
    nds.set(new TextEncoder().encode('ADVANCEWARSEAWRE'), 0);
    expect(identifyRom(nds)?.game).toBe('awds');
    expect(identifyRom(new Uint8Array(16))).toBeNull();
    expect(EXTRACT_VERSION).toMatch(/^r\d+\.a\d+\.s\d+\.b\d+\.u\d+$/);
  });

  // Headers only, built here: European (P), Japanese (J) and German (D) region letters.
  const header = (platform: 'gba' | 'nds', titleAndCode: string) => {
    const b = new Uint8Array(platform === 'gba' ? 0x100000 : 0x200);
    if (platform === 'gba') b[0xb2] = 0x96;
    b.set(new TextEncoder().encode(titleAndCode), platform === 'gba' ? 0xa0 : 0);
    return b;
  };

  it('recognises the other regions of our games and refuses them before reading anything', () => {
    for (const [platform, head, game] of [
      ['gba', 'ADVANCEWARS\0AWRJ', 'aw1'],
      ['gba', 'ADVANCEWARS2AW2D', 'aw2'],
      ['nds', 'FAMICOMWARS\0YW2J', 'awds'],
    ] as const) {
      const bytes = header(platform, head);
      expect(identifyRom(bytes)).toMatchObject({ game, supported: false });
      const error = (() => {
        try {
          readRom(bytes);
        } catch (e) {
          return e;
        }
      })();
      expect(error).toBeInstanceOf(RomError);
      expect((error as RomError).code).toBe('unsupported');
    }
    expect(identifyRom(header('gba', 'ADVANCEWARS\0AWRE'))?.supported).toBe(true);
    expect(identifyRom(header('gba', 'ADVANCEWARSPAWRP'))?.supported).toBe(true);
    expect(identifyRom(header('gba', 'ADVANCEWARS2AW2P'))?.supported).toBe(true);
    expect(identifyRom(header('nds', 'ADVANCEWARSEAWRE'))?.supported).toBe(true);
    expect(identifyRom(header('nds', 'ADVANCEWARSPAWRP'))?.supported).toBe(true);
  });

  it('calls a file that is none of our games unknown, never unsupported', () => {
    for (const bytes of [header('gba', 'POKEMON EMERBPEE'), header('nds', 'NEW MARIO\0\0\0A2DE'), new Uint8Array(100)]) {
      expect(identifyRom(bytes)).toBeNull();
      expect(() => readRom(bytes)).toThrowError(expect.objectContaining({ code: 'unknown' }));
    }
  });

  it.skipIf(!existsSync(romPath('AdvanceWars2.gba')))('reports the extraction steps in order', () => {
    const steps: string[] = [];
    const bytes = new Uint8Array(readFileSync(romPath('AdvanceWars2.gba')));
    expect(identifyRom(bytes)?.game).toBe('aw2');
    readRom(bytes, (s) => steps.push(s));
    expect(steps).toEqual(['missions', 'art', 'sound']);
  });
});
