const FRAME_MS = 1000 / 60;

/**
 * Things to do at given frames of a sequence on the board (a camera move, a sound, a screen
 * shake), on the board's clock like `TileEffects`; busy until the last one has run.
 */
export class Cues {
  private pending: { at: number; run: () => void }[] = [];
  private clock = 0;

  /** Runs `run` in `delay` frames. */
  at(delay: number, run: () => void): void {
    this.pending.push({ at: this.clock + delay, run });
  }

  step(dtMs: number): void {
    if (!this.pending.length) return;
    this.clock += dtMs / FRAME_MS;
    // In the order they were due: a cue may add later ones.
    const due = this.pending.filter((c) => c.at <= this.clock).sort((a, b) => a.at - b.at);
    this.pending = this.pending.filter((c) => c.at > this.clock);
    for (const c of due) c.run();
  }

  get busy(): boolean {
    return this.pending.length > 0;
  }

  /** Drops the cues still due (the action they belong to was taken back). */
  clear(): void {
    this.pending = [];
  }
}
