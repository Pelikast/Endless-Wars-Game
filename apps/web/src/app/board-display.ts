/**
 * How a game's board is drawn: HD-2D (a lit 3D diorama, `render/diorama/`, three.js loaded only
 * then) or flat (the classic board, Pixi). Follows Options > Display > Board, or `?dev=hd2d` /
 * `?dev=classic` for one visit; the board's inputs go to whichever is shown. The HD-2D board needs
 * a ROM's graphics (it stands up their pixels) and WebGL: without either, the classic board shows.
 * Its camera is the player's to turn (its orb, the mouse, the gamepad's right stick); the game's
 * top bar and T go to the top view and back. It shows its battles as a diorama too
 * (`render/diorama/battle/`).
 */
import type { Application } from 'pixi.js';
import type { BattleKit } from '@awm/rom';
import type { Controller } from '../game/controller.js';
import { attachPointer } from '../input/pointer.js';
import type { BattleSpec } from '../render/battle/spec.js';
import type { BoardView } from '../render/board.js';
import type { Camera, ScreenRect } from '../render/camera.js';
import { battleStage } from '../render/diorama/battle/choice.js';
import type { BattleTheatre, Diorama } from '../render/diorama/index.js';
import { t } from '../i18n/index.js';
import { devBoard } from '../ui/boot.js';
import { app } from './context.js';
import type { Show } from './show.js';
import { cornerReach, ZoomButton } from './zoom-button.js';

/** The HD-2D board, asked for and possible: it stands up the pictures of a ROM's graphics (not the built-in drawings). */
const hd2dWanted = () => (devBoard(location.search) ?? app.settings.board) === 'hd2d' && app.theme.pixelSize !== undefined;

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
  /** The diorama could not be made (no WebGL): the classic board stays for this game. */
  private failed = false;
  /** The whole-map control, with the HD-2D camera's orb. */
  private readonly zoom: ZoomButton;

  constructor(
    private readonly pixi: Application,
    private readonly host: HTMLElement,
    private readonly board: BoardView,
    private readonly ctrl: Controller,
    private readonly camera: Camera,
    /** The HD-2D board came or went: the top bar shows its top view's button or not. */
    private readonly onChange: () => void,
  ) {
    this.detach = attachPointer(pixi.canvas, camera, ctrl);
    this.zoom = new ZoomButton(host, () => this.toggleWhole());
    this.follow();
  }

  /** Shows the board the settings ask for (after a change in Options too). */
  follow(): void {
    if (!hd2dWanted()) return this.flat();
    if (this.diorama || this.loading || this.failed) return;
    this.loading = true;
    import('../render/diorama/index.js')
      .then(({ Diorama, BattleTheatre }) => {
        this.loading = false;
        this.theatreType = BattleTheatre;
        if (this.closed || !hd2dWanted() || this.diorama) return;
        const d = new Diorama(this.host, this.board, this.ctrl, this.camera, {
          ...(app.theme.drawnShadows ? { drawnShadows: app.theme.drawnShadows } : {}),
          ...(app.theme.standingShadows ? { standingShadows: app.theme.standingShadows } : {}),
          orbLabel: () => t('hud.cameraOrb'),
        });
        this.diorama = d;
        this.detach();
        this.detach = attachPointer(d.canvas, d.pointerCamera(), this.ctrl);
        this.pixi.canvas.style.display = 'none';
        this.onChange();
      })
      .catch((e: unknown) => {
        // The flat board stays: the game goes on without the diorama (no WebGL, or its code did not load).
        this.loading = false;
        this.failed = true;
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

  /** The HD-2D board is on screen (the top bar shows its top view's button). */
  get hd2d(): boolean {
    return !!this.diorama;
  }

  /** Turns the HD-2D board's camera to the top view, or back to the view it was asked from. */
  toggleTop(): void {
    this.diorama?.toggleTop();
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
      return this.theatre.show(kit, spec, sound, app.theme, this.ctrl.session.state);
    } catch (e) {
      // The battle screen of Dual Strike shows this fight and the next ones.
      this.theatreFailed = true;
      console.error('the HD-2D battle could not be shown', e);
      return null;
    }
  }

  /** The whole map, or back to the close view around the cursor (the control, M, the gamepad's Back). */
  toggleWhole(): void {
    this.camera.toggle(this.ctrl.cursor);
  }

  /** Keeps tile (x, y) and `margin` tiles around it on the screen (the HD-2D board knows its own turned view). */
  ensureVisible(x: number, y: number, margin = 1): void {
    if (this.diorama) this.diorama.follow(x, y, margin);
    else this.camera.ensureVisible(x, y, margin);
  }

  /** Where tile (x, y) and what stands on it are on the screen (the HD-2D board turned any way). */
  tileRect(x: number, y: number): ScreenRect {
    return this.diorama ? this.diorama.tileRect(x, y) : this.camera.tileRect(x, y);
  }

  /** The gamepad's right stick held at (x, y) for `dt` ms: true when it turned the HD-2D camera (the classic board pans). */
  orbitStick(x: number, y: number, dt: number): boolean {
    this.diorama?.stick(x, y, dt, app.settings.camInvertX, app.settings.camInvertY);
    return !!this.diorama;
  }

  /** Draws the board; `clear`: nothing of the interface covers it (the HD-2D camera's orb may show). */
  frame(dt: number, clear: boolean): void {
    this.zoom.update(clear && this.camera.canToggle, this.camera.whole, !!this.diorama);
    this.camera.cornerReach = cornerReach(!!this.diorama);
    if (this.diorama) this.diorama.boardClear = clear;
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
    this.zoom.destroy();
  }
}
