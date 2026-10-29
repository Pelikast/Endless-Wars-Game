/** Something shown over the whole board, one at a time: a battle, a power's cut-in, a capture. */
export interface Show {
  readonly el: HTMLElement;
  readonly done: boolean;
  update(dtMs: number): void;
  skip(): void;
  /** Runs once the show is over (a power then plays its effect on the board). */
  ended?(): void;
}
