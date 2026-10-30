/**
 * One running animation script of Dual Strike's battle sprites (`BattleSpriteTask_Update`).
 * Entries are 16-bit: `frame << 8 | duration` shows a frame, `0xFCxx` is cue `xx`,
 * `0xFD00` loops, `0xFE00` holds the last frame and `0xFF00` ends.
 */
export class Script {
  pos = 0;
  count = 0;
  frame = 0;
  /** 'ff' ended, 'fe' holds its last frame. */
  end: 'ff' | 'fe' | null = null;

  constructor(readonly entries: number[]) {}

  /** Advances one frame; returns the cues met. */
  step(): number[] {
    const cues: number[] = [];
    if (this.end) return cues;
    // Bounded: a script of cues and loops alone never shows a frame.
    for (let guard = 0; guard < 300; guard++) {
      const e = this.entries[this.pos];
      if (e === undefined) {
        this.end = 'ff';
        return cues;
      }
      const op = e & 0xff00;
      if (op === 0xff00) this.end = 'ff';
      else if (op === 0xfe00) this.end = 'fe';
      else if (op === 0xfd00) {
        this.pos = 0;
        this.count = 0;
        continue;
      } else if (op === 0xfc00) {
        cues.push(e & 0xff);
        this.pos++;
        continue;
      } else {
        this.frame = e >> 8;
        if (this.count === (e & 0xff)) {
          this.pos++;
          this.count = 0;
        }
        this.count++;
      }
      return cues;
    }
    return cues;
  }

  /** True when the script loops forever (its last entry jumps back to the start). */
  get loops(): boolean {
    return this.entries.at(-1) === 0xfd00;
  }
}

/** The frames a script shows (entries below the 0xFC00 commands), in order, each once. */
export function scriptFrames(entries: readonly number[]): number[] {
  return [...new Set(entries.filter((e) => (e & 0xff00) < 0xfc00).map((e) => e >> 8))];
}
