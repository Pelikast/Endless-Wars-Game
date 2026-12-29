import { describe, expect, it } from 'vitest';
import type { TileState } from '@awm/engine';
import { unshownCaptureSound, type CaptureEvent } from '../src/app/capture-sound.js';
import { Session } from '../src/game/session.js';
import { DEMO_MAPS } from '../src/maps/index.js';

/** A fogged game against the computer (army 1). */
const session = new Session({ mapId: 'island', map: { ...DEMO_MAPS.island, fog: true }, base: 'awds', cos: [null, null], ai: [false, true], seed: 7 });
const { vis } = session.view();
const { width } = session.state;
const at = (i: number) => ({ x: i % width, y: Math.floor(i / width) });
const seen = at(vis.findIndex((v) => !!v));
const hidden = at(vis.findIndex((v) => !v));
const tile = (terrain: TileState['terrain']): TileState => ({ ...session.state.tiles[0]!, terrain });
const taken = (p: { x: number; y: number }, by: number): CaptureEvent => ({ type: 'captured', unit: 1, by, ...p }) as CaptureEvent;

describe('a capture without its animation', () => {
  it('is heard once finished, with the HQ tune for a player only', () => {
    expect(unshownCaptureSound(taken(seen, 0), session, tile('city'))).toBe('captured');
    expect(unshownCaptureSound(taken(seen, 0), session, tile('hq'))).toBe('capturedHq');
    expect(unshownCaptureSound(taken(seen, 1), session, tile('hq'))).toBe('captured');
  });

  it('is silent while unfinished or out of sight', () => {
    expect(unshownCaptureSound({ type: 'capturing', unit: 1, ...seen, left: 10 } as CaptureEvent, session, tile('city'))).toBeNull();
    expect(unshownCaptureSound(taken(hidden, 0), session, tile('city'))).toBeNull();
  });
});
