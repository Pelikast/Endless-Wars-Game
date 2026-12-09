import { describe, expect, it } from 'vitest';
import { GAME_RULES, resolveRuleset } from '@awm/engine';
import { copyArea, pasteArea } from '../src/editor/area.js';
import { mapFileText, newMap, paintTile, parseMapFile, placeUnit, unitAt } from '../src/editor/doc.js';
import { setMapField } from '../src/editor/form.js';
import { resizeMap, transformMap } from '../src/editor/reshape.js';
import { Editor } from '../src/editor/editor.js';
import { bannerHtml, toolsHtml } from '../src/ui/editor/bars.js';
import { mapHtml } from '../src/ui/editor/panels.js';
import type { EditorView } from '../src/ui/editor/view.js';

const exact = resolveRuleset({ base: 'awds' }, GAME_RULES);
const view = (ed: Editor): EditorView => ({ ed, color: () => '#000', exact: () => exact });

function playable() {
  const m = newMap(8, 6);
  m.name = 'Orders';
  paintTile(m, 0, 0, 'hq', 0);
  paintTile(m, 7, 5, 'hq', 1);
  placeUnit(m, 2, 2, 'infantry', 0);
  placeUnit(m, 5, 3, 'tank', 1);
  return m;
}

describe("editor: the computer's orders of placed units", () => {
  it('sets an order on the unit under the cursor, a target by a tap for orders 8-10', () => {
    const ed = new Editor(playable());
    ed.setTool('unit');
    ed.cursor = [5, 3];
    expect(toolsHtml(view(ed))).toContain('data-set="unitOrder"');
    expect(toolsHtml(view(ed))).not.toContain('data-cmd="aiTarget"');
    ed.setUnitOrder(9);
    // Orders 8-10 aim at the unit's own tile until another is picked.
    expect(unitAt(ed.map, 5, 3)).toMatchObject({ aiOrder: 9, aiTarget: { x: 5, y: 3 } });
    expect(toolsHtml(view(ed))).toContain('data-cmd="aiTarget"');
    ed.startAiTargetPick();
    expect(bannerHtml(ed)).toContain('data-cmd="endPick"');
    expect(ed.pickedTiles()).toEqual([[5, 3]]);
    ed.tap(1, 4);
    expect(unitAt(ed.map, 5, 3)!.aiTarget).toEqual({ x: 1, y: 4 });
    expect([ed.pick, ed.cursor]).toEqual([null, [5, 3]]);
    // One undo step each: the target, then the order.
    ed.undo();
    expect(unitAt(ed.map, 5, 3)!.aiTarget).toEqual({ x: 5, y: 3 });
    ed.setUnitOrder(7);
    expect(unitAt(ed.map, 5, 3)).toMatchObject({ aiOrder: 7 });
    expect(unitAt(ed.map, 5, 3)!.aiTarget).toBeUndefined();
    ed.setUnitOrder(null);
    expect('aiOrder' in unitAt(ed.map, 5, 3)!).toBe(false);
  });

  it('keeps the settings when the unit is placed again with another HP, and saves them', () => {
    const ed = new Editor(playable());
    ed.cursor = [5, 3];
    ed.setUnitOrder(8);
    placeUnit(ed.map, 5, 3, 'tank', 1, 50);
    expect(unitAt(ed.map, 5, 3)).toMatchObject({ hp: 50, aiOrder: 8, aiTarget: { x: 5, y: 3 } });
    expect(parseMapFile(mapFileText(ed.map)).units.find((u) => u.type === 'tank')).toMatchObject({ aiOrder: 8, aiTarget: { x: 5, y: 3 } });
  });

  it("keeps an AW1 / AW2 unit's AI mode when it is placed again with another owner", () => {
    const m = playable();
    m.units[1] = { ...m.units[1]!, aiMode: 4 };
    placeUnit(m, 5, 3, 'tank', 0);
    expect(unitAt(m, 5, 3)).toMatchObject({ owner: 0, aiMode: 4 });
    expect(parseMapFile(mapFileText(m)).units.find((u) => u.type === 'tank')!.aiMode).toBe(4);
  });

  it('moves targets with the map and drops those that leave it', () => {
    const m = playable();
    m.units[1] = { ...m.units[1]!, aiOrder: 9, aiTarget: { x: 7, y: 1 } };
    transformMap(m, 'flipH');
    expect(m.units[1]!.aiTarget).toEqual({ x: 0, y: 1 });
    transformMap(m, 'flipH');
    resizeMap(m, 7, 6);
    expect(m.units[1]!.aiTarget).toBeUndefined();
    m.units[1] = { ...m.units[1]!, aiTarget: { x: 6, y: 3 } };
    const clip = copyArea(m, { x0: 4, y0: 2, x1: 6, y1: 4 });
    pasteArea(m, clip, 1, 0);
    expect(unitAt(m, 2, 1)!.aiTarget).toEqual({ x: 3, y: 1 });
    pasteArea(m, clip, 5, 0);
    expect(unitAt(m, 6, 1)!.aiTarget).toBeUndefined();
    expect(() => parseMapFile(mapFileText(m))).not.toThrow();
  });

  it("sets the map's profile set in the map panel", () => {
    const ed = new Editor(playable());
    expect(mapHtml(ed, 'victory').body).toContain('data-map="aiProfileSet"');
    expect(mapHtml(ed).page).toBe('general');
    setMapField(ed.map, 'aiProfileSet', '23');
    expect(ed.map.aiProfileSet).toBe(23);
    setMapField(ed.map, 'aiProfileSet', '99');
    expect(ed.map.aiProfileSet).toBe(41);
    setMapField(ed.map, 'aiProfileSet', '');
    expect(ed.map.aiProfileSet).toBeUndefined();
  });
});
