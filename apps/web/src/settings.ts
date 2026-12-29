import { detectLanguage, LANGUAGES, type Lang } from './i18n/index.js';
import type { Action, GameId, MapDef } from '@awm/engine';
import type { GameSetup } from './game/session.js';
import type { RankedGame } from './online/client.js';
import { ROM_LANGUAGE_SETTINGS, type RomLanguageSetting } from './rom/language.js';
import { localJson } from './storage.js';

/** Frame-rate caps offered in the settings; 0 is uncapped. */
export const FPS_CHOICES = [30, 60, 120, 144, 0] as const;

/** Pause between two of the computer's actions, in ms. */
export const AI_SPEEDS = { aiSlow: 450, aiFast: 150, aiInstant: 0 } as const;
export type AiSpeed = keyof typeof AI_SPEEDS;

/** Map graphics: from the AW2 ROM when loaded (else DS, else AW1), from one game only, or always the built-in drawings. */
export const ART_CHOICES = ['auto', 'awds', 'aw2', 'aw1', 'builtin'] as const;
/** Which game's music: automatic is AW2, then DS, then AW1 (a CO without a theme in one takes it from the next), or one game first. */
export const MUSIC_SOURCES = ['auto', 'awds', 'aw2', 'aw1'] as const;
export type MusicSource = (typeof MUSIC_SOURCES)[number];
/** Music volume in percent (the ROMs' music); 0 is off. */
export const MUSIC_CHOICES = [0, 25, 50, 100] as const;
export type ArtChoice = (typeof ART_CHOICES)[number];
/** How a game's board is drawn: flat in the games' pixels, or HD-2D (a lit 3D diorama, sharp sprites, a camera the player turns). */
export const BOARD_DISPLAYS = ['classic', 'hd2d'] as const;
export type BoardDisplay = (typeof BOARD_DISPLAYS)[number];

export interface Settings {
  fps: number;
  art: ArtChoice;
  /**
   * HD-2D unless the player chose otherwise in Options (`boardChosen`). Older settings always
   * hold a board, Classic when it was the default (until 02/11/2026): only a choice marked as
   * made counts, so those players find HD-2D too. Their `boardAngle` (the three tilts and the
   * free camera, before the HD-2D board became the free camera) is read and ignored.
   */
  board: BoardDisplay;
  /** The player chose the board in Options. */
  boardChosen: boolean;
  /** The gamepad's right stick turns the HD-2D camera the other way across, or up and down (off by default). */
  camInvertX: boolean;
  camInvertY: boolean;
  music: number;
  musicSource: MusicSource;
  /** Sound effects volume in percent (same choices). */
  sfx: number;
  /** Battle screen (Dual Strike's, when its ROM has been loaded) after each attack. */
  battle: boolean;
  /** Capture animation at the property; off, a finished capture is only heard. */
  capture: boolean;
  /** Mission dialogue scenes. */
  dialogue: boolean;
  aiSpeed: AiSpeed;
  showFps: boolean;
  lang: Lang;
  /** Language of the games' texts (missions, dialogues) read from the ROMs: `auto` is the interface's when the ROM has it, else English. */
  romLang: RomLanguageSetting;
  /** The ROM that dresses the title and the menus; null: the first one imported. */
  mainRom: GameId | null;
}

const KEY = 'awm.settings';
const SAVE_KEY = 'awm.save';

const settingsStore = localJson<unknown>(KEY);
const saveStore = localJson<Partial<SavedGame>>(SAVE_KEY);

/** A stored value that is one of `choices`, else the default. */
const oneOf = <T>(choices: readonly T[], v: unknown, fallback: T): T => (choices.includes(v as T) ? (v as T) : fallback);
/** A stored key of `table` (own keys only: "toString" is not a setting), else the default. */
const keyOf = <K extends string>(table: Record<K, unknown>, v: unknown, fallback: K): K =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(table, v) ? (v as K) : fallback;
const flag = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

export function loadSettings(): Settings {
  const raw = settingsStore.load();
  const saved: Partial<Record<keyof Settings, unknown>> = raw && typeof raw === 'object' ? raw : {};
  const langs = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [];
  return {
    fps: oneOf<number>(FPS_CHOICES, saved.fps, 60),
    showFps: flag(saved.showFps, false),
    art: oneOf(ART_CHOICES, saved.art, 'auto'),
    board: saved.boardChosen === true ? oneOf(BOARD_DISPLAYS, saved.board, 'hd2d') : 'hd2d',
    boardChosen: flag(saved.boardChosen, false),
    camInvertX: flag(saved.camInvertX, false),
    camInvertY: flag(saved.camInvertY, false),
    music: oneOf<number>(MUSIC_CHOICES, saved.music, 50),
    musicSource: oneOf(MUSIC_SOURCES, saved.musicSource, 'auto'),
    sfx: oneOf<number>(MUSIC_CHOICES, saved.sfx, 50),
    battle: flag(saved.battle, true),
    capture: flag(saved.capture, true),
    dialogue: flag(saved.dialogue, true),
    aiSpeed: keyOf(AI_SPEEDS, saved.aiSpeed, 'aiSlow'),
    lang: keyOf(LANGUAGES, saved.lang, detectLanguage(langs)),
    romLang: oneOf(ROM_LANGUAGE_SETTINGS, saved.romLang, 'auto'),
    mainRom: oneOf<GameId | null>(['aw1', 'aw2', 'awds'], saved.mainRom, null),
  };
}

export function saveSettings(s: Settings): void {
  settingsStore.save(s);
}

/** A saved game is its setup and its actions: replaying them rebuilds it exactly. */
export interface SavedGame {
  setup: GameSetup;
  log: Action[];
  /** Ranked online game: sent for checking when it ends. */
  ranked?: RankedGame;
  /** When the game began (ms since 1970), for the mission's time record; absent in older saves. */
  startedAt?: number;
  /** The map's dialogue scenes shown so far (indices in `setup.map.dialogues`), not shown again; absent in older saves. */
  scenes?: number[];
  /** AW1 Field Training: the guidance's step after the last action (`GuideDirector.step`); absent: the guidance is over, or an older save. */
  guide?: number;
  /** A mission with a real-time limit: the milliseconds its clock has counted (`MissionClock`); absent: none, or an older save. */
  clock?: number;
  /** A mission with a battle satellite: the milliseconds its laser's charge has counted (`MissionClock`); absent: none, or an older save. */
  charge?: number;
}

/** Whether `v` lists scenes of a map (`SavedGame.scenes`): distinct indices of its `dialogues` (untrusted: read from storage). */
export function isSceneList(v: unknown, dialogues: unknown): v is number[] {
  const count = Array.isArray(dialogues) ? dialogues.length : 0;
  return Array.isArray(v) && new Set(v).size === v.length && v.every((i: unknown) => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < count);
}

/** The saved game, or null when there is none or it is not a game (damaged storage). */
export function loadGame(): SavedGame | null {
  const g = saveStore.load();
  if (!(g && typeof g === 'object' && g.setup && typeof g.setup === 'object' && Array.isArray(g.log))) return null;
  const saved = g as SavedGame;
  // A ranked game saved before AI revisions existed was started against revision 0, which the server replays.
  if (saved.ranked && saved.setup.aiRevision === undefined) saved.setup.aiRevision = saved.ranked.ticket.aiRevision ?? 0;
  // Damaged scenes: the game is taken up again as an older save is (its briefing and turn scenes as seen).
  if (saved.scenes !== undefined && !isSceneList(saved.scenes, (saved.setup.map as Partial<MapDef> | undefined)?.dialogues)) delete saved.scenes;
  if (saved.guide !== undefined && !Number.isInteger(saved.guide)) delete saved.guide;
  // A damaged clock or charge starts again from zero rather than ending the game or firing the laser.
  for (const k of ['clock', 'charge'] as const) if (saved[k] !== undefined && !(Number.isFinite(saved[k]) && saved[k] >= 0)) delete saved[k];
  return saved;
}

export const saveGame = (g: SavedGame | null) => saveStore.save(g);
