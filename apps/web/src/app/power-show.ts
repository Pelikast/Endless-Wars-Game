import type { DialogueLine, GameEvent, Unit } from '@awm/engine';
import { ARMY_ORDER, DS_COS, type PowerKit } from '@awm/rom';
import { effectCo, powerTiles } from '../game/power-targets.js';
import type { Session } from '../game/session.js';
import { t } from '../i18n/index.js';
import type { BoardView } from '../render/board.js';
import { playPowerEffect, powerAnimation } from '../render/power-effects.js';
import type { TileAnimation } from '../render/tile-effects.js';
import { PowerScene } from '../render/power-scene.js';
import { drawnPictures, romPictures } from '../render/power/pictures.js';
import { portraitSource } from '../ui/dialogue-box.js';
import { app } from './context.js';
import type { Show } from './show.js';

/** Effect frames by "effect:colour", made once. */
const animations = new Map<string, TileAnimation>();

/**
 * The cut-in of a power that just went off, made when its turn to show comes: Dual Strike's
 * screen when its battle kit has the CO (any game's CO of the same name), ours otherwise; then
 * the effect on the units it touches (Dual Strike's only; Sturm's is Von Bolt's, `effectCo`).
 * `before`: the units before the power.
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
  const onMap = kit?.cos[effectCo(name)];
  if (!kit || !onMap) return scene;
  // The Super's map sprite is another format (TileSpriteTask_CreateSprite): it plays the CO Power's.
  const effect = onMap.effects[which].effect && kit.effects[onMap.effects[which].effect] ? onMap.effects[which] : onMap.effects[0];
  const frames = effectFrames(kit, effect.effect, effect.colour);
  const tiles = powerTiles(before, s, session.rules, e.player, onMap.effects[which].targets);
  scene.ended = () => {
    if (frames) playPowerEffect(board.effects, frames, tiles);
  };
  return scene;
}

function effectFrames(kit: PowerKit, effect: number, colour: number): TileAnimation | null {
  const key = `${effect}:${colour}`;
  const tiles = kit.effects[effect];
  const palette = kit.effectPalettes[colour];
  if (!tiles || !palette) return null;
  let anim = animations.get(key);
  if (!anim) animations.set(key, (anim = powerAnimation(tiles, palette)));
  return anim;
}

/**
 * What the CO says when the power goes off (`CoQuote_StartRandom`: one of the CO's lines at
 * random), for a CO that Dual Strike's kit has; shown in the dialogue window after the cut-in.
 */
export function powerQuote(e: Extract<GameEvent, { type: 'power' }>, session: Session): DialogueLine | null {
  const p = session.state.players[e.player];
  if (!p?.co || e.which === 'none') return null;
  const name = p.co.id.split(':').pop() ?? '';
  const quotes = app.battleKit?.powers?.cos[(DS_COS as readonly (string | null)[]).indexOf(name)]?.quotes ?? [];
  const text = quotes[Math.floor(Math.random() * quotes.length)];
  return text ? { face: `${p.co.game}:${name}`, text, right: p.army === 'blackHole' } : null;
}
