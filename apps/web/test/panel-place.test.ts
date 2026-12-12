import { describe, expect, it } from 'vitest';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { Controller } from '../src/game/controller.js';
import { tilesInSight, tilesToShow } from '../src/game/sight.js';
import { SheetLift } from '../src/app/sheet-lift.js';
import { PANEL_PLACES, pickPanelPlace, sheetHeight, type PanelPlace } from '../src/ui/panel-place.js';
import type { ScreenRect } from '../src/render/camera.js';

const rect = (left: number, top: number, w: number, h: number): ScreenRect => ({ left, top, right: left + w, bottom: top + h });

// A 1280 x 800 screen with a 220 x 200 menu in each place.
const places: { place: PanelPlace; rect: ScreenRect }[] = [
  { place: 'right', rect: rect(1050, 300, 220, 200) },
  { place: 'left', rect: rect(10, 300, 220, 200) },
  { place: 'topRight', rect: rect(1050, 70, 220, 200) },
  { place: 'topLeft', rect: rect(10, 70, 220, 200) },
  { place: 'bottomRight', rect: rect(1050, 590, 220, 200) },
  { place: 'bottomLeft', rect: rect(10, 590, 220, 200) },
];

describe('the action menu and the forecast never hide what the player picks', () => {
  it('lists every place the stylesheet knows', () => {
    expect(places.map((p) => p.place)).toEqual([...PANEL_PLACES]);
  });

  it('keeps the right side while it hides nothing, else takes the first place that hides nothing', () => {
    expect(pickPanelPlace(places, [rect(600, 400, 48, 48)], null)).toBe('right');
    // A target under the right side's menu: the left side.
    expect(pickPanelPlace(places, [rect(1100, 380, 48, 48)], 'right')).toBe('left');
    // Targets under both sides: a corner.
    expect(pickPanelPlace(places, [rect(1100, 380, 48, 48), rect(100, 380, 48, 48)], 'right')).toBe('topRight');
    // Where it stands it hides nothing: it stays, even if an earlier place is free again.
    expect(pickPanelPlace(places, [rect(600, 400, 48, 48)], 'bottomLeft')).toBe('bottomLeft');
  });

  it('hides the least when every place hides something', () => {
    const everywhere = places.map((p) => rect(p.rect.left + 10, p.rect.top + 10, 20, 20));
    const big = rect(1050, 300, 220, 200);
    expect(pickPanelPlace(places, [...everywhere, big], 'right')).toBe('left');
  });

  it('leaves in sight the unit about to act and the targets of Fire, then the targets being picked', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const ctrl = new Controller(session);
    ctrl.tap(0, 0);
    // The tank (4, 3) moves next to the enemy tank (7, 4).
    ctrl.tap(4, 3);
    ctrl.tap(6, 4);
    expect(ctrl.mode.kind).toBe('menu');
    expect(tilesInSight(ctrl)).toEqual([[6, 4], [7, 4]]);
    // A menu is chosen in, not on the board: the sheet of a narrow screen moves nothing for it.
    expect(tilesToShow(ctrl)).toEqual([]);
    ctrl.choose('attack');
    expect(ctrl.mode.kind).toBe('target');
    expect(tilesInSight(ctrl)).toEqual([[6, 4], [7, 4]]);
    // Brought on screen one after the other: the unit, then the target under the cursor, stay when not all fit.
    expect(tilesToShow(ctrl)).toEqual([[7, 4], [6, 4], [7, 4]]);
    // Nothing to keep clear once the order is given.
    ctrl.confirm();
    expect(tilesInSight(ctrl)).toEqual([]);
  });

  it('keeps a base in sight of its build menu, and leaves the board where it is under the sheet', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'awds', cos: [null, null], seed: 1 });
    const ctrl = new Controller(session);
    ctrl.tap(0, 0);
    ctrl.tap(3, 2);
    expect(ctrl.mode.kind === 'menu' && ctrl.mode.menu.kind).toBe('build');
    expect(tilesInSight(ctrl)).toEqual([[3, 2]]);
    expect(tilesToShow(ctrl)).toEqual([]);
  });
});

describe('a phone held upright: the sheet keeps the bottom and the board moves from under it', () => {
  // A 390 x 800 screen, 32-pixel tiles, the sheet 220 pixels tall in its only place.
  const sheet = PANEL_PLACES.map((place) => ({ place, rect: rect(8, 572, 374, 220) }));

  it('knows a sheet by its single place', () => {
    expect(sheetHeight(sheet, 800)).toBe(228);
    expect(sheetHeight(places, 800)).toBe(0);
    expect(sheetHeight([], 800)).toBe(0);
  });

  /** A flat view scrolled by `y` pixels, with what the lift asked of it. */
  function view() {
    const state = { y: 0, clear: 0, shown: [] as [number, number][] };
    const lift = new SheetLift({
      height: () => 800,
      tileRect: (tx, ty) => rect(tx * 32, ty * 32 + state.y, 32, 32),
      where: () => [0, state.y / 32],
      show: (tx, ty) => {
        state.shown.push([tx, ty]);
        state.y -= Math.max(0, (ty + 1) * 32 + state.y - (800 - state.clear));
      },
      keepClear: (px) => (state.clear = px),
      release: (_dx, dy) => {
        state.clear = 0;
        state.y += dy * 32;
      },
    });
    return { state, lift };
  }

  it('leaves the board alone while the sheet hides nothing', () => {
    const { state, lift } = view();
    lift.step(228, 1, () => [[3, 4], [3, 5]]);
    expect(state).toEqual({ y: 0, clear: 0, shown: [] });
    expect(lift.height).toBe(0);
  });

  it('lifts the board when the unit or its target is under the sheet, and puts it back when the sheet closes', () => {
    const { state, lift } = view();
    // The target on row 20 (640 to 672 pixels) is under the sheet (from 572).
    lift.step(228, 1, () => [[3, 20], [3, 19]]);
    expect(state.clear).toBe(228);
    expect(state.shown).toEqual([[3, 20], [3, 19]]);
    expect(state.y).toBe(-100);
    expect(lift.height).toBe(228);
    // Nothing moves again until the sheet or what it must show changes.
    lift.step(228, 1, () => [[9, 30]]);
    expect(state.shown.length).toBe(2);
    // Another target picked: shown in turn, the board still lifted though it hides nothing now.
    lift.step(228, 2, () => [[3, 19], [3, 18]]);
    expect(state.shown.length).toBe(4);
    lift.step(0, 2, () => []);
    expect(state.clear).toBe(0);
    expect(lift.height).toBe(0);
    // The board is back where it was: its own limits would leave it up there.
    expect(state.y).toBe(0);
  });

  it('gives back only what it took: what the player panned under the open sheet stays', () => {
    const { state, lift } = view();
    lift.step(228, 1, () => [[3, 20]]);
    expect(state.y).toBe(-100);
    state.y -= 64;
    lift.step(0, 1, () => []);
    expect(state.y).toBe(-64);
    // Nothing more to give back the next time.
    lift.step(228, 2, () => [[3, 4]]);
    lift.step(0, 2, () => []);
    expect(state.y).toBe(-64);
  });

  it('gives back what the view moved by itself to follow the cursor under the sheet', () => {
    const { state, lift } = view();
    // Fire: the view goes to the first target, then the lift shows it above the forecast.
    lift.follow(120, () => (state.y -= 20));
    lift.step(228, 1, () => [[3, 20]]);
    expect(state.y).toBe(-100);
    lift.step(0, 1, () => []);
    expect(state.y).toBe(0);
    // Even when the sheet hid nothing and the board was not lifted.
    lift.follow(120, () => (state.y -= 20));
    lift.step(228, 2, () => [[3, 4]]);
    expect(lift.height).toBe(0);
    lift.step(0, 2, () => []);
    expect(state.y).toBe(0);
    // No sheet: the view stays where it followed the cursor.
    lift.follow(0, () => (state.y -= 20));
    lift.step(0, 3, () => []);
    expect(state.y).toBe(-20);
  });

  it('does not move for a menu, whatever it hides, then lifts the board for the targets to pick', () => {
    const { state, lift } = view();
    // The action menu over the unit on row 22: nothing to touch on the board.
    lift.step(120, 1, () => []);
    expect(state).toEqual({ y: 0, clear: 0, shown: [] });
    expect(lift.height).toBe(0);
    // Fire: the taller forecast, and the unit under it.
    lift.step(228, 2, () => [[3, 22]]);
    expect(state.clear).toBe(228);
    expect(state.y).toBe(-164);
    // Back to the menu: the board stays lifted, without a jump, until the sheet closes.
    lift.step(120, 3, () => []);
    expect(state.clear).toBe(120);
    expect(state.y).toBe(-164);
    lift.step(0, 3, () => []);
    expect(state.y).toBe(0);
  });
});

