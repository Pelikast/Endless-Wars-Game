/**
 * What the two music synthesizers share (`m4arender.ts` for AW1 and AW2, `sseq.ts` for Dual
 * Strike): the rendered song, the loop found from the tracks' jumps back, and the final scaling.
 */
export interface RenderedSong {
  sampleRate: number;
  left: Float32Array;
  right: Float32Array;
  /** Loop in seconds (the song jumps back there), or null when it ends. */
  loop: { start: number; end: number } | null;
}

/** Loop bounds in sequencer frames. */
export interface LoopFrames {
  start: number;
  end: number;
}

/** What the loop search needs of a track: the command addresses it passed and its first jump back. */
export interface LoopingTrack {
  ended: boolean;
  /** Command address → frame it was first run in. */
  seen: Map<number, number>;
  jumpedBack: { frame: number; to: number } | null;
}

/**
 * The song's loop once every track has either ended or jumped back once (null before): it runs from
 * the frame the latest jump's target was first played to the frame of that jump. Neither driver
 * marks a loop, so this is how a song that repeats forever is told from one that ends.
 */
export function songLoop(tracks: readonly LoopingTrack[]): LoopFrames | null {
  let last: LoopingTrack | null = null;
  let lastJump: { frame: number; to: number } | null = null;
  for (const t of tracks) {
    const jump = t.jumpedBack;
    if (!jump) {
      if (!t.ended) return null;
      continue;
    }
    if (!lastJump || jump.frame > lastJump.frame) {
      last = t;
      lastJump = jump;
    }
  }
  if (!last || !lastJump) return null;
  return { start: last.seen.get(lastJump.to) ?? 0, end: lastJump.frame };
}

/**
 * The end of a render: scales the first `written` samples down when their peak passes 0.95 (both
 * consoles mix many channels at full scale), and gives the loop, counted in sequencer frames, in seconds.
 */
export function finishRender(
  left: Float32Array,
  right: Float32Array,
  written: number,
  sampleRate: number,
  loopFrames: LoopFrames | null,
  framesPerSecond: number,
): RenderedSong {
  let peak = 0;
  for (let k = 0; k < written; k++) peak = Math.max(peak, Math.abs(left[k]!), Math.abs(right[k]!));
  const norm = peak > 0.95 ? 0.95 / peak : 1;
  if (norm !== 1) {
    for (let k = 0; k < written; k++) {
      left[k] = left[k]! * norm;
      right[k] = right[k]! * norm;
    }
  }
  return {
    sampleRate,
    left: left.slice(0, written),
    right: right.slice(0, written),
    loop: loopFrames ? { start: loopFrames.start / framesPerSecond, end: loopFrames.end / framesPerSecond } : null,
  };
}
