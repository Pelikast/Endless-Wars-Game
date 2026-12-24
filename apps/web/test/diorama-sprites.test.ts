import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container, Sprite, Text, Texture as PixiTexture } from 'pixi.js';
import { Mesh, MeshBasicMaterial, Texture } from 'three';
import { reachBelow, SpriteMirror } from '../src/render/diorama/sprites.js';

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

describe('a walking drawing that reaches below its tile', () => {
  it('stands on its tile and hangs below its foot (its shadow fell a quarter of a tile away)', () => {
    // On tile (2, 3) of 16 pixels: a picture of 32 x 32 whose last 4 lines pass the tile's bottom.
    const walker = new Container();
    walker.position.set(32, 48);
    const picture = new Sprite(PixiTexture.WHITE);
    picture.scale.set(32 / picture.texture.frame.width, 32 / picture.texture.frame.height);
    picture.position.set(-8, -12);
    walker.addChild(picture);
    expect(reachBelow(walker, 16)).toBeCloseTo(0.25);

    const mirror = new SpriteMirror(() => 0);
    mirror.begin(0, 0);
    mirror.mirror(walker, 16, 'unit', 0, reachBelow(walker, 16));
    mirror.end(0);
    // The south edge of its tile, a quarter of a tile down.
    expect(mirror.units[0]).toMatchObject({ x: 2.5, y: -0.25, z: 4, tx: 2, ty: 3 });
  });
});
