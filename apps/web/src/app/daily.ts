/** What the challenge of the day's screen asks of the app: the game in progress and the ROMs' faces. */
import { inProgressOf } from '../game/in-progress.js';
import { isMissionRun } from '../online/mission-runs.js';
import { tilePicture } from '../render/battle-scene.js';
import { loadGame } from '../settings.js';
import type { DailyHooks } from '../ui/daily/screen.js';
import { portraitSource } from '../ui/dialogue-box.js';
import { app, music } from './context.js';

/** A CO's dialogue portrait from the kits read on this device, as an image address. */
function portrait(co: string, right: boolean): string | null {
  const face = portraitSource(app.artKits, app.battleKit?.portraits ?? null)(co);
  const picture = face?.moods[0];
  return face && picture ? tilePicture(picture, 6, 6, face.palette, right).toDataURL() : null;
}

export function dailyHooks(moves: Pick<DailyHooks, 'back' | 'play' | 'signIn'>): DailyHooks {
  return { ...moves, sound: (use) => music.effect(use), inProgress: () => inProgressOf(loadGame(), isMissionRun), portrait, now: () => new Date() };
}
