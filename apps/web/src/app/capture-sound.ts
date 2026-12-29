/** Who hears what of a capture, whether it is shown at the property or only heard. */
import type { GameEvent, TileState } from '@awm/engine';
import type { GameSession } from '../game/session.js';

export type CaptureEvent = Extract<GameEvent, { type: 'capturing' | 'captured' }>;

/** Whether the viewer sees the tile being captured. */
export const captureSeen = (e: CaptureEvent, session: GameSession): boolean => !!session.view().vis[e.y * session.state.width + e.x];

/** Capture_PlayCompleteSound: the player's own side hears the ally voice (and the HQ's tune), the others the enemy's. */
export const capturingAlly = (session: GameSession, owner: number): boolean => !session.setup.ai?.[owner];

/** The sound of a finished capture; `before`: the tile as it was before the action. */
export const capturedSound = (ally: boolean, before: TileState): 'captured' | 'capturedHq' => (ally && before.terrain === 'hq' ? 'capturedHq' : 'captured');

/** What is heard of a capture that is not shown: its result once finished and in sight, else nothing. */
export function unshownCaptureSound(e: CaptureEvent, session: GameSession, before: TileState): 'captured' | 'capturedHq' | null {
  if (e.type !== 'captured' || !captureSeen(e, session)) return null;
  return capturedSound(capturingAlly(session, e.by), before);
}
