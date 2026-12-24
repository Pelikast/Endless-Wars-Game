import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Container, Graphics, Sprite, Text } from 'pixi.js';
import type { GameState, StructureState } from '@awm/engine';
import { markFrame } from '../src/render/marks.js';
import { drawStructures, propertyBadge, structureHpBox, structureHpTile } from '../src/render/theme.js';
import { cardRaise } from '../src/render/diorama/cards.js';
import { drawingTile } from '../src/render/diorama/voxels.js';

/** A canvas without a DOM: it takes any drawing and measures every text alike. */
class FakeCanvas {
  width = 0;
  height = 0;
  getContext(): unknown {
    return new Proxy({}, { get: (_, key) => (key === 'measureText' ? () => ({ width: 8, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2 }) : () => undefined), set: () => true });
  }
}

const globals = globalThis as Record<string, unknown>;
const saved = { document: globals['document'], HTMLCanvasElement: globals['HTMLCanvasElement'] };
beforeAll(() => {
  globals['HTMLCanvasElement'] = FakeCanvas;
  globals['document'] = { createElement: () => new FakeCanvas() };
});
afterAll(() => Object.assign(globals, saved));

const structure = (over: Partial<StructureState>): StructureState => ({
  id: 1, type: 'blackCannon', x: 2, y: 3, width: 2, height: 2, facing: 'down', owner: 1, hp: 60, maxHp: 99, destroyed: false, countdown: 0, interval: 1, targets: [], ...over,
});

/** What a drawn layer is made of, leaf by leaf. */
function leaves(c: Container, out: Container[] = []): Container[] {
  if (!c.children.length) out.push(c);
  for (const child of c.children) leaves(child, out);
  return out;
}

describe('the marks the themes draw over the terrain', () => {
  it('are pictures, the only drawings the HD-2D board stands up (no vector drawing nor text)', () => {
    const s = { structures: [structure({}), structure({ id: 2, type: 'laser', x: 6, width: 1, height: 1 }), structure({ id: 3, type: 'minicannon', x: 8, width: 1, height: 1, destroyed: true })] } as Pick<GameState, 'structures'> as GameState;
    const drawn = leaves(drawStructures(s, ['orangeStar', 'blackHole'], 32, () => 0x7a4fa3));
    // A block and its hit points for each standing structure; the destroyed 1x1 one left a plain.
    expect(drawn).toHaveLength(4);
    for (const d of drawn) {
      expect(d).toBeInstanceOf(Sprite);
      expect(d).not.toBeInstanceOf(Graphics);
      expect(d).not.toBeInstanceOf(Text);
    }
    expect(propertyBadge('lab', 0xe8513c, 0, 0, 32)).toBeInstanceOf(Sprite);
    expect(propertyBadge('plain', null, 0, 0, 32)).toBeNull();
  });

  it('leave nothing of a destroyed 1x1 structure, whose tile the games turn into a plain', () => {
    const gone = { width: 1, height: 1, destroyed: true };
    const count = (st: StructureState, drawing?: () => Container | null) => drawStructures({ structures: [st] } as Pick<GameState, 'structures'> as GameState, ['blackHole'], 32, () => 0, drawing).children.length;
    for (const type of ['minicannon', 'laser', 'blackCrystal'] as const) expect(count(structure({ type, ...gone }))).toBe(0);
    // Not even a ROM's drawing is asked for.
    expect(count(structure({ type: 'laser', ...gone }), () => new Sprite())).toBe(0);
    // A big one stays as a wreck, and the Grand Bolt's weak point as its body.
    expect(count(structure({ destroyed: true }))).toBe(1);
    expect(count(structure({ type: 'gboltWeakPoint', ...gone }))).toBe(1);
  });

  it('stand on the tile they mark, in whole board pixels', () => {
    expect(markFrame({ left: 4.25, top: 4.75, right: 16, bottom: 15.5 })).toEqual({ x: 4, y: 4, w: 12, h: 12 });
    for (const size of [16, 24, 32, 48]) {
      // The HD-2D board stands a picture on the tile under the middle of its bottom edge (`drawingTile`).
      for (const st of [structure({}), structure({ x: 5, y: 1, width: 3, height: 3 }), structure({ x: 0, y: 0, width: 1, height: 1 })]) {
        const [tx, ty] = structureHpTile(st);
        const f = markFrame(structureHpBox(size));
        expect(drawingTile((tx * size + f.x) / size, (ty * size + f.y + f.h) / size, f.w / size)).toEqual([tx, ty]);
        expect([tx, ty]).toEqual([st.x + Math.floor(st.width / 2), st.y + st.height - 1]);
      }
      const badge = propertyBadge('comTower', null, 3 * size, 5 * size, size)!;
      expect(drawingTile(badge.x / size, (badge.y + badge.height) / size, badge.width / size)).toEqual([3, 5]);
    }
  });

  it("stand in front of every row seen from above, as the classic board draws them over all", () => {
    const span = 40;
    // A mark on row 3 against the standing drawing of row 4 (a building's top reaching into row 3).
    expect(cardRaise(0, 3.5, true, span)).toBeGreaterThan(cardRaise(0, 4.5, false, span));
    expect(cardRaise(0, 0.5, true, span)).toBeGreaterThan(cardRaise(0, span - 0.5, false, span));
    // Without marks the nearer row stays in front, and the ground's height does not change the order.
    expect(cardRaise(0.1, 4.5, false, span) + 0.1).toBeGreaterThan(cardRaise(0, 3.5, false, span));
  });
});
