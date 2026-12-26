/** What the `app/` modules share: the page roots, the music and the one app state object. */
import type { Application } from 'pixi.js';
import type { AiLevel } from '@awm/ai';
import type { BugFixId, GameId } from '@awm/engine';
import type { ArtKit, BattleKit } from '@awm/rom';
import { Music } from '../audio/music.js';
import type { SceneSource } from '../brand/title-scene.js';
import { placeholderTheme, type BoardTheme } from '../render/theme.js';
import type { RomRecord } from '../rom/files.js';
import { loadSettings, type Settings } from '../settings.js';
import type { MenuEntry } from '../ui/boot.js';
import type { CreditsScreen } from '../ui/credits.js';
import type { MapsScreen } from '../ui/setup/maps.js';
import type { CampaignScreen } from '../ui/setup/campaign.js';
import type { ImportScreen } from '../ui/import-screen.js';
import type { MainMenu } from '../ui/main-menu.js';
import type { DailyScreen } from '../ui/daily/screen.js';
import type { OnlineScreen } from '../ui/online/screen.js';
import type { BattlesScreen } from '../ui/online/battles.js';
import type { OptionsScreen } from '../ui/options-screen.js';
import type { PrivacyScreen } from '../ui/privacy.js';
import type { TitleScreen } from '../ui/title-screen.js';
import type { Editor } from '../editor/editor.js';
import type { EditorScreen } from './editor-screen.js';
import type { GameScreen } from './game-screen.js';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`index.html has no #${id}`);
  return el;
}

/** The page's roots (index.html): the board canvas, the HTML above it, the menus and pages. */
export const dom = { app: byId('app'), stage: byId('stage'), ui: byId('ui'), home: byId('home') } as const;

/** The screens: at most one of them is open (see `closeScreens`). */
export interface OpenScreens {
  title: TitleScreen | null;
  menu: MainMenu | null;
  campaign: CampaignScreen | null;
  /** The editor's maps. */
  maps: MapsScreen | null;
  options: OptionsScreen | null;
  credits: CreditsScreen | null;
  import: ImportScreen | null;
  game: GameScreen | null;
  editor: EditorScreen | null;
  online: OnlineScreen | null;
  daily: DailyScreen | null;
  battles: BattlesScreen | null;
  privacy: PrivacyScreen | null;
}

export interface AppState {
  /** The Pixi application drawing the board (set once by `boot`). */
  pixi: Application | null;
  settings: Settings;
  /** Drawn with the player's ROM graphics when a ROM has been loaded on this device, else the built-in theme. */
  theme: BoardTheme;
  /** Every graphics kit read on this device (the dialogue portraits come from all of them). */
  artKits: ArtKit[];
  /** Dual Strike's battle screen, once its ROM has been loaded on this device. */
  battleKit: BattleKit | null;
  /** ROM files kept on this device and games with extracted kits (refreshed after each change). */
  roms: { records: RomRecord[]; extracted: GameId[]; missing: GameId[]; status: string };
  /** Settles once the kits read again after the last ROM change are in place. */
  kitsReady: Promise<void>;
  /** What the title and the menus show behind their windows (a mission map), kept while the board theme stays. */
  menuSource: { theme: BoardTheme; source: SceneSource } | null;
  screens: OpenScreens;
  /** Bumped on every screen change: a screen still loading what it shows gives up once another opened. */
  nav: number;
  /** The main menu's entry last opened: the cursor comes back to it. */
  lastEntry: MenuEntry | null;
  /** Published map a ranked or free game was started from: leaving the game goes back to its page. */
  onlineReturn: { id: string; level?: AiLevel; fixBugs?: readonly BugFixId[]; daily?: boolean } | null;
  /** The editor a map is being tested from: leaving the game goes back to it, with its history. */
  editorReturn: { id: string; editor: Editor } | null;
}

export const app: AppState = {
  pixi: null,
  settings: loadSettings(),
  theme: placeholderTheme,
  artKits: [],
  battleKit: null,
  roms: { records: [], extracted: [], missing: [], status: '' },
  kitsReady: Promise.resolve(),
  menuSource: null,
  screens: { title: null, menu: null, campaign: null, maps: null, options: null, credits: null, import: null, game: null, editor: null, online: null, daily: null, battles: null, privacy: null },
  nav: 0,
  lastEntry: null,
  onlineReturn: null,
  editorReturn: null,
};

/** The ROM's music (silent until a ROM with music has been loaded). */
export const music = new Music();

declare global {
  /** What automated browser tests read (Playwright): the screens last opened and the music. */
  interface Window {
    awm?: GameScreen;
    awmEditor?: EditorScreen;
    awmOnline?: OnlineScreen;
    awmDaily?: DailyScreen;
    awmBattles?: BattlesScreen;
    awmMusic?: Music;
  }
}
