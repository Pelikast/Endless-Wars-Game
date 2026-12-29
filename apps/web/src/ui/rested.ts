/**
 * What a screen's preview reads once its cursor has rested on a row (a leaderboard, a map), each answer
 * kept as long as the screen.
 */
import { onlineErrorText } from './online/text.js';

/** How long the cursor stays on a row before it is asked for: walking down the list asks nothing. */
const REST_MS = 250;

export class RestedAnswers<T> {
  private readonly answers = new Map<string, T>();
  private readonly pending = new Set<string>();
  /** What is under the cursor. */
  private wanted = '';
  /** Its failure, kept only while the cursor stays: coming back asks again. */
  private failure: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private gone = false;

  /** `arrived`: what is under the cursor has its answer, to be drawn. */
  constructor(private readonly arrived: () => void) {}

  /** The answer for the row under the cursor, `ask`ed if need be: null while it is awaited, a text when it failed. */
  show(key: string, ask: () => Promise<T>): T | string | null {
    if (key !== this.wanted) {
      this.leave();
      this.wanted = key;
      if (!this.answers.has(key) && !this.pending.has(key)) this.timer = setTimeout(() => void this.ask(key, ask), REST_MS);
    }
    return this.answers.get(key) ?? this.failure;
  }

  /** A newer answer read elsewhere; null: the one held is out of date. */
  keep(key: string, answer: T | null): void {
    if (answer === null) this.answers.delete(key);
    else this.answers.set(key, answer);
  }

  /** The cursor is on no such row any more. */
  leave(): void {
    clearTimeout(this.timer);
    this.wanted = '';
    this.failure = null;
  }

  destroy(): void {
    this.gone = true;
    this.leave();
  }

  private async ask(key: string, ask: () => Promise<T>): Promise<void> {
    this.pending.add(key);
    try {
      this.answers.set(key, await ask());
    } catch (e) {
      if (key === this.wanted) this.failure = onlineErrorText(e);
    }
    this.pending.delete(key);
    if (!this.gone && key === this.wanted) this.arrived();
  }
}
