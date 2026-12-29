/** What the challenge of the day's screen asks of the app: the game in progress, the ROMs' faces and the armies' colours. */
import type { DailyHooks } from '../ui/daily/screen.js';
import { app, music } from './context.js';
import { gameInProgress } from './in-progress.js';
import { portrait } from './portraits.js';

export function dailyHooks(moves: Pick<DailyHooks, 'back' | 'play' | 'signIn'>): DailyHooks {
  return { ...moves, sound: (use) => music.effect(use), inProgress: gameInProgress, portrait, armyColor: (army) => app.theme.armyColor(army), now: () => new Date() };
}
