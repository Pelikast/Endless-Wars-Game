/**
 * Frame by frame, what Dual Strike shows while a property is captured (sturmds
 * `src/game/main/units/capture_*.c`; task scripts read in the ROM at 0x021690F8 for the capture,
 * 0x02168DC8 for a landing's shake, 0x02168DA8 and 0x02168D48 for the point counters, 0x02168EA8
 * for the banner). Pure: the scene draws what this says, 60 frames a second.
 */

import { ease } from '../power/timeline.js';

/** Capture points taken before and after the action, out of `max` (the property changes hands at `max`). */
export interface CaptureSpec {
  from: number;
  to: number;
  max: number;
}

export type CaptureSound = 'jump' | 'count' | 'taken';

export interface CaptureFrame {
  /** Points taken as drawn: the property is squashed to (max - points) / max, the soldier sinks with it. */
  points: number;
  /** The soldier's animation (`SpriteAnim_SetAnimation`: 0 standing, 1 a jump, 3 the salute) and its frames so far. */
  animation: number;
  since: number;
  /** The landing's shake: the soldier and the property 1 pixel lower (`CaptureShake_Update`). */
  shake: number;
  /** The property in its new owner's colours (`CaptureTask_ShowCompletion` loads it again). */
  taken: boolean;
  /** The "CAPT!" banner's size, 0 to 1, once it shows (`CaptureDone_Draw`). */
  banner: number | null;
  /** Sounds starting on this frame. */
  sounds: CaptureSound[];
}

const JUMPS = 3;
/** `CapturePicture_InitOffset`'s wait, then the one before `CaptureTask_ShowCompletion`. */
const SETTLE = 8;
/** The shake task: one frame, the jump's 13, then 8 frames of shaking and the one that ends it. */
const LANDING = 13;
const SHAKE = 8;
/** The wait after the last count when the property stays with its owner, and after it is taken. */
const LINGER = 20;
/** `func_020ebf98`: the counter that gives the property back its size starts 2 short of the top. */
const REFILL_SHORT = 2;
/** `CaptureDone`: its own wait, then 10 frames to grow. */
const BANNER_WAIT = 11;
const BANNER_GROW = 10;
/**
 * Read as written, the script ends the capture a frame after the banner starts growing; ours
 * lets it reach its full size and stay a third of a second (a choice: the end looked cut short).
 */
const BANNER_HOLD = 20;

/** Every frame of a capture, the first one included (its length is how long the capture shows). */
export function captureFrames(spec: CaptureSpec): CaptureFrame[] {
  const out: CaptureFrame[] = [];
  let points = Math.max(0, Math.min(spec.max, spec.from));
  const to = Math.max(points, Math.min(spec.max, spec.to));
  let animation = 0;
  let since = 0;
  const frame = (f: Partial<CaptureFrame>, sounds: CaptureSound[] = []) => {
    out.push({ points, animation, since, shake: 0, taken: false, banner: null, sounds, ...f });
    since++;
  };
  // MenuDepth_Push, a frame, then the settling wait.
  for (let i = 0; i < 1 + SETTLE; i++) frame({});
  for (let jump = 0; jump < JUMPS; jump++) {
    animation = 1;
    since = 0;
    const counts = jump === JUMPS - 1;
    // The parent waits for its children: the shake task and, on the last jump, the counter.
    const length = Math.max(2 + LANDING + SHAKE, counts ? 3 + to - points : 0);
    for (let i = 0; i < length; i++) {
      const shaking = i - 1 - LANDING;
      if (counts && i >= 2) points = Math.min(to, points + 1);
      const sounds: CaptureSound[] = i === 0 ? ['jump'] : counts && i === 1 ? ['count'] : [];
      frame({ shake: shaking >= 1 && shaking <= SHAKE ? shaking & 1 : 0 }, sounds);
    }
  }
  for (let i = 0; i < SETTLE; i++) frame({});
  if (to < spec.max) {
    for (let i = 0; i < LINGER; i++) frame({});
    return out;
  }
  // Taken: the property springs back in its new colours, the soldier salutes, the banner grows.
  let refill = spec.max - REFILL_SHORT;
  for (let i = 0; i < Math.max(LINGER + 1, BANNER_WAIT + BANNER_GROW + BANNER_HOLD); i++) {
    if (refill > 0) points = --refill;
    else if (animation !== 3) {
      animation = 3;
      since = 0;
    }
    const grown = i - BANNER_WAIT;
    frame({ taken: true, banner: grown < 0 ? null : ease(1, 0, 256, Math.min(grown, BANNER_GROW), BANNER_GROW) / 256 }, i === 0 ? ['taken'] : []);
  }
  return out;
}

/** The step of a looping-free animation (`[frames, cell]` steps, the last one held) `since` frames in. */
export function animationCell(steps: readonly (readonly [number, number])[], since: number): number {
  let left = since;
  for (const [frames, cell] of steps) {
    if (left < frames) return cell;
    left -= frames;
  }
  return steps.at(-1)?.[1] ?? 0;
}
