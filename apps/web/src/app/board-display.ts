/**
 * How a game's board is drawn: flat (the classic board, Pixi), or the HD-2D prototype (a lit 3D
 * diorama, `render/diorama/`, three.js loaded only then). Follows Options > Display > Board, or
 * `?dev=hd2d` for one visit; the board's inputs go to whichever is shown. The HD-2D board also
 * has a tactical view (the camera straight down), toggled from the game's top bar or with T,
 * and shows its battles as a diorama too (`render/diorama/battle/`).
 */
import type { Application } from 'pixi.js';
import type { BattleKit } from '@awm/rom';
import type { Controller } from '../game/controller.js';
import { attachPointer } from '../input/pointer.js';
import type { BattleSpec } from '../render/battle/spec.js';
import type { BoardView } from '../render/board.js';
import type { Camera } from '../render/camera.js';
import { battleStage } from '../render/diorama/battle/choice.js';
import type { BattleTheatre, Diorama } from '../render/diorama/index.js';
import { devHd2d } from '../ui/boot.js';
import { app } from './context.js';
import type { Show } from './show.js';

/** The HD-2D board, asked for and possible: it stands up the pictures of a ROM's graphics (not the built-in drawings). */
const hd2dWanted = () => (app.settings.board === 'hd2d' || devHd2d(location.search)) && app.theme.pixelSize !== undefined;

export class BoardDisplay {
  /** The diorama on screen (HD-2D), or null (classic). */
  diorama: Diorama | null = null;
  /** The HD-2D battles' theatre, made at the first battle; the class it is made from once three.js is loaded. */
  private theatre: BattleTheatre | null = null;
  private theatreType: typeof BattleTheatre | null = null;
  private theatreFailed = false;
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
      .then(({ Diorama, BattleTheatre }) => {
        this.loading = false;
        this.theatreType = BattleTheatre;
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
    this.theatre?.dispose();
    this.theatre = null;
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

  /**
   * The fight on the HD-2D battle screen, or null for the battle screen of Dual Strike (the
   * classic board, a fight it does not build, or no theatre: the WebGL context refused).
   */
  battle(kit: BattleKit, spec: BattleSpec, sound: (seq: number) => void): Show | null {
    const type = this.theatreType;
    if (!type || battleStage(!!this.diorama, this.theatreFailed, spec) === 'classic') return null;
    try {
      this.theatre ??= new type(this.host);
      return this.theatre.show(kit, spec, sound, app.theme, this.ctrl.session.state, app.theme.drawnShadow);
    } catch (e) {
      // The battle screen of Dual Strike shows this fight and the next ones.
      this.theatreFailed = true;
      console.error('the HD-2D battle could not be shown', e);
      return null;
    }
  }

  frame(dt: number): void {
    // Under a battle the board is not seen.
    if (!this.theatre?.covering) this.diorama?.frame(dt);
  }

  resize(): void {
    this.diorama?.resize();
    this.theatre?.resize();
  }

  destroy(): void {
    this.closed = true;
    this.flat();
    this.detach();
  }
}
