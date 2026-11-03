import { describe, expect, it } from 'vitest';
import { Container, Text } from 'pixi.js';
import { cornerMark } from '../src/render/theme.js';
import { SpriteMirror } from '../src/render/diorama/sprites.js';

describe("a unit's badges on both boards", () => {
  it('marks a loaded transport with its cargo and a capturing unit with its flag', () => {
    expect(cornerMark({ capturing: false, loaded: true })).toBe('cargo');
    expect(cornerMark({ capturing: true, loaded: false })).toBe('capture');
    expect(cornerMark({ capturing: false, loaded: false })).toBeNull();
  });

  it("leaves a unit's badge texts to the diorama's own marks (they never stand up as popping numbers)", () => {
    const mirror = new SpriteMirror(() => 0);
    const unit = new Container();
    // The classic board's badges: the HP figure and the cargo cross.
    unit.addChild(new Text({ text: '7' }), new Text({ text: '+' }));
    mirror.begin(0, 0);
    mirror.mirror(unit, 16, 'unit');
    mirror.end(0);
    expect(mirror.group.children).toHaveLength(0);
  });
});
