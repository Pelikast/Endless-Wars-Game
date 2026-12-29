/** A CO's dialogue portrait from the kits read on this device, as an image address: the screens' faces. */
import { tilePicture } from '../render/battle-scene.js';
import { portraitSource } from '../ui/dialogue-box.js';
import { app } from './context.js';

export function portrait(co: string, right: boolean): string | null {
  const face = portraitSource(app.artKits, app.battleKit?.portraits ?? null)(co);
  const picture = face?.moods[0];
  return face && picture ? tilePicture(picture, 6, 6, face.palette, right).toDataURL() : null;
}
