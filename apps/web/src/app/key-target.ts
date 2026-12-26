/** What the keyboard and the gamepad drive: the screen on view. */
import type { KeyTarget } from '../input/keyboard.js';
import { app } from './context.js';

export const keyTarget: KeyTarget = {
  get ctrl() {
    const { editor, game } = app.screens;
    const ctrl = editor?.ctrl ?? game?.ctrl;
    // `modalKey` takes every key while neither is open.
    if (!ctrl) throw new Error('no board on screen');
    return ctrl;
  },
  anyButton: () => !!app.screens.title?.key('Enter'),
  modalKey: (key) => {
    const { title, import: importing, menu, daily, campaign, maps, options, credits, privacy, online, battles, editor, game } = app.screens;
    const screen = title ?? importing ?? menu ?? daily ?? campaign ?? maps ?? options ?? credits ?? privacy ?? online ?? battles;
    if (screen) return screen.key(key);
    if (editor) return editor.ui.key(key);
    // A window opened from the top bar takes the keys, even over a dialogue.
    return !game || (game.ui.modal ? game.ui.modalKey(key) : game.battleKey(key) || game.ui.modalKey(key));
  },
  zoom: (f) => {
    const cam = app.screens.editor?.camera ?? app.screens.game?.camera;
    cam?.zoomAt(f, cam.viewW / 2, cam.viewH / 2);
  },
  menu: () => (app.screens.editor ? app.screens.editor.ui.open('menu') : app.screens.game?.ctrl.openMainMenu()),
  topView: () => app.screens.game?.display.toggleTop(),
  wholeMap: () => (app.screens.editor ?? app.screens.game?.display)?.toggleWhole(),
};
