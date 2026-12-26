import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { MapDef, MapDialogue } from '@awm/engine';
import { beforeAll, describe, expect, it } from 'vitest';
import { readAw1Dialogues } from '../src/aw1scenes.js';
import { GbaRom } from '../src/bytes.js';
import { readRom, type RomMission } from '../src/index.js';

// AW1's end script runs after a victory and after a defeat: both sides must be read. Scripts written
// here are synthetic; the ROM tests only look at moments, counts and faces (no text of the game).

const BASE = 0x08000000;
const VICTORY_TEST = 0x40; // offset of the function in the synthetic ROM

/** The bytes of AW1's victory test (US 0x0803A638), with any `bl` and literal offset. */
const TEST_CODE = [
  0x30, 0xb5, 0x00, 0x25, 0x01, 0x24, 0x20, 0x1c, 0, 0, 0, 0, 0x00, 0x06, 0x00, 0x28, 0x0e, 0xd0, 0x0c, 0x48,
  0x01, 0x68, 0x0a, 0x1c, 0x8e, 0x32, 0x68, 0x20, 0x60, 0x43, 0x40, 0x18, 0x26, 0x30,
];

/** A ROM holding the victory test and a script of 16-byte commands at 0x80; strings from 0x400. */
function synthetic(commands: (at: (i: number) => number, text: (s: string) => number) => number[][]): GbaRom {
  const bytes = new Uint8Array(0x800);
  bytes.set(TEST_CODE, VICTORY_TEST);
  let strings = 0x400;
  const text = (s: string) => {
    const at = strings;
    bytes.set([...s].map((c) => c.charCodeAt(0)), at);
    strings += s.length + 1;
    return BASE + at;
  };
  const view = new DataView(bytes.buffer);
  commands((i) => BASE + 0x80 + i * 16, text).forEach((c, i) => c.forEach((word, k) => view.setUint32(0x80 + i * 16 + k * 4, word >>> 0, true)));
  return new GbaRom(bytes);
}

const open = [0x17, 0, 1, 0];
const say = (ptr: number) => [0x19, ptr, 0, 0];
const stop = [0x04, 0, 0, 0];
const players: MapDef['players'] = [
  { army: 'orangeStar', team: 1, co: 'aw1:andy' },
  { army: 'orangeStar', team: 1, co: 'aw1:max' },
  { army: 'blueMoon', team: 2, co: 'aw1:olaf' },
];
const opts = { game: 'aw1', map: { width: 10, height: 10, players }, hard: true, hardTest: null } as const;
const read = (rom: GbaRom) => readAw1Dialogues(rom, null, BASE + 0x80, opts).dialogues.map((d) => [d.when, d.lines.map((l) => l.text)]);

describe('AW1 end script', () => {
  const branch = (to: number) => [0x1e, to, 0, BASE + VICTORY_TEST + 1];

  it('gives the lines of the victory branch to the first player, the others to the first enemy', () => {
    const rom = synthetic((at, text) => [open, say(text('both')), branch(at(5)), say(text('lost')), stop, say(text('won')), stop]);
    expect(read(rom)).toEqual([
      [{ type: 'end', winner: 0 }, ['both', 'won']],
      [{ type: 'end', winner: 2 }, ['both', 'lost']],
    ]);
  });

  it('keeps one scene for whoever wins when the script does not ask', () => {
    const rom = synthetic((_, text) => [open, say(text('both')), stop]);
    expect(read(rom)).toEqual([[{ type: 'end' }, ['both']]]);
  });
});

describe('AW1 briefing told to the CO played', () => {
  const CO_TEST = 0x60;
  /** AW1's test of the first player's CO for Max (US 0x080379AC). */
  const IS_MAX = [0x04, 0x48, 0x00, 0x68, 0x85, 0x30, 0x00, 0x78, 0x02, 0x28, 0x02, 0xd1];
  const call = [0x00, BASE + CO_TEST + 1, 0, 0];

  it('marks the lines of each branch with its CO, and leaves the shared ones plain', () => {
    const rom = synthetic((at, text) => [
      open, say(text('all')), call, [0x1e, at(7), 0, BASE + 0x10], say(text('other')), [0x1d, at(8), 0, 0], stop, say(text('max')), say(text('bye')), stop,
    ]);
    rom.bytes.set(IS_MAX, CO_TEST);
    const max = { player: 0, cos: ['aw1:max'] };
    const [start] = readAw1Dialogues(rom, BASE + 0x80, null, opts).dialogues;
    expect(start?.lines.map((l) => [l.text, l.if])).toEqual([
      ['all', undefined],
      ['max', [max]],
      ['other', [{ ...max, not: true }]],
      ['bye', undefined],
    ]);
  });
});

const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const US = romPath('AdvanceWars1.gba');
const EU = romPath('AdvanceWars1-EU.gba');

const ends = (m: RomMission) => (m.map.dialogues ?? []).filter((d) => d.when.type === 'end');
const shape = (scenes: MapDialogue[]) => scenes.map((d) => [d.when, d.lines.map((l) => `${l.face}/${l.mood ?? 0}`)]);
const missions = (path: string) => readRom(new Uint8Array(readFileSync(path))).missions.filter((m) => m.group === 'campaign' || m.group === 'training');

describe.skipIf(!existsSync(US))('AW1 end scenes (North American ROM)', () => {
  let us: RomMission[];
  beforeAll(() => {
    us = missions(US);
  }, 60_000);

  it('has a victory scene and another defeat scene in every campaign mission', () => {
    const campaign = us.filter((m) => m.group === 'campaign');
    expect(campaign.length).toBe(68);
    for (const m of campaign) {
      const [won, lost, ...rest] = ends(m);
      const enemy = m.map.players.findIndex((p) => p.team !== m.map.players[0]!.team);
      expect([won?.when, lost?.when, rest.length], m.id).toEqual([{ type: 'end', winner: 0 }, { type: 'end', winner: enemy }, 0]);
      expect(won!.lines.map((l) => l.text), m.id).not.toEqual(lost!.lines.map((l) => l.text));
    }
  });

  it('reads the victory scene and the defeat advice of pinned missions', () => {
    // As Andy hears them: the lines of another CO's branch are not counted.
    const andys = (d: MapDialogue) => d.lines.filter((l) => (l.if ?? []).every((c) => (c.cos[0] === 'aw1:andy') !== !!c.not));
    const lines = (id: string) => ends(us.find((m) => m.id === id)!).map((d) => andys(d).length);
    expect(PINNED.map(([id]) => [id, lines(id)])).toEqual(PINNED);
  });

  it.skipIf(!existsSync(EU))('reads the same moments, line counts and faces from the European ROM', () => {
    // The European build has its own victory scene for entry 159 (aw1:158): eight lines instead of one.
    const same = (ms: RomMission[]) => ms.filter((m) => m.index !== 158).map((m) => [m.id, shape(ends(m))]);
    const eu = missions(EU);
    expect(same(eu)).toEqual(same(us));
    expect(ends(eu.find((m) => m.id === 'aw1:158')!).map((d) => d.lines.length)).toEqual([8, 1]);
  }, 60_000);
});

/** Lines of the victory scene and of the defeat scene. */
const PINNED: [string, number[]][] = [
  ['aw1:120', [2, 1]], // Tank Ops: the tutorial's game-over handler is this same script, read once
  ['aw1:127', [10, 1]],
  ['aw1:140', [14, 1]],
  ['aw1:161', [17, 1]], // The Final Battle!: the enemy is player 4
];
