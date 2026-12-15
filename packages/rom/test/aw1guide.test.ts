import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GuideNode, MapGuide } from '@awm/engine';
import { readRom, type RomInfo } from '../src/index.js';
import { recordedOrders } from '../src/aw1guide.js';

const romPath = (name: string) => fileURLToPath(new URL(`../../../roms/${name}`, import.meta.url));
const load = (name: string): RomInfo | null => (existsSync(romPath(name)) ? readRom(new Uint8Array(readFileSync(romPath(name)))) : null);

const A = 0x01;
const LEFT = 0x20;
const RIGHT = 0x10;
const UP = 0x40;
const DOWN = 0x80;

describe('recordedOrders', () => {
  it('turns Troop Orders day 1 presses into two moves that wait', () => {
    const keys = [A, LEFT, LEFT, LEFT, A, A, RIGHT, RIGHT, RIGHT, DOWN, DOWN, DOWN, A, UP, A, A].map((key, i) => ({ cursor: i === 0 ? { x: 13, y: 5 } : null, key }));
    expect(recordedOrders({ cursor: null, keys })).toEqual([
      { x: 13, y: 5, path: [[12, 5], [11, 5], [10, 5]] },
      { x: 13, y: 8, path: [[13, 7]] },
    ]);
  });

  it('reads two menu presses as Fire on the first target, and a new view as a new order', () => {
    const keys = [A, LEFT, LEFT, A, A, A, A, LEFT, A, A, A].map((key, i) => ({ cursor: i === 0 ? { x: 10, y: 2 } : i === 6 ? { x: 9, y: 7 } : null, key }));
    expect(recordedOrders({ cursor: null, keys })).toEqual([
      { x: 10, y: 2, path: [[9, 2], [8, 2]], fire: true },
      { x: 9, y: 7, path: [[8, 7]], fire: true },
    ]);
  });
});

/** Waiting steps from which no input is ever let through: the person would be stuck there. */
function deadEnds(g: MapGuide): number[] {
  const goes = (i: number, seen: Set<number>): boolean => {
    const n: GuideNode | undefined = g.nodes[i];
    if (!n || seen.has(i)) return false;
    seen.add(i);
    if (n.type === 'accept' || n.type === 'end' || n.type === 'enemy') return true;
    if (n.type === 'on' || n.type === 'input') return false;
    if (n.type === 'test') return goes(n.ok, seen) || goes(n.wrong, seen);
    return goes(n.next, seen);
  };
  return g.nodes.flatMap((n, i) => ((n.type === 'on' && !n.events.some((e) => goes(e.next, new Set()))) || (n.type === 'input' && !goes(n.next, new Set())) ? [i] : []));
}

describe('AW1 Field Training guidance', () => {
  for (const file of ['AdvanceWars1.gba', 'AdvanceWars1-EU.gba']) {
    const info = load(file);
    it.skipIf(!info)(`reads the tutorial of every Field Training map (${file})`, () => {
      const training = info!.missions.filter((m) => m.group === 'training');
      expect(training).toHaveLength(14);
      for (const m of training) {
        const g = m.map.guide;
        expect(g, m.id).toBeDefined();
        expect(deadEnds(g!), m.id).toEqual([]);
        expect(g!.nodes.every((n) => n.type !== 'say' || n.lines.every((l) => /^aw1:/.test(l.face) && l.text)), m.id).toBe(true);
      }
      // Olaf's turns are recordings in the first two maps only; the others hand him to the computer.
      expect(training.filter((m) => m.map.scriptedTurns).map((m) => m.id)).toEqual(['aw1:115', 'aw1:116']);
    });

    it.skipIf(!info)(`stops the briefing of Troop Orders where the script waits for the player (${file})`, () => {
      const m = info!.missions.find((x) => x.id === 'aw1:115')!;
      const nodes = m.map.guide!.nodes;
      // The briefing runs up to the first wait: before 0.1.2 it ran on into the correction "No, not there.".
      const said: string[] = [];
      let i = 0;
      for (let n = nodes[i]; n?.type === 'say'; n = nodes[(i = n.next)]) said.push(...n.lines.map((l) => l.text));
      expect(nodes[i]?.type).toBe('input');
      expect(said.some((t) => /infantry/.test(t))).toBe(true);
      expect(m.map.dialogues?.some((d) => d.when.type === 'start')).toBeFalsy();
      const test = nodes[(nodes[i] as Extract<GuideNode, { type: 'input' }>).next];
      expect(test).toMatchObject({ type: 'test', tiles: [{ x: 3, y: 5 }] });
      expect(m.map.scriptedTurns).toEqual([
        { player: 1, day: 1, orders: [{ x: 13, y: 5, path: [[12, 5], [11, 5], [10, 5]] }, { x: 13, y: 8, path: [[13, 7]] }] },
        { player: 1, day: 2, orders: [{ x: 13, y: 7, path: [[12, 7], [11, 7]] }] },
      ]);
    });
  }
});
