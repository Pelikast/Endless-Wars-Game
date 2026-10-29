/** A show (a battle) between two fades through black, over a black screen instead of the map. */
import { showOnScreen, startFade, stepFade, veilOf } from '../render/fade.js';
import type { Show } from './show.js';

export class FadedShow implements Show {
  readonly el: HTMLElement;
  private readonly veil: HTMLElement;
  private fade = startFade();

  /** `dark` runs once the show has ended and the screen is black: the map can change unseen. */
  constructor(
    private readonly inner: Show,
    private readonly dark: () => void,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'faded-show';
    this.veil = document.createElement('div');
    this.veil.className = 'veil';
    this.el.append(inner.el, this.veil);
    this.draw();
  }

  get done(): boolean {
    return this.fade.stage === 'done';
  }

  update(dtMs: number): void {
    const before = this.fade.stage;
    if (before === 'reveal' || before === 'play') this.inner.update(dtMs);
    this.fade = stepFade(this.fade, dtMs, this.inner.done);
    if (before === 'close' && this.fade.stage === 'back') {
      this.inner.ended?.();
      this.dark();
    }
    this.draw();
  }

  skip(): void {
    this.inner.skip();
  }

  private draw(): void {
    const shown = showOnScreen(this.fade);
    this.el.classList.toggle('dark', shown);
    this.inner.el.hidden = !shown;
    this.veil.style.opacity = String(veilOf(this.fade));
  }
}
