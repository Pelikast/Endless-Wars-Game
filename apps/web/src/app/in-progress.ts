/** The game in progress on this device, as the screens that start another one ask about it. */
import { inProgressOf, type InProgressGame } from '../game/in-progress.js';
import { isMissionRun } from '../online/mission-runs.js';
import { loadGame } from '../settings.js';

export const gameInProgress = (): InProgressGame | null => inProgressOf(loadGame(), isMissionRun);
