/**
 * The graphics mode (Options > Display, or `?dev=hd` for one visit) and the HD look around a
 * board: the pictures' enlargement factor for this screen, and the diorama effects.
 */
import type { Container, Renderer } from 'pixi.js';
import type { Weather } from '@awm/engine';
import type { BoardView } from '../render/board.js';
import { Diorama, dioramaQuality } from '../render/hd/diorama.js';
import { hdFactor, hdFactorFor, setHdFactor } from '../render/hd/textures.js';
import { devHd } from '../ui/boot.js';
import { app } from './context.js';

/** HD asked for: the setting, or the test switch (which never changes the stored settings). */
export const hdWanted = (): boolean => app.settings.graphics === 'hd' || devHd(location.search);

/** Sets the pictures' mode from the settings; true when it changed (the board theme must be made again). */
export function applyGraphicsMode(): boolean {
  const before = hdFactor();
  setHdFactor(hdWanted() ? hdFactorFor(window.devicePixelRatio || 1, window.innerWidth, window.innerHeight) : 0);
  return hdFactor() !== before;
}

/** The diorama around a game's board in HD (nothing in classic), following a change of mode. */
export class BoardDressing {
  private diorama: Diorama | null = null;

  constructor(
    private stage: Container,
    private board: BoardView,
    private renderer: Renderer,
  ) {
    this.restyle();
  }

  /** The mode changed (or the board was just made): the effects are set up again. */
  restyle(): void {
    this.diorama?.destroy();
    this.diorama = null;
    if (!hdFactor()) return;
    const dpr = window.devicePixelRatio || 1;
    this.diorama = new Diorama(this.board.root, this.board.effects.layer, dioramaQuality(window.innerWidth, window.innerHeight), dpr, this.renderer);
    // Over the board, under the interface (the HTML above the canvas).
    this.stage.addChildAt(this.diorama.overlay, this.stage.getChildIndex(this.board.root) + 1);
  }

  /** Each frame, with the board's place on screen (CSS pixels). */
  update(weather: Weather, viewW: number, viewH: number, board: { x: number; y: number; w: number; h: number }): void {
    this.diorama?.update(weather, viewW, viewH, board);
  }

  destroy(): void {
    this.diorama?.destroy();
    this.diorama = null;
  }
}
