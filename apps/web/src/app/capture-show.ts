import type { GameEvent, TileState } from '@awm/engine';
import { ARMY_ORDER } from '@awm/rom';
import type { GameSession } from '../game/session.js';
import { t } from '../i18n/index.js';
import type { Camera } from '../render/camera.js';
import { CaptureScene } from '../render/capture-scene.js';
import { drawnPictures, romPictures, type CaptureLook } from '../render/capture/pictures.js';
import type { CaptureSound } from '../render/capture/timeline.js';
import { app } from './context.js';
import type { Show } from './show.js';

type CaptureEvent = Extract<GameEvent, { type: 'capturing' | 'captured' }>;

/**
 * The capture of an action, shown at the property like Dual Strike does (with its pictures
 * when its battle kit has them, ours otherwise); none when the viewer cannot see the tile.
 * `before`: the tile as it was before the action. `sound` plays a sound kit effect.
 */
export function captureShow(e: CaptureEvent, session: GameSession, before: TileState, camera: Camera, sound: (use: string) => void): Show | null {
  const s = session.state;
  const { vis } = session.view();
  if (!vis[e.y * s.width + e.x]) return null;
  const unit = s.units.find((u) => u.x === e.x && u.y === e.y);
  const owner = e.type === 'captured' ? e.by : unit?.owner;
  if (owner === undefined) return null;
  const army = (p: number | null) => (p === null ? -1 : ARMY_ORDER.indexOf(s.players[p]?.army ?? ''));
  const look: CaptureLook = { terrain: before.terrain, oldArmy: army(before.owner), army: Math.max(0, army(owner)) };
  const max = session.rules.general.capturePoints;
  const kit = app.battleKit?.capture;
  const pictures = (kit && romPictures(kit, look)) || drawnPictures(look, t('hud.captured'));
  const spec = { from: max - before.capturePoints, to: e.type === 'captured' ? max : max - e.left, max };
  // Capture_PlayCompleteSound: the player's own side hears the ally voice (and the HQ's tune), the others the enemy's.
  const ally = !session.setup.ai?.[owner];
  const onSound = (k: CaptureSound) => {
    if (k === 'jump') sound('capture:jump');
    else if (k === 'count') sound('capture:count');
    else {
      sound(ally && before.terrain === 'hq' ? 'capturedHq' : 'captured');
      sound(ally ? 'capture:ally' : 'capture:enemy');
    }
  };
  const anchor = () => ({ x: camera.x + (e.x + 0.5) * camera.tile, y: camera.y + (e.y + 1) * camera.tile, tileDev: camera.tileDev });
  return new CaptureScene(spec, pictures, anchor, onSound);
}
