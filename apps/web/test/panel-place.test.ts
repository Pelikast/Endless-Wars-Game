import { describe, expect, it } from 'vitest';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { Controller } from '../src/game/controller.js';
import { tilesInSight } from '../src/game/sight.js';
import { PANEL_PLACES, pickPanelPlace, type PanelPlace } from '../src/ui/panel-place.js';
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
    ctrl.choose('attack');
    expect(ctrl.mode.kind).toBe('target');
    expect(tilesInSight(ctrl)).toEqual([[6, 4], [7, 4]]);
    // Nothing to keep clear once the order is given.
    ctrl.confirm();
    expect(tilesInSight(ctrl)).toEqual([]);
  });
});
