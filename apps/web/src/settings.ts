import { detectLanguage, LANGUAGES, type Lang } from './i18n/index.js';
import type { Action, GameId } from '@awm/engine';
import type { GameSetup } from './game/session.js';
import type { RankedGame } from './online/client.js';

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

export interface Settings {
  fps: number;
  art: ArtChoice;
  music: number;
  musicSource: MusicSource;
  /** Sound effects volume in percent (same choices). */
  sfx: number;
  /** Battle screen (Dual Strike's, when its ROM has been loaded) after each attack. */
  battle: boolean;
  /** Mission dialogue scenes. */
  dialogue: boolean;
  aiSpeed: AiSpeed;
  showFps: boolean;
  lang: Lang;
  /** The ROM that dresses the title and the menus; null: the first one imported. */
  mainRom: GameId | null;
}

const KEY = 'awm.settings';
const SAVE_KEY = 'awm.save';

// Storage can be missing or throw (private mode, blocked site data): the game must still run.
function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not saved; nothing else to do.
  }
}

export function loadSettings(): Settings {
  const saved = read<Partial<Settings>>(KEY) ?? {};
  const langs = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [];
  return {
    fps: FPS_CHOICES.includes(saved.fps as never) ? saved.fps! : 60,
    showFps: saved.showFps ?? false,
    art: ART_CHOICES.includes(saved.art as never) ? saved.art! : 'auto',
    music: MUSIC_CHOICES.includes(saved.music as never) ? saved.music! : 50,
    musicSource: MUSIC_SOURCES.includes(saved.musicSource as never) ? saved.musicSource! : 'auto',
    sfx: MUSIC_CHOICES.includes(saved.sfx as never) ? saved.sfx! : 50,
    battle: saved.battle ?? true,
    dialogue: saved.dialogue ?? true,
    aiSpeed: saved.aiSpeed && saved.aiSpeed in AI_SPEEDS ? saved.aiSpeed : 'aiSlow',
    lang: saved.lang && saved.lang in LANGUAGES ? saved.lang : detectLanguage(langs),
    mainRom: saved.mainRom === 'aw1' || saved.mainRom === 'aw2' || saved.mainRom === 'awds' ? saved.mainRom : null,
  };
}

export function saveSettings(s: Settings): void {
  write(KEY, s);
}

/** A saved game is its setup and its actions: replaying them rebuilds it exactly. */
export interface SavedGame {
  setup: GameSetup;
  log: Action[];
  /** Ranked online game: sent for checking when it ends. */
  ranked?: RankedGame;
}

export const loadGame = () => read<SavedGame>(SAVE_KEY);
export const saveGame = (g: SavedGame | null) => write(SAVE_KEY, g);
