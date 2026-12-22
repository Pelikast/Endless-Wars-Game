import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container, Sprite, Text, Texture as PixiTexture } from 'pixi.js';
import { Mesh, MeshBasicMaterial, Texture } from 'three';
import { SpriteMirror } from '../src/render/diorama/sprites.js';

// No canvas under Node: every picture of the board gets a blank texture.
vi.mock('../src/render/diorama/pictures.js', async () => {
  const { Texture } = await import('three');
  return { textureOf: () => new Texture(), sharpTexture: () => new Texture() };
});

describe("the diorama's recycled panels", () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives a badge full opacity on the panel a faded number has left', () => {
    // The popping number paints its figures on a canvas.
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ fillRect: () => {} }) }) });
    const mirror = new SpriteMirror(() => 0);
    const effects = new Container();
    const pop = new Text({ text: '3' });
    pop.alpha = 0.02;
    effects.addChild(pop);
    mirror.begin(0, 0);
    mirror.mirror(effects, 16, 'effect');
    mirror.end(0);
    const [number] = mirror.group.children;

    mirror.begin(0, 16);
    mirror.end(0);

    const unit = new Container();
    unit.addChild(new Sprite(PixiTexture.WHITE));
    const badge = new Texture();
    mirror.begin(0, 32);
    mirror.mirror(unit, 16, 'unit');
    mirror.beside({}, badge, 0.3, 0.4, 0.4);
    mirror.end(0);

    const shown = mirror.group.children.find((m) => m instanceof Mesh && m.material instanceof MeshBasicMaterial && m.material.map === badge);
    expect(shown).toBe(number);
    expect((shown as Mesh<never, MeshBasicMaterial>).material).toMatchObject({ opacity: 1, transparent: false });
  });
});
