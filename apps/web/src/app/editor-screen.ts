import type { Application } from 'pixi.js';
import type { MapDef } from '@awm/engine';
import { mapFileName, mapFileText, mapIssues, parseMapFile } from '../editor/doc.js';
import { Editor } from '../editor/editor.js';
import { deleteMap, listMaps, newMapId, putMap } from '../editor/store.js';
import type { GameSetup } from '../game/session.js';
import { mapArmies } from '../game/setup-draft.js';
import { t } from '../i18n/index.js';
import { attachPointer } from '../input/pointer.js';
import { Camera } from '../render/camera.js';
import { EditorBoard } from '../render/editor-board.js';
import { PaletteArt } from '../render/palette-art.js';
import { portraitSource } from '../ui/dialogue-box.js';
import { downloadJson } from '../ui/dom.js';
import { EditorUI } from '../ui/editor-ui.js';
import { app, dom } from './context.js';
import { SafeSides } from './safe-sides.js';
import { startZoom } from './zoom-button.js';

/** What the map editor on screen asks of the rest of the app. */
export interface EditorScreenHooks {
  /** Back to the menu (the map is saved first). */
  quit(): void;
  /** Shares the map online (saved first); `localId` is its id on this device. */
  publish(map: MapDef, localId: string): void;
  /** Plays the map; leaving that game comes back to `back`, the same editor (its history too). */
  test(setup: GameSetup, back: { id: string; editor: Editor }): void;
}

/** Map changes are saved this long after the last one. */
const AUTOSAVE_MS = 700;

/** The map editor on screen: editor state, camera, board, interface, inputs and autosave. */
export class EditorScreen {
  readonly ctrl: Editor;
  readonly camera: Camera;
  /** The screen's notch and rounded corners at the sides, kept clear by the camera. */
  private readonly sides = new SafeSides(dom.stage);
  readonly board: EditorBoard;
  readonly ui: EditorUI;
  private detachPointer: () => void;
  private unsubscribe: () => void;
  private savedVersion: number;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private size: string;
  /** Destroyed: a save finishing late must not draw any more. */
  private closed = false;

  constructor(
    private pixi: Application,
    editor: Editor,
    public mapId: string,
    private hooks: EditorScreenHooks,
  ) {
    this.ctrl = editor;
    const { map } = editor;
    this.savedVersion = this.ctrl.mapVersion;
    this.size = `${map.width}x${map.height}`;
    this.camera = new Camera(window.devicePixelRatio || 1, map.width, map.height, app.theme.pixelSize ?? 1);
    this.board = new EditorBoard(app.theme, this.camera, this.ctrl);
    pixi.stage.addChild(this.board.root);
    this.ui = new EditorUI(dom.ui, this.ctrl, app.theme, {
      test: () => this.test(),
      quit: () => {
        void this.save().then(() => hooks.quit());
      },
      save: () => this.save(),
      maps: listMaps,
      open: (saved) => {
        void this.save();
        this.mapId = saved.id;
        this.ctrl.load(structuredClone(saved.map));
        this.savedVersion = this.ctrl.mapVersion;
      },
      remove: async (id) => {
        await deleteMap(id);
        if (id === this.mapId) this.mapId = newMapId();
      },
      replace: (m) => {
        void this.save();
        this.mapId = newMapId();
        this.ctrl.load(m);
        this.savedVersion = -1;
      },
      exportFile: () => downloadJson(mapFileName(this.ctrl.map), mapFileText(this.ctrl.map)),
      importFile: async (file) => {
        try {
          const m = parseMapFile(await file.text());
          void this.save();
          this.mapId = newMapId();
          this.ctrl.load(m);
          this.savedVersion = -1;
          return null;
        } catch (e) {
          // Which check of the file failed is kept for a problem report, not shown.
          console.error('map file not read', e);
          return t('editor.importError');
        }
      },
      resized: () => this.refit(),
      portraits: () => portraitSource(app.artKits, app.battleKit?.portraits ?? null),
      publish: () => {
        const m = this.ctrl.map;
        if (mapIssues(m, this.ctrl.rules()).some((i) => i.blocking)) {
          this.ui.toast(t('editor.testBlocked'));
          this.ui.open('issues');
          return;
        }
        const id = this.mapId;
        void this.save().then(() => hooks.publish(structuredClone(m), id));
      },
    }, new PaletteArt(pixi.renderer, app.theme));
    this.unsubscribe = this.ctrl.subscribe(() => this.changed());
    this.detachPointer = attachPointer(pixi.canvas, this.camera, this.ctrl);
    window.addEventListener('keydown', this.onKey);
    this.ui.render();
    this.layout();
    this.frameMap();
  }

  private changed(): void {
    this.ui.render();
    const m = this.ctrl.map;
    if (`${m.width}x${m.height}` !== this.size) this.refit();
    else {
      // The bars' height follows the tool and its options: the board keeps to the space between them.
      const { top, bottom } = this.ui.insets();
      if (top !== this.camera.insetTop || bottom !== this.camera.insetBottom) this.layout();
    }
    if (this.ctrl.mapVersion !== this.savedVersion) {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => void this.save(), AUTOSAVE_MS);
    }
  }

  private refit(): void {
    const m = this.ctrl.map;
    this.size = `${m.width}x${m.height}`;
    this.camera.mapW = m.width;
    this.camera.mapH = m.height;
    this.layout();
    this.frameMap();
  }

  /** The whole map, or on a touch screen tiles a finger can aim at around its middle. */
  private frameMap(): void {
    this.camera.show(startZoom(), [this.camera.mapW / 2, this.camera.mapH / 2]);
  }

  /** The whole map, or back to the close view around the cursor (M, the gamepad's Back). */
  toggleWhole(): void {
    this.camera.toggle(this.ctrl.cursor);
  }

  /** Keeps the map on this device (IndexedDB). */
  async save(): Promise<void> {
    clearTimeout(this.saveTimer);
    if (this.ctrl.mapVersion === this.savedVersion) return;
    const version = this.ctrl.mapVersion;
    const id = this.mapId;
    try {
      await putMap(id, this.ctrl.map);
      // Another map opened meanwhile (Open, New, Import): its own version is not this one.
      if (id !== this.mapId) return;
      this.savedVersion = version;
      if (this.ctrl.mapVersion === version && !this.closed) {
        this.ctrl.dirty = false;
        this.ui.render();
      }
    } catch {
      if (!this.closed) this.ui.toast(t('rom.errors.storage'));
    }
  }

  /** Plays the map against the computer (the armies marked Computer), then comes back here. */
  private test(): void {
    const m = this.ctrl.map;
    if (mapIssues(m, this.ctrl.rules()).some((i) => i.blocking)) {
      this.ui.toast(t('editor.testBlocked'));
      this.ui.open('issues');
      return;
    }
    void this.save();
    this.hooks.test({
      mapId: `my:${this.mapId}`,
      map: structuredClone(m),
      base: m.rules.base,
      cos: m.players.map((p) => p.co ?? null),
      tagCos: m.players.map((p) => p.tagCo ?? null),
      ai: mapArmies(m),
      seed: (Math.random() * 2 ** 31) | 0,
    }, { id: this.mapId, editor: this.ctrl });
  }

  private onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (!(e.ctrlKey || e.metaKey) || tag === 'INPUT' || tag === 'TEXTAREA') return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) this.ctrl.undo();
    else if (k === 'y' || (k === 'z' && e.shiftKey)) this.ctrl.redo();
    else if (k === 's') void this.save();
    else if (k === 'c' && this.ctrl.tool === 'select') this.ctrl.copy();
    else if (k === 'x' && this.ctrl.tool === 'select') this.ctrl.cut();
    else if (k === 'v' && this.ctrl.clipboard) this.ctrl.startPaste();
    else return;
    e.preventDefault();
  };

  layout(): void {
    const { top, bottom } = this.ui.insets();
    this.camera.insetTop = top;
    this.camera.insetBottom = bottom;
    ({ left: this.camera.insetLeft, right: this.camera.insetRight } = this.sides.read());
    this.camera.resize(dom.stage.clientWidth, dom.stage.clientHeight, window.devicePixelRatio || 1);
  }

  frame(dt: number): void {
    if (this.ctrl.follow) {
      this.camera.ensureVisible(this.ctrl.cursor[0], this.ctrl.cursor[1]);
      this.ctrl.follow = false;
    }
    this.board.frame(dt);
  }

  destroy(): void {
    void this.save();
    this.closed = true;
    window.removeEventListener('keydown', this.onKey);
    this.detachPointer();
    this.sides.destroy();
    this.unsubscribe();
    this.ui.destroy();
    this.pixi.stage.removeChild(this.board.root);
    this.board.root.destroy({ children: true });
  }
}
