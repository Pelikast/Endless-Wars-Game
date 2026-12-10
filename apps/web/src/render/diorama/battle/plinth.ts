import { Group } from 'three';
import { Container, Sprite, Texture } from 'pixi.js';
import type { GameState, Landscape, TileState } from '@awm/engine';
import { ARMY_ORDER } from '@awm/rom';
import type { BoardTheme } from '../../theme.js';
import { TILE_PX } from '../relief.js';
import { Scenery } from '../scenery.js';
import { Terrain } from '../terrain.js';
import { Water } from '../water.js';
import type { PlinthPlan } from './layout.js';

/**
 * One plinth of the HD-2D battle: a little map of its plan's terrains, drawn by the board's theme
 * like any map and stood up as the board diorama stands up the board (`Terrain`: the ground on its
 * relief and the block's thick sides; `Scenery`: volumes of the drawings' pixels; `Water`); a paved
 * plinth's ground is the battle screen's floor, laid over the theme's plain before it is stood up.
 */
export class Plinth {
  readonly group = new Group();
  private readonly layer = new Container();
  private readonly terrain: Terrain;
  private readonly scenery: Scenery;
  private readonly water = new Water(true);
  private readonly state: GameState;
  /** A paved plinth's floor picture, made for it. */
  private readonly paving: Texture | null;

  /**
   * `game`: the game being played (its weather and rules); `owner`: the army (`ARMY_ORDER`) holding
   * the side's buildings, -1 for none; `landscape`: the map's; `floor`: a paved plinth's floor (`TILE_PX` pixels a tile), null for none.
   */
  constructor(theme: BoardTheme, game: GameState, plan: PlinthPlan, owner: number, landscape: Landscape | undefined, floor: HTMLCanvasElement | null) {
    const tiles: TileState[] = plan.tiles.map((terrain) => ({ terrain, owner: owner >= 0 ? owner : null, capturePoints: 20, hp: 0 }));
    // The players are the armies in their order, so a tile's owner is its army.
    this.state = { ...game, width: plan.width, height: plan.rows, tiles, units: [], structures: [] };
    const drawn = this.layer.addChild(theme.terrain(this.state, [...ARMY_ORDER], TILE_PX, landscape));
    this.paving = floor && Texture.from(floor);
    if (this.paving) {
      // Over the theme's ground blocks, which lie below 0 (`paintGround`).
      const paving = new Sprite(this.paving);
      paving.zIndex = -1;
      this.layer.addChild(new Container()).addChild(paving);
    }
    this.terrain = new Terrain(theme.drawnShadows, false);
    this.scenery = new Scenery(theme.standingShadows);
    this.terrain.update(this.layer, TILE_PX, this.state);
    const stand = (x: number, z: number) => this.terrain.standHeight(x, z);
    this.scenery.follow(drawn, TILE_PX, plan.width, plan.rows, (i) => tiles[i]!.terrain, stand);
    if (this.terrain.relief) this.water.build(this.terrain.relief, plan.width, plan.rows);
    this.group.add(this.terrain.group, this.scenery.group, this.water.mesh);
  }

  /** Height the ground (or the water, or a building's plinth) stands at, at (x, z) tiles from this plinth's back-left corner. */
  standHeight(x: number, z: number): number {
    return this.terrain.standHeight(x, z);
  }

  /** Rings spread on its sea from a ship's hull at (x, z) tiles from its back-left corner, `half` its half length (0: none). */
  hull(x: number, z: number, half: number): void {
    this.water.hull(x, z, half);
  }

  step(dt: number): void {
    this.water.step(dt, this.state.weather);
  }

  dispose(): void {
    this.terrain.dispose();
    this.scenery.dispose();
    this.water.dispose();
    this.layer.destroy({ children: true });
    this.paving?.destroy(true);
  }
}
