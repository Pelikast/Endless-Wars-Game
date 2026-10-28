import { Application } from 'pixi.js';
import { Controller } from './game/controller.js';
import { Session, type GameSetup } from './game/session.js';
import { setLanguage } from './i18n/index.js';
import { GamepadInput } from './input/gamepad.js';
import { attachKeyboard, type KeyTarget } from './input/keyboard.js';
import { attachPointer } from './input/pointer.js';
import { BoardView } from './render/board.js';
import { Camera } from './render/camera.js';
import { placeholderTheme, type BoardTheme } from './render/theme.js';
import { romTheme } from './render/rom-theme.js';
import { clearGame, extractedGames, loadArt, loadBattle, loadMissions, loadUi } from './rom/store.js';
import { forgetRom, listRoms, persistStorage, type RomRecord } from './rom/files.js';
import { importRom, reextract, reextractStale } from './rom/import.js';
import { RomError } from '@awm/rom';
import { wipe } from './ui/wipe.js';
import { bootScreen, devBypass, historyStep, legacyGames, mainRomGame, menuEntries, screenOfState, type MenuEntry, type Screen } from './ui/boot.js';
import { MainMenu } from './ui/main-menu.js';
import { OptionsScreen, optionsSheetHtml } from './ui/options-ui.js';
import { CreditsScreen } from './ui/credits.js';
import { TitleScreen } from './ui/title-screen.js';
import { titleMap } from './brand/title-map.js';
import type { SceneSource } from './brand/title-scene.js';
import { ImportScreen } from './ui/import-screen.js';
import { romsHtml } from './ui/roms-ui.js';
import { BattleScene, type BattleSpec } from './render/battle-scene.js';
import { ARMY_ORDER, DS_COS, type ArtKit, type BattleKit } from '@awm/rom';
import type { GameId } from '@awm/engine';
import { Music } from './audio/music.js';
import { AI_SPEEDS, loadGame, loadSettings, saveGame, saveSettings, type Settings } from './settings.js';
import { GameUI } from './ui/game-ui.js';
import { DialogueBox, portraitSource } from './ui/dialogue-box.js';
import { DialogueDirector } from './game/dialogues.js';
import AiWorker from './game/ai-worker.ts?worker&inline';
import type { AiRequest } from './game/ai-worker.js';
import { pickWeapon, terrainDefense10, type Action, type GameEvent, type MapDef, type Unit, type UnitTypeId } from '@awm/engine';
import { Editor } from './editor/editor.js';
import { MapFileError, mapFileName, mapFileText, mapIssues, newMap, parseMapFile } from './editor/doc.js';
import { deleteMap, listMaps, newMapId, putMap } from './editor/store.js';
import { EditorBoard } from './render/editor-board.js';
import { EditorUI } from './ui/editor-ui.js';
import { t } from './i18n/index.js';
import { HomeScreen, type SetupMode } from './ui/home.js';
import { OnlineScreen, onlineErrorText } from './ui/online-ui.js';
import { online, publishedId, rememberPublished, type RankedGame } from './online/client.js';
import { rankedSetup, type PublishedMap } from '@awm/online';
import type { AiLevel } from '@awm/ai';
import { applySettingsClick } from './ui/settings-ui.js';
import './style.css';

/** Drawn with the player's ROM graphics when a ROM has been loaded on this device, else the built-in theme. */
let theme: BoardTheme = placeholderTheme;

/** Every graphics kit read on this device (the dialogue portraits come from all of them). */
let artKits: ArtKit[] = [];

async function pickTheme(): Promise<void> {
  artKits = await loadArt();
  const kits = settings.art === 'builtin' ? [] : artKits;
  // Automatic: AW2 first (the owner's choice), then Dual Strike, then AW1.
  const pick = (g: string) => kits.find((k) => k.game === g);
  const kit = settings.art === 'auto' ? (pick('aw2') ?? pick('awds') ?? kits[0]) : pick(settings.art);
  theme = kit ? romTheme(kit) : placeholderTheme;
}
let settings: Settings = loadSettings();
/** Dual Strike's battle screen, once its ROM has been loaded on this device. */
let battleKit: BattleKit | null = null;
const pickBattle = () => loadBattle().then((k) => void (battleKit = k));
void pickBattle();
/** The ROM's music (silent until a Dual Strike ROM has been loaded). */
const music = new Music();
music.setVolume(settings.music / 100);
music.setEffectsVolume(settings.sfx / 100);
music.setSource(settings.musicSource);
// Exposed for automated browser tests.
(window as unknown as { awmMusic: unknown }).awmMusic = music;
setLanguage(settings.lang);

const stage = document.getElementById('stage')!;
const uiRoot = document.getElementById('ui')!;
const homeRoot = document.getElementById('home')!;

/** A game on screen: engine session, controller, camera, board, interface and inputs. */
class GameScreen {
  readonly ctrl: Controller;
  readonly camera: Camera;
  readonly board: BoardView;
  readonly ui: GameUI;
  private detachPointer: () => void;
  private unsubscribe: () => void;
  private fitted = false;
  /** Time since the computer's last action. */
  private aiWait = 0;
  /** Request sent to the worker and not answered yet. */
  private aiPending: number | null = null;
  private aiAnswer: { id: number; action: Action } | null = null;
  private worker: Worker | null = null;
  /** Battles waiting for the board to finish moving, and the one on screen. */
  private battles: BattleSpec[] = [];
  private scene: BattleScene | null = null;
  /** Mission dialogue: the scenes due, and the window while one shows. */
  private talk: DialogueDirector;
  private box: DialogueBox | null = null;
  /** Held until the dialogue closes (the End chosen while a scene was due). */
  private afterTalk: (() => void) | null = null;
  private selected: number | null = null;
  private tune: () => void = () => {};

  constructor(
    private app: Application,
    session: Session,
    readonly ranked: RankedGame | null = null,
  ) {
    // Units before each action: a destroyed unit's sound needs its type, the battle screen its HP and weapon.
    const unitTypes = new Map<number, UnitTypeId>();
    const before = new Map<number, Unit>();
    const noteTypes = () => {
      unitTypes.clear();
      before.clear();
      for (const u of session.state.units) {
        unitTypes.set(u.id, u.type);
        before.set(u.id, { ...u });
      }
    };
    noteTypes();
    this.talk = new DialogueDirector(session.setup.map, () => settings.dialogue);
    this.ctrl = new Controller(session, {
      onAction: (events) => {
        this.board.onEvents(events);
        for (const e of events) {
          if (e.type === 'turn') {
            this.talk.moment(session.state, { type: 'turn', day: e.day, player: e.player });
            this.talk.moment(session.state, { type: 'state', day: e.day, player: e.player, turnStart: true, rules: session.rules });
          }
          if (e.type === 'gameOver') this.talk.moment(session.state, { type: 'end', winnerTeam: e.winnerTeam });
          // A person's own actions (the computer's play no scene).
          const s = session.state;
          if (session.setup.ai?.[s.current]) continue;
          if (e.type === 'capturing' || e.type === 'captured') this.talk.moment(s, { type: 'capture', day: s.day, player: s.current });
          if (e.type === 'built') {
            const u = s.units.find((x) => x.id === e.unit);
            if (u) this.talk.moment(s, { type: 'build', unit: u.type, day: s.day, player: u.owner });
          }
        }
        const s = session.state;
        if (!events.some((e) => e.type === 'gameOver') && !session.setup.ai?.[s.current] && !events.some((e) => e.type === 'turn')) {
          this.talk.moment(s, { type: 'state', day: s.day, player: s.current, turnStart: false, rules: session.rules });
        }
        const shown = this.queueBattles(events, before);
        // The battle screen plays the shots and explosions of the battles it shows.
        const quiet = events.filter((e) => !(shown.has(e.type === 'battle' ? e.attacker : -1) || (e.type === 'destroyed' && shown.has(e.unit))));
        music.effectsFor(quiet, session.state, session.rules, unitTypes);
        const over = events.some((e) => e.type === 'gameOver');
        saveGame(over ? null : { setup: session.setup, log: session.log, ...(ranked ? { ranked } : {}) });
        if (over && ranked) void this.submit(ranked);
      },
      onRequest: (r) => (r === 'quit' ? leaveGame() : this.ui.openModal(r)),
      onError: (msg) => console.warn('action refused:', msg),
      beforeEndTurn: () => {
        const s = session.state;
        if (!s.units.some((u) => u.owner === s.current && !u.done)) return false;
        if (!this.talk.moment(s, { type: 'endTurn', day: s.day, player: s.current })) return false;
        this.afterTalk = () => this.ctrl.endTurn(true);
        return true;
      },
    });
    this.ctrl.onSound = (use) => music.effect(use);
    const s = session.state;
    this.camera = new Camera(window.devicePixelRatio || 1, s.width, s.height, theme.pixelSize ?? 1);
    this.board = new BoardView(theme, this.camera, this.ctrl);
    app.stage.addChild(this.board.root);
    this.ui = new GameUI(uiRoot, this.ctrl, theme, {
      settingsHtml: () => optionsSheetHtml(settings),
      onSettingsClick: (el) => changeSettings(el),
      quit: () => leaveGame(),
      replay: () => {
        if (!ranked) return startGame({ ...session.setup, seed: (Math.random() * 2 ** 31) | 0 });
        void online()
          .get(ranked.ticket.mapId)
          .then((m) => m && playRanked(m, ranked.ticket.level, session.setup.cos[0] ?? null))
          .catch((e) => this.ui.setResult(onlineErrorText(e)));
      },
    });
    // The CO's theme on its turns, power themes, the result at the end.
    const humans = [...new Set((session.setup.ai ?? []).flatMap((ai, i) => (ai ? [] : [s.players[i]?.team ?? i])))];
    const tune = () => {
      if (!this.box) music.play(music.forGame(session.state, humans, session.rules.choice.base));
    };
    this.tune = tune;
    this.unsubscribe = this.ctrl.subscribe(() => {
      this.ui.render();
      tune();
      noteTypes();
      this.noteSelection();
    });
    tune();
    // The briefing and the first turn's scenes; a game taken up again does not show them twice.
    if (session.log.length) this.talk.resume(session.state);
    else {
      this.talk.moment(session.state, { type: 'start' });
      this.talk.moment(session.state, { type: 'turn', day: session.state.day, player: session.state.current });
      this.talk.moment(session.state, { type: 'state', day: session.state.day, player: session.state.current, turnStart: true, rules: session.rules });
    }
    this.detachPointer = attachPointer(app.canvas, this.camera, this.ctrl);
    this.ui.render();
    this.layout();
  }

  /** Battles of an action to show on the battle screen; returns the units they involve. */
  private queueBattles(events: GameEvent[], before: Map<number, Unit>): Set<number> {
    const shown = new Set<number>();
    const kit = battleKit;
    if (!kit || !settings.battle) return shown;
    const { state: s, rules } = this.ctrl.session;
    for (const e of events) {
      if (e.type !== 'battle') continue;
      const atk = before.get(e.attacker);
      const def = before.get(e.defender);
      if (!atk || !def) continue;
      // The attacker fires from where it moved to.
      const moved = events.find((m): m is Extract<GameEvent, { type: 'moved' }> => m.type === 'moved' && m.unit === e.attacker);
      const [ax, ay] = moved?.path.at(-1) ?? [atk.x, atk.y];
      const side = (u: Unit, x: number, y: number, hpAfter: number, target: Unit) => ({
        type: u.type,
        army: Math.max(0, ARMY_ORDER.indexOf(s.players[u.owner]?.army ?? '')),
        hpBefore: u.hp,
        hpAfter,
        terrain: s.tiles[y * s.width + x]?.terrain ?? 'plain',
        defense: terrainDefense10(s, rules, u, s.tiles[y * s.width + x]?.terrain ?? 'plain'),
        tileArmy: ((o) => (o === null || o === undefined ? -1 : ARMY_ORDER.indexOf(s.players[o]?.army ?? '')))(s.tiles[y * s.width + x]?.owner),
        secondary: pickWeapon(rules, u, target)?.weapon === 'secondary',
        co: Math.max(0, (DS_COS as readonly (string | null)[]).indexOf(s.players[u.owner]?.co?.id ?? '')),
      });
      // In fog, only fights the player can see (one of the two units in sight or theirs).
      const { team, vis } = this.ctrl.session.view();
      const seen = (u: Unit, x: number, y: number) => s.players[u.owner]?.team === team || !!vis[y * s.width + x];
      if (!seen(atk, ax, ay) && !seen(def, def.x, def.y)) continue;
      const a = side(atk, ax, ay, e.attackerHp, def);
      const d = side(def, def.x, def.y, e.defenderHp, atk);
      // The attacker stands on the side it comes from on the map.
      const left = ax < def.x || (ax === def.x && ay < def.y) ? 0 : 1;
      const spec: BattleSpec = { sides: left === 0 ? [a, d] : [d, a], attacker: left as 0 | 1, countered: e.countered, ...(this.ctrl.session.setup.map.landscape ? { landscape: this.ctrl.session.setup.map.landscape } : {}) };
      if (!BattleScene.canShow(kit, spec)) continue;
      this.battles.push(spec);
      // Rendered while the board finishes the move, so the first shots are on time.
      for (const sd of spec.sides) {
        const snd = kit.units[sd.type]!.sounds;
        for (const id of [snd.move, ...snd.fire, snd.hit, snd.hitLight, snd.destroyed]) if (id !== undefined) void music.prepare(id);
      }
      shown.add(e.attacker);
      shown.add(e.defender);
    }
    return shown;
  }

  /** Starts the next battle screen once the board has stopped moving; plays the one on screen. */
  private runBattles(dt: number): void {
    if (!this.scene && this.battles.length && !this.board.busy && battleKit) {
      this.scene = new BattleScene(battleKit, this.battles.shift()!, (seq) => music.effectSeq(seq, true));
      this.scene.el.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        this.scene?.skip();
      });
      stage.appendChild(this.scene.el);
    }
    if (!this.scene) return;
    this.scene.update(dt);
    if (this.scene.done) {
      this.scene.el.remove();
      this.scene = null;
    }
  }

  /** A key while the battle screen shows skips it; the dialogue window takes every key. */
  battleKey(key: string): boolean {
    if (this.box) return this.box.key(key);
    if (!this.scene) return false;
    this.scene.skip();
    return true;
  }

  /** A human player's unit just selected: its type's scenes. */
  private noteSelection(): void {
    const m = this.ctrl.mode;
    const id = m.kind === 'selected' ? m.unit : null;
    if (id === this.selected) return;
    this.selected = id;
    const s = this.ctrl.session.state;
    const u = id === null ? null : s.units.find((x) => x.id === id);
    if (u && !this.ctrl.session.setup.ai?.[u.owner]) this.talk.moment(s, { type: 'select', unit: u.type, day: s.day, player: u.owner });
  }

  /** Shows the dialogue line by line once the board and the battle screen are done. */
  private runDialogue(dt: number): void {
    if (!this.box) {
      if (!this.talk.active || this.scene || this.battles.length || this.board.busy) return;
      this.box = new DialogueBox(portraitSource(artKits, battleKit?.portraits ?? null), {
        next: () => (this.talk.next() ? this.showLine() : this.closeDialogue()),
        skip: () => (this.talk.skip() ? this.showLine() : this.closeDialogue()),
      });
      stage.appendChild(this.box.el);
      this.showLine();
    }
    this.box?.update(dt);
  }

  private showLine(): void {
    const line = this.talk.line;
    if (!line || !this.box) return;
    const at = line.focus ?? line.marks?.[0];
    if (at) this.camera.ensureVisible(at.x, at.y, 3);
    this.board.marks = line.marks ?? [];
    if (line.marks?.length) this.ctrl.cursor = [line.marks[0]!.x, line.marks[0]!.y];
    if (line.song !== undefined) music.play(`${line.songOf ?? 'awds'}:${line.song}`);
    this.box.show(line);
  }

  private closeDialogue(): void {
    this.board.marks = [];
    this.box?.el.remove();
    this.box = null;
    this.tune();
    const then = this.afterTalk;
    this.afterTalk = null;
    then?.();
  }

  /** True while a dialogue scene shows or waits to (the computer waits too). */
  get talking(): boolean {
    return !!this.box || this.talk.active;
  }

  /** Sends the finished ranked game; the server replays it before ranking it. */
  private async submit(r: RankedGame): Promise<void> {
    const s = this.ctrl.session;
    this.ui.setResult(t('online.submitting'));
    try {
      const res = await online().submitRun({
        runId: r.ticket.runId,
        cos: s.setup.cos,
        ...(s.setup.tagCos ? { tagCos: s.setup.tagCos } : {}),
        actions: s.log,
        timeMs: Date.now() - r.startedAt,
      }, (done, total) => this.ui.setResult(t('online.checking', { pct: Math.floor((100 * done) / total) })));
      if (res.ok) this.ui.setResult(res.rank ? t('online.ranked_ok', { rank: res.rank }) : t('online.checked'));
      else this.ui.setResult(res.reason === 'pending' ? t('online.pending') : t('online.rejected', { why: res.reason }));
    } catch (e) {
      this.ui.setResult(onlineErrorText(e));
    }
  }

  /** Window or interface size changed. */
  layout(): void {
    const { top, bottom } = this.ui.insets();
    this.camera.insetTop = top;
    this.camera.insetBottom = bottom;
    this.camera.resize(stage.clientWidth, stage.clientHeight, window.devicePixelRatio || 1);
    if (!this.fitted) {
      this.camera.fit();
      this.fitted = true;
    }
  }

  frame(dt: number): void {
    if (this.ctrl.follow) {
      this.camera.ensureVisible(this.ctrl.cursor[0], this.ctrl.cursor[1]);
      this.ctrl.follow = false;
    }
    this.board.frame(dt);
    this.runBattles(dt);
    this.runDialogue(dt);
    if (this.ctrl.mode.kind === 'ai' && !this.scene && !this.battles.length && !this.talking) {
      this.aiWait += dt;
      this.think();
      const pause = AI_SPEEDS[settings.aiSpeed];
      // Play once the answer is in, the last move has been shown, and the chosen pause has passed.
      const answer = this.aiAnswer;
      if (answer && answer.id === this.ctrl.session.log.length && (pause === 0 || !this.board.busy) && this.aiWait >= pause) {
        this.aiWait = 0;
        this.aiAnswer = null;
        this.ctrl.aiStep(answer.action);
      }
    }
  }

  /** Asks the worker for the computer's next action (one request per position). */
  private think(): void {
    const id = this.ctrl.session.log.length;
    if (this.aiPending === id || this.aiAnswer?.id === id) return;
    const session = this.ctrl.session;
    const req: AiRequest = { id, choice: session.rules.choice, state: session.state, level: session.aiLevel() };
    try {
      this.worker ??= new AiWorker();
      this.worker.onmessage = (e: MessageEvent<{ id: number; action: Action }>) => {
        if (e.data.id === this.aiPending) this.aiPending = null;
        this.aiAnswer = e.data;
      };
      this.aiPending = id;
      this.worker.postMessage(req);
    } catch {
      // No worker (very old browser): think on the main thread.
      this.aiPending = null;
      this.ctrl.aiStep();
    }
  }

  destroy(): void {
    this.scene?.el.remove();
    this.box?.el.remove();
    this.worker?.terminate();
    this.detachPointer();
    this.unsubscribe();
    this.ui.destroy();
    this.app.stage.removeChild(this.board.root);
    this.board.root.destroy({ children: true });
  }
}

const AUTOSAVE_MS = 700;

/** The map editor on screen: editor state, camera, board, interface, inputs and autosave. */
class EditorScreen {
  readonly ctrl: Editor;
  readonly camera: Camera;
  readonly board: EditorBoard;
  readonly ui: EditorUI;
  private detachPointer: () => void;
  private unsubscribe: () => void;
  private savedVersion: number;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private size: string;

  constructor(
    private app: Application,
    map: MapDef,
    public mapId: string,
  ) {
    this.ctrl = new Editor(map);
    this.savedVersion = this.ctrl.mapVersion;
    this.size = `${map.width}x${map.height}`;
    this.camera = new Camera(window.devicePixelRatio || 1, map.width, map.height, theme.pixelSize ?? 1);
    this.board = new EditorBoard(theme, this.camera, this.ctrl);
    app.stage.addChild(this.board.root);
    this.ui = new EditorUI(uiRoot, this.ctrl, theme, {
      test: () => this.test(),
      quit: () => {
        void this.save().then(showHome);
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
      exportFile: () => {
        const blob = new Blob([mapFileText(this.ctrl.map)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = mapFileName(this.ctrl.map);
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      },
      importFile: async (file) => {
        try {
          const m = parseMapFile(await file.text());
          void this.save();
          this.mapId = newMapId();
          this.ctrl.load(m);
          this.savedVersion = -1;
          return null;
        } catch (e) {
          return t('editor.importError', { why: e instanceof MapFileError ? e.message : String(e) });
        }
      },
      resized: () => this.refit(),
      portraits: () => portraitSource(artKits, battleKit?.portraits ?? null),
      publish: () => {
        const m = this.ctrl.map;
        if (mapIssues(m, this.ctrl.rules()).some((i) => i.blocking)) {
          this.ui.toast(t('editor.testBlocked'));
          this.ui.open('issues');
          return;
        }
        const id = this.mapId;
        void this.save().then(() => showOnline(false).publish(structuredClone(m), id, publishedId(id)));
      },
    });
    this.unsubscribe = this.ctrl.subscribe(() => this.changed());
    this.detachPointer = attachPointer(app.canvas, this.camera, this.ctrl);
    window.addEventListener('keydown', this.onKey);
    this.ui.render();
    this.layout();
    this.camera.fit();
  }

  private changed(): void {
    this.ui.render();
    const m = this.ctrl.map;
    if (`${m.width}x${m.height}` !== this.size) this.refit();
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
    this.camera.fit();
  }

  /** Keeps the map on this device (IndexedDB). */
  async save(): Promise<void> {
    clearTimeout(this.saveTimer);
    if (this.ctrl.mapVersion === this.savedVersion) return;
    const version = this.ctrl.mapVersion;
    try {
      await putMap(this.mapId, this.ctrl.map);
      this.savedVersion = version;
      if (this.ctrl.mapVersion === version) {
        this.ctrl.dirty = false;
        this.ui.render();
      }
    } catch {
      this.ui.toast(t('rom.errors.storage'));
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
    editorReturn = { id: this.mapId, map: structuredClone(m) };
    startGame({
      mapId: `my:${this.mapId}`,
      map: structuredClone(m),
      base: m.rules.base,
      cos: m.players.map((p) => p.co ?? null),
      tagCos: m.players.map((p) => p.tagCo ?? null),
      ai: m.players.map((p) => !!p.ai),
      seed: (Math.random() * 2 ** 31) | 0,
    });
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
    this.camera.resize(stage.clientWidth, stage.clientHeight, window.devicePixelRatio || 1);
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
    window.removeEventListener('keydown', this.onKey);
    this.detachPointer();
    this.unsubscribe();
    this.ui.destroy();
    this.app.stage.removeChild(this.board.root);
    this.board.root.destroy({ children: true });
  }
}

let app: Application;
let game: GameScreen | null = null;
let home: HomeScreen | null = null;
let mainMenu: MainMenu | null = null;
let optionsScreen: OptionsScreen | null = null;
let creditsScreen: CreditsScreen | null = null;
/** The main menu's entry last opened: the cursor comes back to it. */
let lastEntry: MenuEntry | null = null;
let importScreen: ImportScreen | null = null;
let titleScreen: TitleScreen | null = null;
let editor: EditorScreen | null = null;
let onlineScreen: OnlineScreen | null = null;
/** Published map a ranked or free game was started from: leaving the game goes back to its page. */
let onlineReturn: { id: string; level?: AiLevel } | null = null;
/** The map being tested from the editor: leaving the game goes back to it. */
let editorReturn: { id: string; map: MapDef } | null = null;

function leaveGame(): void {
  const back = editorReturn;
  editorReturn = null;
  const mapPage = onlineReturn;
  onlineReturn = null;
  if (back) openEditor(back.map, back.id);
  else if (mapPage) void showOnline(false).openMap(mapPage.id, mapPage.level);
  else void showHome();
}

function closeScreens(): void {
  titleScreen?.destroy();
  titleScreen = null;
  home?.destroy();
  home = null;
  mainMenu?.destroy();
  mainMenu = null;
  optionsScreen?.destroy();
  optionsScreen = null;
  creditsScreen?.destroy();
  creditsScreen = null;
  importScreen?.destroy();
  importScreen = null;
  game?.destroy();
  game = null;
  editor?.destroy();
  editor = null;
  onlineScreen?.destroy();
  onlineScreen = null;
}

/** The online screens (maps shared by players, sign-in, publishing). */
function showOnline(list = true): OnlineScreen {
  closeScreens();
  enter('online');
  editorReturn = null;
  stage.hidden = true;
  homeRoot.hidden = false;
  music.playSong('menu');
  const screen = new OnlineScreen(homeRoot, online(), {
    back: showHome,
    playRanked,
    playFree: (m) => {
      onlineReturn = { id: m.id };
      startGame({
        mapId: `online:${m.id}`,
        map: m.map,
        base: m.map.rules.base,
        cos: m.map.players.map((p) => p.co ?? null),
        tagCos: m.map.players.map((p) => p.tagCo ?? null),
        ai: m.map.players.map((p, i) => p.ai ?? i > 0),
        seed: (Math.random() * 2 ** 31) | 0,
      });
    },
    edit: (m) => openEditor(m.map),
    published: (localId, id) => rememberPublished(localId, id),
  });
  onlineScreen = screen;
  (window as unknown as { awmOnline: unknown }).awmOnline = screen;
  screen.render();
  if (list) void screen.browse();
  return screen;
}

/** A ranked game against the computer: the service hands out the seed, the game is sent when it ends. */
async function playRanked(m: PublishedMap, level: AiLevel, co: string | null): Promise<void> {
  const ticket = await online().startRun(m.id, level);
  const setup = rankedSetup(`online:${m.id}`, m.map, ticket.seed, level, [co]);
  const ranked: RankedGame = { ticket, startedAt: Date.now() };
  onlineReturn = { id: m.id, level };
  saveGame({ setup, log: [], ranked });
  openSession(new Session(setup), ranked);
}

/** Opens the editor on a map (a copy is edited; `id` keeps saving to the same stored map). */
function openEditor(map: MapDef, id = newMapId()): void {
  closeScreens();
  enter('editor');
  homeRoot.hidden = true;
  stage.hidden = false;
  editor = new EditorScreen(app, structuredClone(map), id);
  music.playSong('editor');
  (window as unknown as { awmEditor: unknown }).awmEditor = editor;
}

function changeSettings(el: HTMLElement): void {
  if (el.dataset.cmd?.startsWith('rom')) {
    void romCommand(el.dataset.cmd, el.dataset.id as GameId);
    return;
  }
  const next = applySettingsClick(settings, el);
  if (next) applySettings(next);
}

function applySettings(next: Settings): void {
  settings = next;
  saveSettings(settings);
  setLanguage(settings.lang);
  app.ticker.maxFPS = settings.fps;
  music.setVolume(settings.music / 100);
  music.setEffectsVolume(settings.sfx / 100);
  music.setSource(settings.musicSource);
  if (!settings.showFps) game?.ui.setFps(null);
  // Takes effect on the next board drawn (game or editor).
  void pickTheme();
}

/**
 * The ROMs guard: without any game on this device, only the import screen
 * exists (tests and development: `?dev=norom`, see ui/boot.ts).
 */
const ROM_GUARD = true;

/** ROM files kept on this device and games with extracted kits (refreshed after each change). */
let romRecords: RomRecord[] = [];
let romExtracted: GameId[] = [];
let romMissing: GameId[] = [];
let romStatus = '';

async function refreshRoms(): Promise<void> {
  [romRecords, romExtracted] = await Promise.all([listRoms(), extractedGames()]);
}

const romBoot = () => ({ roms: romRecords.map((r) => r.game), extracted: romExtracted, bypass: !ROM_GUARD || devBypass(location.search) });

function romsView() {
  return {
    records: romRecords,
    legacy: legacyGames(romBoot()),
    missing: romMissing,
    main: mainRomGame(romRecords, romExtracted, settings.mainRom),
    status: romStatus,
  };
}

/** Graphics, music and battle kits, and the missions on the home screen, read again. */
async function kitsChanged(): Promise<void> {
  menuSource = null;
  await refreshRoms();
  await Promise.all([pickTheme(), music.load(), pickBattle()]);
  void home?.reloadMissions();
}

/** Options > ROMs buttons. */
async function romCommand(cmd: string, game: GameId): Promise<void> {
  const name = t(`gamesShort.${game}`);
  if (cmd === 'romMain') {
    settings = { ...settings, mainRom: game };
    saveSettings(settings);
  } else if (cmd === 'romRemove') {
    if (!confirm(t('roms.confirmRemove', { game: name }))) return;
    await forgetRom(game);
    await clearGame(game);
    romMissing = romMissing.filter((g) => g !== game);
    romStatus = '';
    await kitsChanged();
    if (bootScreen(romBoot()) === 'import') return showImport();
  } else if (cmd === 'romRe') {
    const rec = romRecords.find((r) => r.game === game);
    if (!rec) return;
    romStatus = t('import.updating', { game: name });
    home?.render();
    const ok = await reextract(rec, () => {}, true);
    romMissing = ok ? romMissing.filter((g) => g !== game) : [...new Set([...romMissing, game])];
    romStatus = ok ? t('roms.done', { game: name }) : t('roms.missing');
    await kitsChanged();
  }
  home?.render();
  optionsScreen?.render();
}

/** Options > ROMs > Add: imports the files one after the other, the status line tells how it goes. */
async function addRoms(files: File[]): Promise<void> {
  for (const file of files) {
    romStatus = t('rom.reading');
    optionsScreen?.render();
    try {
      const r = await importRom({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      romStatus = t('rom.loaded', { game: t(`games.${r.game}`), n: r.missions }) + (r.kept ? '' : ' — ' + t('import.notKept'));
    } catch (e) {
      romStatus = e instanceof RomError ? t(`rom.errors.${e.code}`) : t('rom.errors.unknown');
    }
    await kitsChanged();
    optionsScreen?.render();
  }
}

/** First screen without any game: the player imports their own copies. */
function showImport(): void {
  closeScreens();
  enter('import');
  stage.hidden = true;
  homeRoot.hidden = false;
  importScreen = new ImportScreen(
    homeRoot,
    {
      imported: () => void kitsChanged(),
      done: () => void showTitle(),
    },
    [],
  );
  importScreen.render();
}

/** A short line at the top of the screen (updates done in the background). */
function notice(text: string, ms = 0): void {
  let el = document.getElementById('notice');
  if (!el) {
    el = document.createElement('div');
    el.id = 'notice';
    el.setAttribute('role', 'status');
    document.getElementById('app')!.appendChild(el);
  }
  el.textContent = text;
  el.hidden = !text;
  if (ms) setTimeout(() => el!.textContent === text && (el!.hidden = true), ms);
}

/** Reads again, by itself, every kept ROM extracted by an older version of the readers. */
async function updateStaleRoms(): Promise<void> {
  const { updated, missing } = await reextractStale((game) => notice(t('import.updating', { game: t(`gamesShort.${game}`) })));
  romMissing = missing;
  if (updated.length) {
    await kitsChanged();
    // The title dressed again with what the new readers found.
    if (titleScreen) void showTitle();
    notice(t('import.updated'), 3000);
  } else notice('');
  const legacy = [...legacyGames(romBoot()), ...missing];
  if (legacy.length) notice(t('import.reimport', { games: legacy.map((g) => t(`gamesShort.${g}`)).join(', ') }), 8000);
}

/**
 * The screen shown and the browser history: one level deeper adds an entry,
 * back to the parent goes back one, anything else replaces it (`historyStep`).
 * `depth` in each entry tells whether an entry of ours lies below.
 */
let screen: Screen | null = null;
/** Set while the screen follows the browser (back / forward): the history is already there. */
let followingHistory = false;
/** Our own `history.back()` calls, whose popstate is ignored. */
let ownBack = 0;

function enter(next: Screen, follow = followingHistory): void {
  const step = follow ? 'none' : historyStep(screen, next);
  const depth = ((history.state as { depth?: number } | null)?.depth ?? 0) | 0;
  if (step === 'push') history.pushState({ screen: next, depth: depth + 1 }, '');
  else if (step === 'back' && depth > 0) {
    ownBack++;
    history.back();
  } else if (step !== 'none') history.replaceState({ screen: next, depth }, '');
  if (screen && screen !== next) wipe();
  screen = next;
}

addEventListener('popstate', (e: PopStateEvent) => {
  if (ownBack > 0) {
    ownBack--;
    return;
  }
  const next = screenOfState(e.state);
  if (!next || next === screen) return;
  followingHistory = true;
  try {
    if (next === 'title' || next === 'import') void showTitle();
    else if (next === 'game' && loadGame()) {
      const saved = loadGame()!;
      openSession(Session.replay(saved.setup, saved.log), saved.ranked ?? null);
    } else if (next === 'online') showOnline();
    else if (next === 'campaign' || next === 'versus' || next === 'maps') showSetup(next === 'maps' ? 'maps' : next);
    else if (next === 'options') showOptions();
    else if (next === 'credits') showCredits();
    else void showHome();
  } finally {
    followingHistory = false;
  }
  // A screen that cannot be opened again (the editor's map): the menu, in that entry.
  if (next !== 'title' && next !== 'import' && screen !== next) history.replaceState({ ...(e.state as object), screen }, '');
});

/** What the title shows behind the logo: the main ROM's menu wallpaper, else one of its maps, else our grid. */
async function titleSource(game: GameId | null): Promise<SceneSource> {
  if (!game) return { kind: 'none' };
  const ui = await loadUi(game);
  if (ui?.backdrop) return { kind: 'backdrop', backdrop: ui.backdrop };
  const art = artKits.find((k) => k.game === game);
  const map = art && titleMap(await loadMissions(), game);
  return art && map ? { kind: 'map', art, map } : { kind: 'none' };
}

/** The title screen, dressed by the main ROM; any key, button or touch goes on to the menu. */
async function showTitle(): Promise<void> {
  const follow = followingHistory;
  if (bootScreen(romBoot()) === 'import') return showImport();
  const game = mainRomGame(romRecords, romExtracted, settings.mainRom);
  const source = await titleSource(game);
  closeScreens();
  enter('title', follow);
  stage.hidden = true;
  homeRoot.hidden = false;
  titleScreen = new TitleScreen(homeRoot, game === 'awds' ? 'nds' : 'gba', source, () => showHome());
  music.playSongOf('title', game);
}

/** What the menu shows behind its window (the title's scene), kept until the kits change. */
let menuSource: { game: GameId | null; source: SceneSource } | null = null;

/** The main menu, dressed by the main ROM like the title; B / Escape goes back to the title. */
async function showHome(): Promise<void> {
  const follow = followingHistory;
  const game = mainRomGame(romRecords, romExtracted, settings.mainRom);
  if (menuSource?.game !== game) menuSource = { game, source: await titleSource(game) };
  closeScreens();
  enter('menu', follow);
  editorReturn = null;
  stage.hidden = true;
  homeRoot.hidden = false;
  const sound = (use: string) => music.effect(use);
  mainMenu = new MainMenu(
    homeRoot,
    game === 'awds' ? 'nds' : 'gba',
    menuSource.source,
    menuEntries(loadGame() !== null),
    {
      pick: (e) => {
        lastEntry = e;
        if (e === 'continue') resumeGame();
        else if (e === 'campaign' || e === 'versus') showSetup(e);
        else if (e === 'editor') showSetup('maps');
        else if (e === 'online') showOnline();
        else if (e === 'options') showOptions();
        else showCredits();
      },
      back: () => void showTitle(),
      sound,
      turned: (e) => {
        lastEntry = e;
        void showHome();
      },
    },
    lastEntry,
  );
  music.playSong('menu');
}

function resumeGame(): void {
  const saved = loadGame();
  if (saved) openSession(Session.replay(saved.setup, saved.log), saved.ranked ?? null);
}

/** Campaign, free battle or the editor's maps: the game setup page. */
function showSetup(mode: SetupMode): void {
  closeScreens();
  enter(mode);
  editorReturn = null;
  stage.hidden = true;
  homeRoot.hidden = false;
  home = new HomeScreen(
    homeRoot,
    theme,
    {
      start: startGame,
      resume: resumeGame,
      hasSave: () => loadGame() !== null,
      romsChanged: () => void kitsChanged(),
      edit: (map, id) => openEditor(map ?? newMap(20, 14), id),
      myMaps: listMaps,
      removeMap: deleteMap,
      online: () => void showOnline(),
      back: () => void showHome(),
    },
    mode,
  );
  home.render();
  music.playSong('menu');
}

function showOptions(): void {
  closeScreens();
  enter('options');
  stage.hidden = true;
  homeRoot.hidden = false;
  optionsScreen = new OptionsScreen(homeRoot, {
    settings: () => settings,
    change: applySettings,
    romsHtml: () => romsHtml(romsView()),
    romCommand: (el) => changeSettings(el),
    addRoms: (files) => void addRoms(files),
    back: () => void showHome(),
    sound: (use) => music.effect(use),
  });
  music.playSong('menu');
}

function showCredits(): void {
  closeScreens();
  enter('credits');
  stage.hidden = true;
  homeRoot.hidden = false;
  creditsScreen = new CreditsScreen(homeRoot, () => void showHome());
  music.playSong('menu');
}

function startGame(setup: GameSetup): void {
  const session = new Session(setup);
  saveGame({ setup, log: [] });
  openSession(session);
}

function openSession(session: Session, ranked: RankedGame | null = null): void {
  closeScreens();
  enter('game');
  homeRoot.hidden = true;
  stage.hidden = false;
  game = new GameScreen(app, session, ranked);
  // Expose the game for automated browser tests.
  (window as unknown as { awm: unknown }).awm = game;
}

const keyTarget: KeyTarget = {
  get ctrl() {
    return editor ? editor.ctrl : game!.ctrl;
  },
  anyButton: () => !!titleScreen?.key('Enter'),
  modalKey: (key) => (titleScreen ? titleScreen.key(key) : importScreen ? importScreen.key(key) : mainMenu ? mainMenu.key(key) : home ? home.key(key) : optionsScreen ? optionsScreen.key(key) : creditsScreen ? creditsScreen.key(key) : onlineScreen ? onlineScreen.key(key) : editor ? editor.ui.key(key) : !game || game.battleKey(key) || game.ui.modalKey(key)),
  zoom: (f) => {
    const cam = editor?.camera ?? game?.camera;
    cam?.zoomAt(f, cam.viewW / 2, cam.viewH / 2);
  },
  menu: () => (editor ? editor.ui.open('menu') : game?.ctrl.openMainMenu()),
};

async function boot(): Promise<void> {
  app = new Application();
  await app.init({
    resizeTo: stage,
    background: '#15171d',
    antialias: false,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
    preference: 'webgl',
  });
  stage.appendChild(app.canvas);
  app.ticker.maxFPS = settings.fps;
  attachKeyboard(keyTarget);
  const pad = new GamepadInput(keyTarget, (dx, dy) => (editor?.camera ?? game?.camera)?.pan(dx, dy));
  let fpsFrames = 0;
  let fpsTime = 0;
  // Rendering runs at the chosen frame rate; game logic only moves on input,
  // and animations use elapsed time, so neither depends on the frame rate.
  app.ticker.add((ticker) => {
    const dt = ticker.deltaMS;
    pad.poll(performance.now(), dt);
    game?.frame(dt);
    editor?.frame(dt);
    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 500) {
      game?.ui.setFps(settings.showFps ? (fpsFrames * 1000) / fpsTime : null);
      fpsFrames = 0;
      fpsTime = 0;
    }
  });
  const relayout = () => {
    const dpr = window.devicePixelRatio || 1;
    if (app.renderer.resolution !== dpr) app.renderer.resolution = dpr;
    app.resize();
    game?.layout();
    editor?.layout();
  };
  new ResizeObserver(relayout).observe(stage);
  new ResizeObserver(relayout).observe(uiRoot);
  window.addEventListener('resize', relayout);
  await refreshRoms();
  if (bootScreen(romBoot()) === 'import') {
    showImport();
    return;
  }
  void persistStorage();
  await pickTheme();
  void music.load();
  if (bootScreen(romBoot()) === 'menu') void showHome();
  else await showTitle();
  void updateStaleRoms();
}

void boot();

// The single-file build (`vite build --mode single`) has no service worker to register.
if (import.meta.env.PROD && import.meta.env.MODE !== 'single' && 'serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
