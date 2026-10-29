import type { GameEvent, Unit } from '@awm/engine';
import { ARMY_ORDER, DS_COS, type PowerKit } from '@awm/rom';
import type { Texture } from 'pixi.js';
import { powerTiles } from '../game/power-targets.js';
import type { Session } from '../game/session.js';
import { t } from '../i18n/index.js';
import type { BoardView } from '../render/board.js';
import { effectTextures } from '../render/power-effects.js';
import { PowerScene } from '../render/power-scene.js';
import { drawnPictures, romPictures } from '../render/power/pictures.js';
import { portraitSource } from '../ui/dialogue-box.js';
import { app } from './context.js';

/** Something shown over the whole board, one at a time: a battle or a power's cut-in. */
export interface Show {
  readonly el: HTMLElement;
  readonly done: boolean;
  update(dtMs: number): void;
  skip(): void;
  /** Runs once the show is over (a power then plays its effect on the board). */
  ended?(): void;
}

/** Effect frames by "effect:colour", made once. */
const textures = new Map<string, Texture[]>();

/**
 * The cut-in of a power that just went off, made when its turn to show comes: Dual Strike's
 * screen when its battle kit has the CO (any game's CO of the same name), ours otherwise; then
 * the effect on the units it touches (Dual Strike's only). `before`: the units before the power.
 */
export function powerShow(e: Extract<GameEvent, { type: 'power' }>, session: Session, before: ReadonlyMap<number, Unit>, board: BoardView): Show | null {
  const s = session.state;
  const p = s.players[e.player];
  if (!p?.co || e.which === 'none') return null;
  const which = e.which === 'power' ? 0 : 1;
  const kit = app.battleKit?.powers;
  const name = p.co.id.split(':').pop() ?? '';
  const co = kit?.cos[(DS_COS as readonly (string | null)[]).indexOf(name)] ?? null;
  const army = Math.max(0, ARMY_ORDER.indexOf(p.army));
  const pictures =
    kit && co && co.names[which]
      ? romPictures(kit, co, co.names[which], army)
      : drawnPictures(portraitSource(app.artKits, app.battleKit?.portraits ?? null)(`${p.co.game}:${name}`), t(`hud.${e.which}`), army);
  const scene: Show = new PowerScene(e.which, pictures);
  if (!kit || !co) return scene;
  // The Super's map sprite is another format (TileSpriteTask_CreateSprite): it plays the CO Power's.
  const effect = co.effects[which].effect && kit.effects[co.effects[which].effect] ? co.effects[which] : co.effects[0];
  const frames = effectFrames(kit, effect.effect, effect.colour);
  const tiles = powerTiles(before, s, session.rules, e.player, co.effects[which].targets);
  scene.ended = () => {
    if (frames && tiles.length) board.powerEffects.play(frames, tiles);
  };
  return scene;
}

function effectFrames(kit: PowerKit, effect: number, colour: number): Texture[] | null {
  const key = `${effect}:${colour}`;
  const tiles = kit.effects[effect];
  const palette = kit.effectPalettes[colour];
  if (!tiles || !palette) return null;
  let frames = textures.get(key);
  if (!frames) textures.set(key, (frames = effectTextures(tiles, palette)));
  return frames;
}
