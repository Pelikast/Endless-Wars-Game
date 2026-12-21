import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamepadInput } from '../src/input/gamepad.js';
import { createGame, describeCustomRules, GAME_RULES, resolveRuleset, type CustomRules, type MapDef } from '@awm/engine';
import {
  addPlayer,
  fillArea,
  mapFileText,
  mapIssues,
  newMap,
  paintTile,
  parseMapFile,
  placeStructure,
  placeUnit,
  previewState,
  removePlayer,
  structureAt,
  MapFileError,
  unitAt,
} from '../src/editor/doc.js';
import { addLine, lineToText, moveItem, newScene, removeLine, removeScene, setLineFace, setSceneField, textToLine } from '../src/editor/dialogues.js';
import { setEventField, setMapField, setObjectiveField, setPlayerField } from '../src/editor/form.js';
import { mirrorMap, resizeMap, transformMap } from '../src/editor/reshape.js';
import { BRUSH_TERRAINS, Editor, TOOLS } from '../src/editor/editor.js';
import { exactValue, fieldValue, isChanged, presetActive, resetCard, setField, togglePreset } from '../src/editor/rules-edit.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { bannerHtml, toolsHtml } from '../src/ui/editor/bars.js';
import { mapCommand } from '../src/ui/editor/commands.js';
import { fileHtml } from '../src/ui/editor/file-panel.js';
import { issuesHtml, mapHtml, playersHtml } from '../src/ui/editor/panels.js';
import { menuHtml, pickPage } from '../src/ui/editor/frame.js';
import { RulesPanel } from '../src/ui/editor/rules-panel.js';
import { TalkPanel } from '../src/ui/editor/talk-panel.js';
import { controlSelector, sizeAttr, type EditorView, type SizeField } from '../src/ui/editor/view.js';
import { Session } from '../src/game/session.js';

const exact = resolveRuleset({ base: 'awds' }, GAME_RULES);

/** A small playable map: two HQs, a factory each and an infantry each. */
function playable() {
  const m = newMap(8, 6);
  m.name = 'Test';
  paintTile(m, 0, 0, 'hq', 0);
  paintTile(m, 7, 5, 'hq', 1);
  paintTile(m, 1, 0, 'base', 0);
  paintTile(m, 6, 5, 'base', 1);
  placeUnit(m, 2, 2, 'infantry', 0);
  placeUnit(m, 5, 3, 'tank', 1, 70);
  return m;
}

describe('map document', () => {
  it('creates, paints, fills and keeps owners only on properties', () => {
    const m = newMap(3, 99);
    expect([m.width, m.height, m.tiles.length]).toEqual([5, 50, 250]);
    paintTile(m, 0, 0, 'mountain', 1);
    expect(m.tiles[0]).toEqual({ terrain: 'mountain' });
    paintTile(m, 1, 0, 'city', 1);
    expect(m.tiles[1]).toEqual({ terrain: 'city', owner: 1 });
    expect(fillArea(m, 4, 4, 'sea')).toBe(248);
    expect(m.tiles.filter((t) => t.terrain === 'sea').length).toBe(248);
  });

  it('places structures on structure tiles, removes them when painted over', () => {
    const m = newMap(10, 10);
    placeUnit(m, 4, 4, 'infantry', 0);
    expect(placeStructure(m, 'blackCannon', 3, 3, 1, 'up')).toBe(true);
    expect(m.units).toHaveLength(0);
    expect(m.tiles[4 * 10 + 4]!.terrain).toBe('structure');
    expect(m.structures).toEqual([{ type: 'blackCannon', x: 3, y: 3, facing: 'up', owner: 1 }]);
    expect(placeStructure(m, 'volcano', 8, 8, null)).toBe(false);
    expect(placeUnit(m, 4, 4, 'tank', 0)).toBe(false);
    paintTile(m, 5, 5, 'wood');
    expect(m.structures).toBeUndefined();
    expect(m.tiles[3 * 10 + 3]!.terrain).toBe('plain');
    expect(m.tiles[5 * 10 + 5]!.terrain).toBe('wood');
  });

  it('resizes and removes players with what they own', () => {
    const m = playable();
    m.objectives = [{ type: 'protectUnit', player: 1, unit: 1 }, { type: 'reach', player: 0, x: 7, y: 5 }];
    addPlayer(m);
    expect(m.players.map((p) => p.army)).toEqual(['orangeStar', 'blueMoon', 'greenEarth']);
    placeUnit(m, 0, 5, 'mech', 2);
    resizeMap(m, 6, 6);
    expect(m.width).toBe(6);
    expect(m.objectives).toEqual([{ type: 'protectUnit', player: 1, unit: 1 }]);
    expect(m.units.map((u) => u.type)).toEqual(['infantry', 'tank', 'mech']);
    removePlayer(m, 0);
    expect(m.units).toEqual([{ type: 'tank', owner: 0, x: 5, y: 3, hp: 70 }, { type: 'mech', owner: 1, x: 0, y: 5 }]);
    expect(m.objectives).toEqual([{ type: 'protectUnit', player: 0, unit: 0 }]);
    expect(m.tiles[0]).toEqual({ terrain: 'hq', owner: null });
    expect(removePlayer(m, 0)).toBe(false);
  });

  it('lists what stops a map from being played', () => {
    const m = newMap(6, 6);
    const codes = mapIssues(m, exact).map((i) => i.code);
    expect(codes).toEqual(['noName', 'playerEmpty', 'playerEmpty']);
    const ok = playable();
    expect(mapIssues(ok, exact)).toEqual([]);
    ok.players[1]!.team = 0;
    placeUnit(ok, 3, 3, 'lander', 0);
    expect(mapIssues(ok, exact).map((i) => i.code)).toEqual(['oneTeam', 'unitTerrain']);
  });

  it('draws a preview state and plays the map', () => {
    const m = playable();
    placeStructure(m, 'minicannon', 4, 0, 1);
    const s = previewState(m, exact);
    expect(s.units.map((u) => u.hp)).toEqual([100, 70]);
    expect(s.structures).toHaveLength(1);
    const game = new Session({ mapId: 'edit', map: m, base: 'awds', cos: [null, null], seed: 3 });
    expect(game.state.units).toHaveLength(2);
  });

  it('exports and imports map files, refusing broken ones', () => {
    const m = playable();
    m.rules = { base: 'aw2', custom: { general: { luck: 0 } } };
    const back = parseMapFile(mapFileText(m));
    expect(back).toEqual(m);
    expect(parseMapFile(JSON.stringify(DEMO_MAPS.houseRules)).rules.custom).toBeTruthy();
    expect(() => parseMapFile('{')).toThrow(MapFileError);
    expect(() => parseMapFile(JSON.stringify({ ...m, tiles: m.tiles.slice(1) }))).toThrow('tiles');
    expect(() => parseMapFile(JSON.stringify({ ...m, rules: { base: 'aw2', custom: { general: { luck: 900 } } } }))).toThrow('rules');
    expect(() => parseMapFile(JSON.stringify({ ...m, units: [{ type: 'dragon', owner: 0, x: 0, y: 0 }] }))).toThrow('units');
  });
});

describe('editor', () => {
  it('paints with tools, undoes and redoes, one step per stroke', () => {
    const ed = new Editor(newMap(6, 6));
    ed.terrain = 'road';
    ed.tap(1, 1);
    ed.strokeStart();
    ed.tap(2, 1);
    ed.tap(3, 1);
    ed.strokeEnd();
    expect(ed.map.tiles.filter((t) => t.terrain === 'road')).toHaveLength(3);
    ed.undo();
    expect(ed.map.tiles.filter((t) => t.terrain === 'road')).toHaveLength(1);
    ed.redo();
    expect(ed.map.tiles.filter((t) => t.terrain === 'road')).toHaveLength(3);
    ed.setTool('unit');
    ed.unitType = 'recon';
    ed.unitOwner = 1;
    ed.tap(4, 4);
    ed.setTool('erase');
    ed.tap(1, 1);
    expect(ed.map.tiles[7]!.terrain).toBe('plain');
    ed.tap(4, 4);
    expect(ed.map.units).toHaveLength(0);
    ed.undo();
    expect(ed.map.units).toEqual([{ type: 'recon', owner: 1, x: 4, y: 4 }]);
  });

  it('loads units into transports, takes them out, and the game starts with them aboard', () => {
    const ed = new Editor(playable());
    ed.setTool('unit');
    ed.unitType = 'apc';
    ed.tap(3, 3);
    ed.unitType = 'mech';
    ed.unitHp = 50;
    ed.tap(3, 3);
    expect(ed.map.units.find((u) => u.type === 'apc')!.cargo).toEqual([{ type: 'mech', hp: 50 }]);
    // Full: nothing happens (the APC is not replaced); a tank is not carried: it replaces the APC.
    ed.unitType = 'infantry';
    ed.tap(3, 3);
    expect(ed.map.units.find((u) => u.type === 'apc')!.cargo).toHaveLength(1);
    // Another owner keeps the cargo, a game starts with it aboard.
    ed.unitType = 'apc';
    ed.unitOwner = 1;
    ed.tap(3, 3);
    const s = createGame(ed.map, ed.rules(), 1);
    const apc = s.units.find((u) => u.type === 'apc')!;
    expect(s.units.find((u) => u.carriedBy === apc.id)).toMatchObject({ type: 'mech', owner: 1, hp: 50 });
    expect(mapIssues(ed.map, ed.rules())).toEqual([]);
    expect(parseMapFile(JSON.stringify(ed.map)).units).toEqual(ed.map.units);
    ed.cursor = [3, 3];
    ed.unload(0);
    expect(ed.map.units.find((u) => u.type === 'apc')!.cargo).toBeUndefined();
    ed.undo();
    expect(ed.map.units.find((u) => u.type === 'apc')!.cargo).toHaveLength(1);
    ed.unitType = 'tank';
    ed.tap(3, 3);
    expect(ed.map.units.find((u) => u.x === 3 && u.y === 3)).toEqual({ type: 'tank', owner: 1, x: 3, y: 3, hp: 50 });
    // A hand-edited file with too much cargo is reported.
    const bad = { ...ed.map, units: [...ed.map.units, { type: 'apc' as const, owner: 0, x: 4, y: 4, cargo: [{ type: 'infantry' as const }, { type: 'mech' as const }] }] };
    expect(mapIssues(bad, ed.rules()).map((i) => i.code)).toContain('cargo');
  });

  it('selects, copies, cuts, pastes and clears areas', () => {
    const m = playable();
    placeStructure(m, 'minicannon', 3, 0, 1);
    m.objectives = [{ type: 'protectUnit', player: 1, unit: 1 }];
    const ed = new Editor(m);
    ed.setTool('select');
    // Tap one corner, then the other (any order).
    ed.tap(3, 3);
    expect(ed.selecting).toBe(true);
    ed.tap(0, 0);
    expect(ed.area()).toEqual({ x0: 0, y0: 0, x1: 3, y1: 3 });
    expect(ed.copy()).toBe(true);
    const clip = ed.clipboard!;
    expect([clip.width, clip.height, clip.units.length, clip.structures.length]).toEqual([4, 4, 1, 1]);
    ed.startPaste();
    expect(ed.brushSize()).toEqual([4, 4]);
    ed.tap(4, 2);
    const at = (x: number, y: number) => ed.map.tiles[y * ed.map.width + x]!;
    expect(at(4, 2)).toEqual({ terrain: 'hq', owner: 0 });
    expect(ed.map.units.some((u) => u.type === 'infantry' && u.x === 6 && u.y === 4)).toBe(true);
    // The tank under the paste is gone, and the objective protecting it with it; the cannon is pasted too.
    expect(ed.map.units.some((u) => u.type === 'tank')).toBe(false);
    expect(ed.map.objectives).toEqual([]);
    expect(ed.map.structures).toHaveLength(2);
    // Pasting near the edge drops what falls outside (the cannon would land at x = 9).
    ed.tap(6, 4);
    expect(ed.map.structures).toHaveLength(2);
    expect(at(7, 4)).toEqual({ terrain: 'base', owner: 0 });
    ed.undo();
    ed.undo();
    expect(ed.map.units.some((u) => u.type === 'tank')).toBe(true);
    ed.cancel();
    expect(ed.pasting).toBe(false);
    // Drag selection, cut: the area becomes plains without units, and can be pasted back.
    ed.strokeStart();
    ed.tap(1, 0);
    ed.tap(2, 1);
    ed.tap(2, 2);
    ed.strokeEnd();
    expect(ed.area()).toEqual({ x0: 1, y0: 0, x1: 2, y1: 2 });
    ed.cut();
    expect(at(1, 0)).toEqual({ terrain: 'plain' });
    expect(ed.map.units.some((u) => u.x === 2 && u.y === 2)).toBe(false);
    ed.startPaste();
    ed.tap(1, 0);
    expect(at(1, 0)).toEqual({ terrain: 'base', owner: 0 });
    expect(ed.map.units.some((u) => u.type === 'infantry' && u.x === 2 && u.y === 2)).toBe(true);
    ed.cancel();
    ed.cancel();
    expect(ed.selection).toBeNull();
  });

  it('eyedropper, cycling brushes, cursor and objective picking', () => {
    const ed = new Editor(playable());
    ed.showInfo(5, 3);
    expect([ed.tool, ed.unitType, ed.unitOwner, ed.unitHp]).toEqual(['unit', 'tank', 1, 70]);
    ed.showInfo(7, 5);
    expect([ed.tool, ed.terrain, ed.owner]).toEqual(['terrain', 'hq', 1]);
    ed.terrain = 'plain';
    ed.cycleUnit(1);
    expect(ed.terrain).toBe('river');
    ed.moveCursor(-9, 9);
    expect(ed.cursor).toEqual([0, 5]);
    ed.map.objectives = [{ type: 'capture', player: 0, tiles: [] }];
    ed.pick = { kind: 'objective', index: 0 };
    ed.tap(3, 3);
    ed.tap(4, 3);
    ed.tap(3, 3);
    expect(ed.map.objectives[0]).toEqual({ type: 'capture', player: 0, tiles: [{ x: 4, y: 3 }] });
    expect(ed.pickedTiles()).toEqual([[4, 3]]);
    expect(ed.cancel()).toBe(true);
    expect(ed.cancel()).toBe(false);
  });

  it('places reinforcements in an event layer', () => {
    const ed = new Editor(playable());
    ed.map.events = [{ day: 3, player: 1, kind: 'reinforcements' }];
    ed.layer = 0;
    ed.setTool('unit');
    ed.unitOwner = 1;
    ed.tap(6, 4);
    expect(ed.map.units).toHaveLength(2);
    expect(ed.map.events[0]!.units).toEqual([{ type: 'infantry', owner: 1, x: 6, y: 4 }]);
    expect(structureAt(ed.map, 6, 4)).toBeUndefined();
  });
});

describe('custom rules editing', () => {
  it('reads exact values and stores only real changes', () => {
    expect(exactValue(exact, 'units.tank.cost')).toBe(7000);
    expect(exactValue(exact, 'general.luck')).toBe(null);
    expect(exactValue(exact, 'units.apc.capacity')).toBe(1);
    expect(exactValue(exact, 'units.infantry.captures')).toBe(true);
    expect(exactValue(exact, 'moveCosts.foot.mountain')).toBe(2);
    expect(exactValue(exact, 'moveCosts.tires.sea')).toBe(-1);
    expect(exactValue(exact, 'cos.awds:max.blocks.0.stats.directCombat.firepower')).toBe(20);
    const c: CustomRules = {};
    setField(c, exact, 'units.tank.cost', 6000);
    setField(c, exact, 'units.tank.move', 5);
    setField(c, exact, 'units.tank.primary.infantry', 300, [0, 255]);
    setField(c, exact, 'cos.awds:max.blocks.1.goodLuck', 30);
    expect(c).toEqual({ units: { tank: { cost: 6000, move: 5, primary: { infantry: 255 } } }, cos: { 'awds:max': { blocks: [undefined, { goodLuck: 30 }] } } });
    expect(fieldValue(c, exact, 'units.tank.cost')).toBe(6000);
    expect(isChanged(c, 'units.tank.cost')).toBe(true);
    setField(c, exact, 'units.tank.cost', 7000);
    expect(isChanged(c, 'units.tank.cost')).toBe(false);
    resetCard(c, 'units.tank');
    setField(c, exact, 'cos.awds:max.blocks.1.goodLuck', 10);
    expect(c).toEqual({});
  });

  it('turns presets on and off, and describeCustomRules lists them', () => {
    const c: CustomRules = {};
    togglePreset(c, exact, 'noLuck');
    togglePreset(c, exact, 'noPowers');
    expect(presetActive(c, 'noLuck')).toBe(true);
    expect(describeCustomRules(exact, c).map((x) => x.field)).toEqual(['luck', 'powers']);
    togglePreset(c, exact, 'noLuck');
    expect(c).toEqual({ general: { powers: false } });
  });
});

describe('editor with a gamepad', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('moves, paints with A, picks up with Y, cycles brushes with shoulders and opens the menu with B', () => {
    const ed = new Editor(playable());
    let state = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
    const press = (...b: number[]) => (state = { ...state, buttons: state.buttons.map((_, i) => ({ pressed: b.includes(i) })) });
    vi.stubGlobal('navigator', { getGamepads: () => [state] });
    let menu = 0;
    const input = new GamepadInput({ ctrl: ed, modalKey: () => false, zoom: () => {}, menu: () => menu++ }, () => {});
    ed.terrain = 'wood';
    press(15);
    input.poll(0, 16);
    press(0);
    input.poll(20, 16);
    expect(ed.map.tiles[1]!.terrain).toBe('wood');
    press(5);
    input.poll(40, 16);
    expect(ed.terrain).not.toBe('wood');
    press(3);
    input.poll(60, 16);
    expect(ed.terrain).toBe('wood');
    press(1);
    input.poll(80, 16);
    expect(menu).toBe(1);
  });
});

describe('map transforms and symmetry', () => {
  const sample = () => {
    const m = newMap(7, 5);
    paintTile(m, 0, 0, 'city', 0);
    paintTile(m, 1, 4, 'wood');
    placeUnit(m, 0, 1, 'tank', 0);
    placeStructure(m, 'minicannon', 6, 0, 1, 'left');
    m.objectives = [{ type: 'reach', player: 0, x: 1, y: 4 }];
    return m;
  };

  it('flips, turns and turns back', () => {
    const m = sample();
    transformMap(m, 'flipH');
    expect(m.tiles[6]).toEqual({ terrain: 'city', owner: 0 });
    expect(m.units[0]).toMatchObject({ x: 6, y: 1 });
    expect(m.structures?.[0]).toMatchObject({ x: 0, y: 0, facing: 'right' });
    expect(m.objectives?.[0]).toMatchObject({ x: 5, y: 4 });
    const q = sample();
    transformMap(q, 'rotateCW');
    expect([q.width, q.height]).toEqual([5, 7]);
    expect(q.tiles[4]).toEqual({ terrain: 'city', owner: 0 }); // (0,0) -> (4,0)
    expect(q.structures?.[0]).toMatchObject({ x: 4, y: 6, facing: 'up' });
    for (let i = 0; i < 3; i++) transformMap(q, 'rotateCW');
    expect(q).toEqual(sample());
  });

  it('mirrors one half onto the other with the armies swapped', () => {
    const m = sample();
    placeUnit(m, 6, 4, 'infantry', 1); // in the right half: replaced
    mirrorMap(m, 'h');
    // The cannon sat in the right half: the mirrored city replaces it.
    expect(m.tiles[6]).toEqual({ terrain: 'city', owner: 1 });
    expect(m.structures).toBeUndefined();
    expect(m.tiles[4 * 7 + 5]).toEqual({ terrain: 'wood' });
    expect(m.units.map((u) => [u.type, u.owner, u.x, u.y])).toEqual([
      ['tank', 0, 0, 1],
      ['tank', 1, 6, 1],
    ]);
    const p = sample();
    mirrorMap(p, 'point');
    expect(p.tiles[4 * 7 + 6]).toEqual({ terrain: 'city', owner: 1 });
    expect(p.units.find((u) => u.owner === 1)).toMatchObject({ x: 6, y: 3 });
  });

  /** A mission copy: a volcano (0..3, 0..3) shooting two days of tiles, an event waiting for tiles held. */
  const mission = () => {
    const m = newMap(10, 8);
    placeStructure(m, 'volcano', 0, 0, null);
    m.structures![0]!.targets = [[[5, 1], [9, 7]], [[8, 2]]];
    m.events = [
      { day: 1, units: [{ type: 'tank', owner: 0, x: 4, y: 4 }], held: { player: 0, tiles: [{ x: 2, y: 6 }, { x: 9, y: 0 }] } },
      { day: 2, units: [{ type: 'tank', owner: 0, x: 1, y: 5 }], held: { player: 0, tiles: [{ x: 8, y: 6 }] } },
    ];
    return m;
  };
  const kept = (m: MapDef) => parseMapFile(mapFileText(m));

  it('moves the tiles a volcano hits and an event waits for, and the map file keeps them (resize)', () => {
    // Narrower: the right side goes (x 9 and 8), lists keep their days; the second event, its one tile gone, goes too.
    const narrow = mission();
    resizeMap(narrow, 8, 8);
    expect(narrow.structures![0]!.targets).toEqual([[[5, 1]], []]);
    expect(narrow.events?.map((e) => e.held?.tiles)).toEqual([[{ x: 2, y: 6 }]]);
    expect(kept(narrow).structures![0]!.targets).toEqual(narrow.structures![0]!.targets);
    expect(kept(narrow).events?.[0]?.held).toEqual(narrow.events![0]!.held);
    // Shorter: the bottom goes (y 7 and 6).
    const short = mission();
    resizeMap(short, 10, 6);
    expect(short.structures![0]!.targets).toEqual([[[5, 1]], [[8, 2]]]);
    expect(short.events?.map((e) => e.held?.tiles)).toEqual([[{ x: 9, y: 0 }]]);
    expect(kept(short).events?.[0]?.held).toEqual(short.events![0]!.held);
    // Larger: everything stays where it was.
    const large = mission();
    resizeMap(large, 12, 10);
    expect(large.structures).toEqual(mission().structures);
    expect(large.events).toEqual(mission().events);
    // Every tile gone: the volcano no longer shoots, no event is left.
    const tiny = mission();
    tiny.structures![0]!.targets = [[[9, 7]]];
    resizeMap(tiny, 8, 6);
    expect(tiny.structures![0]!.targets).toBeUndefined();
    expect(tiny.events).toBeUndefined();
  });

  it("moves a strike's tile and the tile an event's structure covers, and drops what leaves the map", () => {
    const scripted = () => {
      const m = newMap(10, 8);
      m.events = [
        { day: 1, player: 1, every: 1, strike: { x: 9, y: 5, damage: 100, spares: 'blackHole' } },
        { day: 6, player: 1, every: 6, units: [{ type: 'oozium', owner: 1, x: 3, y: 2 }], whileStructure: { x: 3, y: 1 }, crush: true },
        { day: 6, player: 1, every: 6, units: [{ type: 'oozium', owner: 1, x: 9, y: 7 }], whileStructure: { x: 9, y: 6 }, crush: true },
      ];
      return m;
    };
    const flipped = scripted();
    transformMap(flipped, 'flipH');
    expect(flipped.events!.map((e) => [e.strike, e.whileStructure])).toEqual([[{ x: 0, y: 5, damage: 100, spares: 'blackHole' }, undefined], [undefined, { x: 6, y: 1 }], [undefined, { x: 0, y: 6 }]]);
    expect(kept(flipped).events).toEqual(flipped.events);
    // Narrower: the strike's tile and the third structure's go; that event goes (it would run without its structure).
    const narrow = scripted();
    resizeMap(narrow, 8, 8);
    expect(narrow.events).toEqual([{ day: 1, player: 1, every: 1 }, scripted().events![1]]);
  });

  it('moves them with the map (mirror, turns) and back', () => {
    const flipped = mission();
    transformMap(flipped, 'flipH');
    expect(flipped.structures![0]).toMatchObject({ x: 6, y: 0, targets: [[[4, 1], [0, 7]], [[1, 2]]] });
    expect(flipped.events![0]!.held!.tiles).toEqual([{ x: 7, y: 6 }, { x: 0, y: 0 }]);
    expect(kept(flipped).events![0]!.held).toEqual(flipped.events![0]!.held);
    const turned = mission();
    transformMap(turned, 'rotateCW');
    expect([turned.width, turned.height]).toEqual([8, 10]);
    expect(turned.structures![0]!.targets).toEqual([[[6, 5], [0, 9]], [[5, 8]]]);
    expect(turned.events![1]!.held!.tiles).toEqual([{ x: 1, y: 8 }]);
    expect(kept(turned).structures![0]!.targets).toEqual(turned.structures![0]!.targets);
    for (let i = 0; i < 3; i++) transformMap(turned, 'rotateCW');
    expect(turned).toEqual(mission());
    // Symmetry: the volcano in the kept half keeps its own tiles; a volcano copied over gets the mirrored ones.
    const sym = mission();
    mirrorMap(sym, 'h');
    expect(sym.structures?.map((st) => [st.x, st.targets])).toEqual([
      [0, [[[5, 1], [9, 7]], [[8, 2]]]],
      [6, [[[4, 1], [0, 7]], [[1, 2]]]],
    ]);
  });
});

describe('mission dialogue in the editor', () => {
  it('turns typed text into pages and back', () => {
    expect(textToLine('  Hello!\nSecond line \n\n\nNew page \r\n')).toBe('Hello!\nSecond line\fNew page');
    expect(lineToText('A\fB')).toBe('A\n\nB');
    expect(textToLine(lineToText('A\nB\fC'))).toBe('A\nB\fC');
    expect(textToLine('x'.repeat(5000)).length).toBe(1200);
  });

  it('moves items within bounds', () => {
    const l = [1, 2, 3];
    expect(moveItem(l, 0, -1)).toBe(false);
    expect(moveItem(l, 0, 1)).toBe(true);
    expect(l).toEqual([2, 1, 3]);
  });

  it('adds lines with speakers taking turns, and removes a scene with its last line', () => {
    const m = playable();
    m.dialogues = [newScene('aw2:andy')];
    const face = (player: number) => ['aw2:andy', 'aw2:max'][player]!;
    expect(addLine(m, 1, face)).toBe(false);
    addLine(m, 0, face);
    addLine(m, 0, face);
    expect(m.dialogues[0]!.lines.map((l) => [l.face, !!l.right])).toEqual([
      ['aw2:andy', false],
      ['aw2:max', true],
      ['aw2:andy', false],
    ]);
    const line = m.dialogues[0]!.lines[1]!;
    line.mood = 4;
    setLineFace(line, 'aw2:sami', 3);
    expect(line).toEqual({ face: 'aw2:sami', right: true, text: '' });
    expect(removeLine(m, 0, 0)).toBe('line');
    expect(removeLine(m, 0, 0)).toBe('line');
    expect(removeLine(m, 0, 0)).toBe('scene');
    expect(m.dialogues).toBeUndefined();
    expect(removeLine(m, 0, 0)).toBe(null);
    expect(removeScene(m, 0)).toBe(false);
  });

  it('keeps scenes and lines when the map is saved and read again', () => {
    const m = playable();
    const sc = newScene('aw2:andy');
    sc.lines[0]!.text = 'Go!\fNow.';
    m.dialogues = [sc, { when: { type: 'turn', day: 3, player: 1 }, lines: [{ face: 'soldier:blackHole', right: true, mood: 2, text: 'Hm.' }], repeat: true }];
    expect(parseMapFile(mapFileText(m)).dialogues).toEqual(m.dialogues);
  });

  it('follows removed players and moved tiles', () => {
    const m = playable();
    addPlayer(m);
    m.dialogues = [
      { when: { type: 'turn', day: 2, player: 1 }, lines: [{ face: 'aw2:andy', text: 'a' }] },
      { when: { type: 'end', winner: 2 }, lines: [{ face: 'aw2:andy', text: 'b', focus: { x: 1, y: 2 }, marks: [{ x: 7, y: 5 }] }] },
    ];
    removePlayer(m, 1);
    expect(m.dialogues).toEqual([{ when: { type: 'end', winner: 1 }, lines: [{ face: 'aw2:andy', text: 'b', focus: { x: 1, y: 2 }, marks: [{ x: 7, y: 5 }] }] }]);
    transformMap(m, 'flipH');
    expect(m.dialogues![0]!.lines[0]!.focus).toEqual({ x: 6, y: 2 });
    expect(m.dialogues![0]!.lines[0]!.marks).toEqual([{ x: 0, y: 5 }]);
    resizeMap(m, 5, 5);
    expect(m.dialogues![0]!.lines[0]!.marks).toBeUndefined();
    expect(m.dialogues![0]!.lines[0]!.focus).toBeUndefined();
  });
});

describe('editor state after map changes', () => {
  it('drops meter and power scenes watching a removed player, shifts the others', () => {
    const m = playable();
    addPlayer(m);
    addPlayer(m);
    m.dialogues = [
      { when: { type: 'meter', of: 1 }, lines: [{ face: 'aw2:andy', text: 'a' }] },
      { when: { type: 'power', of: 3, player: 0 }, lines: [{ face: 'aw2:andy', text: 'b' }] },
      { when: { type: 'meter', full: true }, lines: [{ face: 'aw2:andy', text: 'c' }] },
    ];
    removePlayer(m, 1);
    expect(m.dialogues.map((d) => d.when)).toEqual([{ type: 'power', of: 2, player: 0 }, { type: 'meter', full: true }]);
  });

  it('keeps brush owners on players of the map', () => {
    const ed = new Editor(playable());
    ed.edit(addPlayer);
    ed.edit(addPlayer);
    ed.terrain = 'city';
    ed.owner = 3;
    ed.unitOwner = 3;
    ed.structureOwner = 2;
    ed.edit((m) => removePlayer(m, 3));
    expect([ed.owner, ed.unitOwner, ed.structureOwner]).toEqual([null, 0, 2]);
    ed.owner = 2;
    ed.structureOwner = 2;
    ed.undo();
    ed.undo();
    ed.undo();
    expect(ed.map.players).toHaveLength(2);
    expect([ed.owner, ed.structureOwner]).toEqual([null, null]);
    ed.terrain = 'hq';
    ed.edit(addPlayer);
    ed.owner = 2;
    ed.edit((m) => removePlayer(m, 2));
    ed.tap(3, 3);
    expect(parseMapFile(mapFileText(ed.map)).tiles[3 * 8 + 3]).toEqual({ terrain: 'hq', owner: 0 });
    ed.load(newMap(6, 6));
    expect(ed.owner).toBe(0);
  });

  it('forgets the event layer and objective pick when they are gone, and keeps the cursor on the map', () => {
    const ed = new Editor(playable());
    ed.edit((m) => {
      m.events = [{ day: 2, player: 1 }];
      m.objectives = [{ type: 'reach', player: 0, x: 6, y: 4 }];
    });
    ed.layer = 0;
    ed.pick = { kind: 'objective', index: 0 };
    ed.cursor = [7, 5];
    ed.edit((m) => addPlayer(m) && removePlayer(m, 1));
    expect(ed.layer).toBeNull();
    expect(ed.pick).toEqual({ kind: 'objective', index: 0 });
    ed.edit((m) => resizeMap(m, 5, 5));
    expect(ed.pick).toBeNull();
    expect(ed.cursor).toEqual([4, 4]);
  });

  it('undo in the middle of a drag keeps what the drag painted as its own step', () => {
    const ed = new Editor(newMap(6, 6));
    const roads = () => ed.map.tiles.filter((t) => t.terrain === 'road').length;
    ed.terrain = 'road';
    ed.tap(0, 0);
    ed.strokeStart();
    ed.tap(1, 0);
    ed.tap(2, 0);
    ed.undo();
    expect(roads()).toBe(1);
    ed.tap(3, 0);
    ed.strokeEnd();
    expect(roads()).toBe(2);
    ed.undo();
    expect(roads()).toBe(1);
    ed.undo();
    expect(roads()).toBe(0);
  });

  it('a stroke started before the last one ended keeps its own undo step', () => {
    const ed = new Editor(newMap(6, 6));
    ed.terrain = 'road';
    ed.strokeStart();
    ed.tap(1, 0);
    ed.strokeStart();
    ed.tap(2, 0);
    ed.strokeEnd();
    ed.undo();
    expect(ed.map.tiles.filter((t) => t.terrain === 'road')).toHaveLength(1);
    ed.undo();
    expect(ed.map.tiles.filter((t) => t.terrain === 'road')).toHaveLength(0);
  });

  it('reading an event layer does not change the map', () => {
    const ed = new Editor(playable());
    ed.edit((m) => {
      m.events = [{ day: 2, player: 1 }];
    });
    const before = JSON.stringify(ed.map);
    expect(unitAt(ed.map, 1, 1, 0)).toBeUndefined();
    ed.layer = 0;
    ed.setTool('erase');
    ed.tap(1, 1);
    ed.setTool('select');
    ed.selection = { x0: 0, y0: 0, x1: 2, y1: 2 };
    ed.copy();
    ed.clearSelection();
    expect(JSON.stringify(ed.map)).toBe(before);
  });
});

describe('editor panels', () => {
  const view = (ed: Editor): EditorView => ({ ed, color: () => '#000', exact: () => exact });

  it('finds a redrawn control again by its data attributes', () => {
    expect(controlSelector({ dataset: { player: '1', pf: 'army' } })).toBe('[data-player="1"][data-pf="army"]');
    expect(controlSelector({ dataset: { cmd: 'who', player: '0', id: 'human-0' } }, ['cmd', 'id'])).toBe('[data-cmd="who"][data-id="human-0"]');
    expect(controlSelector({ dataset: { face: 'a"b\\c' } })).toBe('[data-face="a\\"b\\\\c"]');
    expect(controlSelector({ dataset: {} })).toBeNull();
  });

  it('resizes the map to the size typed in its panel, an empty field keeping its side', () => {
    const ed = new Editor(playable());
    const typed: Partial<Record<SizeField, number>> = { resW: 12 };
    const height = ed.map.height;
    let refits = 0;
    const ctx = { size: (field: SizeField, current: number) => typed[field] ?? current, resized: () => refits++, open: () => {}, close: () => {}, page: () => {} };
    expect(mapCommand(ed, 'resize', '', ctx)).toBe('touch');
    expect([ed.map.width, ed.map.height, refits]).toEqual([12, height, 1]);
    // The same size again changes nothing: the camera is not framed again.
    mapCommand(ed, 'resize', '', ctx);
    expect(refits).toBe(1);
  });

  it('picks the weather in the conditions page: a fixed one, or the game\'s random weather on a clear map', () => {
    const ed = new Editor(playable());
    const ctx = { size: (_: SizeField, current: number) => current, resized: () => {}, open: () => {}, close: () => {}, page: () => {} };
    const chip = (id: string) => `data-cmd="weather" data-id="${id}" aria-pressed="true"`;
    expect(mapHtml(ed, 'conditions').body).toContain(chip('clear'));
    mapCommand(ed, 'weather', 'rain', ctx);
    expect([ed.map.weather, ed.map.randomWeather]).toEqual(['rain', undefined]);
    mapCommand(ed, 'weather', 'random', ctx);
    expect([ed.map.weather, ed.map.randomWeather]).toEqual([undefined, true]);
    expect(mapHtml(ed, 'conditions').body).toContain(chip('random'));
    expect(parseMapFile(mapFileText(ed.map)).randomWeather).toBe(true);
    mapCommand(ed, 'weather', 'snow', ctx);
    expect([ed.map.weather, ed.map.randomWeather]).toEqual(['snow', undefined]);
  });

  it('never writes an attribute twice on a tag: the parser would drop the second one', () => {
    const ed = new Editor(playable());
    const pages = [mapHtml(ed).body, mapHtml(ed, 'conditions').body, mapHtml(ed, 'victory').body, fileHtml(ed, [], '', null, 'new').body, playersHtml(view(ed)).body, toolsHtml(view(ed))];
    for (const html of pages) {
      for (const tag of html.match(/<[a-z][^>]*>/g) ?? []) {
        const names = [...tag.matchAll(/\s([a-z-]+)=/g)].map((m) => m[1]);
        expect(names.filter((n, i) => names.indexOf(n) !== i), tag).toEqual([]);
      }
    }
    // The size fields are found by an attribute of their own.
    expect(mapHtml(ed).body).toContain(sizeAttr('resW'));
    expect(fileHtml(ed, [], '', null, 'new').body).toContain(sizeAttr('newH'));
  });

  it('draws the tools bar, the banner and the problems with their commands', () => {
    const ed = new Editor(playable());
    placeUnit(ed.map, 3, 3, 'apc', 0);
    ed.map.units[2]!.cargo = [{ type: 'infantry', hp: 50 }];
    ed.setTool('unit');
    ed.cursor = [3, 3];
    const bar = toolsHtml(view(ed));
    expect(bar).toContain('data-cmd="unload" data-id="0"');
    expect(bar).toContain('data-set="unitHp"');
    expect(bannerHtml(ed)).toBe('');
    ed.map.objectives = [{ type: 'capture', player: 0, tiles: [] }];
    ed.pick = { kind: 'objective', index: 0 };
    expect(bannerHtml(ed)).toContain('data-cmd="endPick"');
    const issues = mapIssues(ed.map, ed.rules());
    expect(issuesHtml(ed, issues)).toContain('class="block"');
  });

  it('sets map, player, objective and event fields from their inputs', () => {
    const m = playable();
    setMapField(m, 'dayLimit', '0');
    expect(m.dayLimit).toBeUndefined();
    setMapField(m, 'startingFunds', '2000000');
    expect(m.startingFunds).toBe(999990);
    expect(setPlayerField(m, 1, 'co', 'aw2:andy')).toBe(true);
    setPlayerField(m, 1, 'funds', '');
    expect(m.players[1]).toEqual({ army: 'blueMoon', team: 1, ai: true, co: 'aw2:andy' });
    expect(setPlayerField(m, 5, 'co', 'aw2:andy')).toBe(false);
    m.objectives = [{ type: 'destroyStructures', player: 0, count: 2 }];
    setObjectiveField(m, 0, 'count', '0');
    setObjectiveField(m, 0, 'kind', 'minicannon');
    expect(m.objectives[0]).toEqual({ type: 'destroyStructures', player: 0, kind: 'minicannon' });
    // A time limit is typed in minutes, kept in seconds, and a removed player's clock goes with it.
    m.objectives.push({ type: 'timeLimit', player: 1, timed: 0, seconds: 1800 });
    setObjectiveField(m, 1, 'minutes', '50');
    setObjectiveField(m, 1, 'timed', '0');
    expect(m.objectives[1]).toEqual({ type: 'timeLimit', player: 1, timed: 0, seconds: 3000 });
    setObjectiveField(m, 1, 'minutes', '5000');
    expect(m.objectives[1]).toMatchObject({ seconds: 999 * 60 });
    expect(parseMapFile(mapFileText(m)).objectives).toEqual(m.objectives);
    m.events = [{ day: 2, player: 0 }];
    setEventField(m, 0, 'day', '5000');
    setEventField(m, 0, 'funds', '300');
    setEventField(m, 0, 'player', '1');
    expect(m.events[0]).toEqual({ day: 99, player: 1, funds: [{ player: 1, amount: 300 }] });
    expect(parseMapFile(mapFileText(m)).events).toEqual(m.events);
  });

  it('sets a scene moment from its fields', () => {
    const sc = newScene('aw2:andy');
    expect(setSceneField(sc, 2, 'type', 'start', false)).toBe(false);
    setSceneField(sc, 2, 'type', 'meter', false);
    setSceneField(sc, 2, 'full', 'true', false);
    setSceneField(sc, 2, 'of', '1', false);
    setSceneField(sc, 2, 'player', '7', false);
    setSceneField(sc, 2, 'day', '', false);
    setSceneField(sc, 2, 'repeat', '', true);
    expect(sc).toEqual({ when: { type: 'meter', player: 1, full: true, of: 1 }, lines: [{ face: 'aw2:andy', text: '' }], repeat: true });
    expect(setSceneField(sc, 2, 'winner', '1', false)).toBe(false);
    // The moments only a ROM gives (tiles, armies, order tests to fill) are not offered.
    for (const rom of ['owns', 'meet', 'orders', 'allActed', 'noUnit', 'structures', 'sees', 'acted', 'moveEnd', 'nope']) expect(setSceneField(sc, 2, 'type', rom, false)).toBe(false);
    setSceneField(sc, 2, 'type', 'cannon', false);
    expect(sc.when).toEqual({ type: 'cannon', player: 0 });
    setSceneField(sc, 2, 'type', 'blast', false);
    expect(sc.when).toEqual({ type: 'blast', player: 0 });
  });

  it('closes a scene whose last line was removed, instead of opening the next one', () => {
    const ed = new Editor(playable());
    ed.map.dialogues = [newScene('aw2:andy'), newScene('aw2:max')];
    const talk = new TalkPanel(ed, () => () => null, {} as HTMLElement);
    const el = { dataset: {} } as HTMLElement;
    expect(talk.html()).toContain('data-cmd="talkLineDel" data-id="0:0"');
    talk.click('talkLineDel', '0:0', el);
    expect(ed.map.dialogues).toHaveLength(1);
    expect(talk.html()).not.toContain('talk-scene');
    talk.click('talkOpen', '0', el);
    expect(talk.html()).toContain('talk-scene');
  });
});

describe('editor windows, palettes and confirmations', () => {
  const view = (ed: Editor, asking: string | null = null): EditorView => ({ ed, color: () => '#000', exact: () => exact, asking });
  const count = (html: string, s: string) => html.split(s).length - 1;

  it('opens the page asked for, else the first', () => {
    const tabs = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ];
    expect(pickPage(tabs, 'b')).toBe('b');
    expect(pickPage(tabs, 'gone')).toBe('a');
    expect(pickPage(tabs, undefined)).toBe('a');
  });

  it('lists each panel and file action once in the menu, and no tool', () => {
    const ed = new Editor(playable());
    const html = menuHtml(ed, []).body;
    for (const p of ['map', 'players', 'goals', 'talk', 'rules', 'issues']) expect(count(html, `data-cmd="panel" data-id="${p}"`)).toBe(1);
    for (const c of ['save', 'import', 'export', 'publish', 'quit']) expect(count(html, `data-cmd="${c}"`)).toBe(1);
    expect(html).not.toContain('data-cmd="tool"');
    expect(html).not.toContain('data-cmd="terrain"');
  });

  it('shows the palette once, by name without pictures, and the tools once', () => {
    const ed = new Editor(playable());
    const html = toolsHtml(view(ed));
    expect(count(html, 'data-cmd="terrain"')).toBe(BRUSH_TERRAINS.length);
    expect(count(html, 'data-cmd="tool"')).toBe(TOOLS.length);
    expect(html).toContain(`data-cmd="terrain" data-id="${ed.terrain}" aria-pressed="true"`);
  });

  it('asks twice before removing an army, then removes it', () => {
    const ed = new Editor(playable());
    ed.edit(addPlayer);
    expect(playersHtml(view(ed), '2').body).toContain('data-cmd="removePlayer" data-id="2"');
    expect(playersHtml(view(ed), '2').body).not.toContain('removePlayerYes');
    const asked = playersHtml(view(ed, 'removePlayer:2'), '2').body;
    expect(asked).toContain('data-cmd="removePlayerYes" data-id="2"');
    expect(asked).toContain('data-cmd="askNo"');
    const ctx = { size: (_: string, n: number) => n, resized: () => {}, open: () => {}, close: () => {}, page: () => {} };
    expect(mapCommand(ed, 'removePlayerYes', '2', ctx)).toBe('touch');
    expect(ed.map.players).toHaveLength(2);
  });

  it('adds a fifth army, Black Hole, on a team of its own, and offers no sixth', () => {
    const ed = new Editor(playable());
    for (let i = 0; i < 3; i++) expect(ed.edit(addPlayer)).toBe(true);
    expect(ed.map.players.map((p) => p.army)).toEqual(['orangeStar', 'blueMoon', 'greenEarth', 'yellowComet', 'blackHole']);
    expect(ed.map.players.map((p) => p.team)).toEqual([0, 1, 2, 3, 4]);
    expect(ed.edit(addPlayer)).toBe(false);
    expect(ed.map.players).toHaveLength(5);
    const page = playersHtml(view(ed), '4').body;
    expect(page).not.toContain('data-cmd="addPlayer"');
    expect(page).toContain('<option value="4" selected>');
    expect(playersHtml(view(ed), '3').body).not.toContain('data-cmd="addPlayer"');
    ed.edit((m) => removePlayer(m, 4));
    expect(playersHtml(view(ed), '3').body).toContain('data-cmd="addPlayer"');
    expect(parseMapFile(mapFileText(newMap(8, 6, 5))).players).toHaveLength(5);
  });

  it('pages the rules: the custom cards only with custom rules, dropping them asked twice', () => {
    const ed = new Editor(playable());
    const rules = (asking: string | null = null) => new RulesPanel(view(ed, asking));
    expect(rules().html().tabs?.map((p) => p.id)).toEqual(['game', 'origin']);
    ed.map.rules.custom = { general: { luck: 0 } };
    expect(rules().html().tabs?.map((p) => p.id)).toEqual(['game', 'general', 'units', 'damage', 'terrains', 'moves', 'cos', 'origin']);
    expect(rules().html('units').body).toContain('data-set="unitCard"');
    expect(rules('custom:off').html('game').body).toContain('data-cmd="customYes"');
    expect(rules().click('customYes', 'off')).toBe('touch');
    expect(ed.map.rules.custom).toBeUndefined();
  });
});

describe('objective removal while picking', () => {
  it('keeps picking the same objective, or stops when it is the one removed', () => {
    const ed = new Editor(playable());
    ed.edit((m) => {
      m.objectives = [
        { type: 'day', player: 1, day: 5 },
        { type: 'reach', player: 0, x: 1, y: 1 },
      ];
    });
    ed.pick = { kind: 'objective', index: 1 };
    expect(ed.removeObjective(0)).toBe(true);
    expect(ed.pick).toEqual({ kind: 'objective', index: 0 });
    expect(ed.pickedTiles()).toEqual([[1, 1]]);
    ed.removeObjective(0);
    expect(ed.pick).toBeNull();
    expect(ed.map.objectives).toBeUndefined();
    expect(ed.removeObjective(0)).toBe(false);
  });
});
