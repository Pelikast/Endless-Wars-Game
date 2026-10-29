/**
 * The fade through black between the map and a show covering the whole
 * screen (a battle), as the games go from the map to their battle screen and
 * back: the map darkens, the show comes out of the black, plays, darkens, and
 * the map comes back.
 */
export type FadeStage = 'darken' | 'reveal' | 'play' | 'close' | 'back' | 'done';

export interface Fade {
  stage: FadeStage;
  /** Milliseconds into the stage. */
  t: number;
}

/** Each half of a fade: 16 frames, the length of the consoles' hardware fades (one step of 1/16 a frame). */
export const FADE_MS = (16 * 1000) / 60;

const NEXT: Partial<Record<FadeStage, FadeStage>> = { darken: 'reveal', reveal: 'play', close: 'back', back: 'done' };

export const startFade = (): Fade => ({ stage: 'darken', t: 0 });

/** The fade `dt` ms later; `showDone`: the show has ended, so it may darken. */
export function stepFade(f: Fade, dt: number, showDone: boolean): Fade {
  if (f.stage === 'play') return showDone ? { stage: 'close', t: 0 } : f;
  const next = NEXT[f.stage];
  if (!next) return f;
  const t = f.t + dt;
  return t < FADE_MS ? { stage: f.stage, t } : { stage: next, t: 0 };
}

/** How black the screen is, in steps of 1/16 as the hardware fades go. */
export function veilOf(f: Fade): number {
  const p = Math.min(1, f.t / FADE_MS);
  const v = f.stage === 'darken' || f.stage === 'close' ? p : f.stage === 'reveal' || f.stage === 'back' ? 1 - p : 0;
  return Math.round(v * 16) / 16;
}

/** Whether the show is on screen (over black) rather than the map. */
export const showOnScreen = (f: Fade): boolean => f.stage === 'reveal' || f.stage === 'play' || f.stage === 'close';
