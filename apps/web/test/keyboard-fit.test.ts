import { describe, expect, it } from 'vitest';
import { keyboardInset } from '../src/app/keyboard-fit.js';

describe('the room the keyboard takes', () => {
  it('is the part of the window the visual viewport no longer covers', () => {
    // A phone held sideways (844 x 390), the keyboard leaving 200 pixels.
    expect(keyboardInset(390, 200, 0)).toBe(190);
  });
  it('is nothing without a keyboard, or when the window itself shrank', () => {
    expect(keyboardInset(390, 390, 0)).toBe(0);
    expect(keyboardInset(200, 200, 0)).toBe(0);
  });
  it('counts the page being scrolled under the keyboard', () => {
    expect(keyboardInset(390, 200, 60)).toBe(130);
    expect(keyboardInset(390, 400, 0)).toBe(0);
  });
});
