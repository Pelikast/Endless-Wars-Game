/**
 * How a game's board is drawn: flat (the classic board, Pixi), or the HD-2D prototype (a lit 3D
 * diorama, `render/diorama/`, three.js loaded only then). Follows Options > Display > Board, or
 * `?dev=hd2d` for one visit; the board's inputs go to whichever is shown. The HD-2D board also
 * has a tactical view (the camera straight down), toggled from the game's top bar or with T.
 */
import type { Application } from 'pixi.js';
import type { Controller } from '../game/controller.js';
import { attachPointer } from '../input/pointer.js';
import type { BoardView } from '../render/board.js';
import type { Camera } from '../render/camera.js';
import type { Diorama } from '../render/diorama/index.js';
import { devHd2d } from '../ui/boot.js';
import { app } from './context.js';

/** The HD-2D board, asked for and possible: it stands up the pictures of a ROM's graphics (not the built-in drawings). */
const hd2dWanted = () => (app.settings.board === 'hd2d' || devHd2d(location.search)) && app.theme.pixelSize !== undefined;

export class BoardDisplay {
  /** The diorama on screen (HD-2D), or null (classic). */
  diorama: Diorama | null = null;
  private detach: () => void;
  private loading = false;
  private closed = false;

  constructor(
    private readonly pixi: Application,
    private readonly host: HTMLElement,
    private readonly board: BoardView,
    private readonly ctrl: Controller,
    private readonly camera: Camera,
    /** The HD-2D board came or went: the top bar shows its tactical view's button or not. */
    private readonly onChange: () => void,
  ) {
    this.detach = attachPointer(pixi.canvas, camera, ctrl);
    this.follow();
  }

  /** Shows the board the settings ask for (after a change in Options too). */
  follow(): void {
    const want = hd2dWanted();
    if (!want) return this.flat();
    if (this.diorama || this.loading) return;
    this.loading = true;
    import('../render/diorama/index.js')
      .then(({ Diorama }) => {
        this.loading = false;
        if (this.closed || !hd2dWanted() || this.diorama) return;
        const d = new Diorama(this.host, this.board, this.ctrl, this.camera, {
          ...(app.theme.drawnShadow ? { drawnShadow: app.theme.drawnShadow } : {}),
          angle: () => app.settings.boardAngle,
        });
        this.diorama = d;
        this.detach();
        this.detach = attachPointer(d.canvas, d.pointerCamera(), this.ctrl);
        this.pixi.canvas.style.display = 'none';
        this.onChange();
      })
      .catch((e: unknown) => {
        // The flat board stays: the game goes on without the prototype.
        this.loading = false;
        console.error('the HD-2D board did not load', e);
      });
  }

  private flat(): void {
    if (!this.diorama) return;
    this.diorama.destroy();
    this.diorama = null;
    this.detach();
    this.detach = attachPointer(this.pixi.canvas, this.camera, this.ctrl);
    this.pixi.canvas.style.display = '';
    if (!this.closed) this.onChange();
  }

  /** Whether the tactical view is on; null without the HD-2D board. */
  get tactical(): boolean | null {
    return this.diorama ? this.diorama.tactical : null;
  }

  /** Straightens the HD-2D board's camera to look straight down, or back to its angle. */
  toggleTactical(): void {
    if (!this.diorama) return;
    this.diorama.tactical = !this.diorama.tactical;
    this.onChange();
  }

  frame(dt: number): void {
    this.diorama?.frame(dt);
  }

  resize(): void {
    this.diorama?.resize();
  }

  destroy(): void {
    this.closed = true;
    this.flat();
    this.detach();
  }
}
