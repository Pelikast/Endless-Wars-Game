import { describe, expect, it } from 'vitest';
import { fitScreen, isTall, SHORT_SIDE } from '../src/ui/viewport.js';
import { menuLayout } from '../src/ui/main-menu.js';

const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe('console screen covering the window', () => {
  it('keeps whole device pixels per pixel and fills a phone held upright', () => {
    // iPhone 15: 393 x 852 CSS pixels, 3 device pixels each.
    const f = fitScreen(393, 852, 3, SHORT_SIDE.gba);
    expect(f.scale).toBe(7);
    expect(Number.isInteger(f.scale)).toBe(true);
    expect([f.w, f.h]).toEqual([168, 365]);
    expect(isTall(f)).toBe(true);
    // Less than one logical pixel left over on each axis, split around the screen on whole device pixels.
    expect(1179 - f.w * f.scale).toBeLessThan(f.scale);
    expect(f.left * 3).toBe(Math.floor((1179 - f.w * f.scale) / 2));
  });

  it('turns with the phone and keeps the shorter side of a console screen', () => {
    const f = fitScreen(852, 393, 3, SHORT_SIDE.gba);
    expect([f.w, f.h]).toEqual([365, 168]);
    expect(isTall(f)).toBe(false);
    const ds = fitScreen(1280, 800, 1, SHORT_SIDE.nds);
    expect(ds.scale).toBe(4);
    expect(ds.h).toBeGreaterThanOrEqual(192);
  });

  it('never goes below one device pixel per pixel', () => {
    expect(fitScreen(100, 80, 1, SHORT_SIDE.gba)).toMatchObject({ scale: 1, w: 100, h: 80 });
  });
});

describe('main menu layout', () => {
  const logo = { w: 116, h: 11 };

  it('upright: logo on top, window centred under it, all clear of the notch and the home bar', () => {
    const insets = { top: 9, right: 0, bottom: 5, left: 0 };
    const l = menuLayout({ w: 168, h: 365 }, insets, 6, logo);
    expect(l.tall).toBe(true);
    expect(l.logo.y).toBeGreaterThanOrEqual(insets.top);
    expect(l.win.y).toBeGreaterThan(l.logo.y + logo.h);
    expect(l.win.x * 2 + l.win.w).toBe(168);
    expect(l.win.y + l.win.h).toBeLessThanOrEqual(365 - l.plate);
    expect(l.plate).toBeGreaterThan(insets.bottom);
  });

  it('wide: window on the left, below the logo when they would meet, phrase only with room', () => {
    const l = menuLayout({ w: 240, h: 160 }, none, 7, logo);
    expect(l.tall).toBe(false);
    expect(l.win.x).toBe(8);
    expect(l.win.y + l.win.h).toBeLessThanOrEqual(160 - l.plate);
    // Seven entries leave no room under the logo: the window stays beside it.
    expect(l.win.x + l.win.w).toBeLessThan(l.logo.x);
    const six = menuLayout({ w: 240, h: 160 }, none, 6, logo);
    expect(six.win.y).toBeGreaterThanOrEqual(six.logo.y + logo.h);
    expect(l.about).toBeNull();
    expect(menuLayout({ w: 365, h: 168 }, none, 6, logo).about).toBeNull();
    expect(menuLayout({ w: 320, h: 200 }, none, 6, logo).about).not.toBeNull();
  });
});
