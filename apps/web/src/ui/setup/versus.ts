import type { MapDef } from '@awm/engine';
import type { SceneSource } from '../../brand/title-scene.js';
import type { SavedMap } from '../../editor/store.js';
import { draftFor } from '../../game/setup-draft.js';
import { t } from '../../i18n/index.js';
import { DEMO_MAPS } from '../../maps/index.js';
import { esc } from '../dom.js';
import type { ListRow } from '../widgets/list.js';
import type { Box } from '../widgets/parts.js';
import { PickScreen, type PickHooks } from './pick-screen.js';
import { mapPreviewHtml } from './preview.js';
import type { SheetOptions } from './sheet.js';

export interface VersusHooks extends PickHooks {
  /** Opens the editor on a copy of a map; `id` keeps saving to that stored map. */
  edit(map: MapDef, id?: string): void;
  myMaps(): Promise<SavedMap[]>;
}

type Source = 'demo' | 'mine';

/** One map of the list: its id for the game setup, its name and the map. */
interface Entry {
  mapId: string;
  name: string;
  map: MapDef;
  /** Stored map id (my maps): the editor keeps saving to it. */
  stored?: string;
}

/**
 * Free battle: tabs for the demo maps and the maps made on this device, the
 * list of maps with the preview of the chosen one; A opens the setup window
 * (base game, who plays each army, COs, rules, editor, play).
 */
export class VersusScreen extends PickScreen {
  private source: Source = 'demo';
  private mine: SavedMap[] = [];

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private versus: VersusHooks,
  ) {
    super(root, platform, source, 'ew-versus', versus);
    this.refresh(0);
    this.begin();
    void versus.myMaps().then((list) => {
      if (this.gone) return;
      this.mine = list;
      if (!this.sheet) this.refresh(this.list.index);
    });
  }

  /** Texts changed (language): everything is drawn again. */
  render(): void {
    if (!this.gone && !this.sheet) this.refresh(this.list.index);
  }

  private entries(): Entry[] {
    if (this.source === 'mine') return this.mine.map((s) => ({ mapId: `my:${s.id}`, name: s.map.name || t('editor.untitled'), map: s.map, stored: s.id }));
    return Object.entries(DEMO_MAPS).map(([id, map]) => ({ mapId: id, name: t(`maps.${id}`), map }));
  }

  protected tabs() {
    return { tabs: (['demo', 'mine'] as const).map((id) => ({ id, label: t(id === 'demo' ? 'home.demoMaps' : 'home.myMaps') })), current: this.source };
  }

  protected pickTab(id: string): void {
    this.source = id === 'mine' ? 'mine' : 'demo';
    this.refresh(0);
  }

  protected title(): string {
    return esc(t('home.map'));
  }

  protected rows(): ListRow[] {
    return this.entries().map((e) => ({
      html: `<span class="ew-name">${esc(e.name)}</span><span class="ew-count">${esc(t(`gamesShort.${e.map.rules.base}`))}</span>`,
      cls: 'mapcard',
    }));
  }

  protected preview(i: number, box: Box): string {
    const e = this.entries()[i];
    if (!e) return `<p class="ew-ptext">${esc(t('home.noMyMaps'))}</p>`;
    const m = e.map;
    const marks = [m.rules.custom ? t('home.customBadge') : '', m.fog ? t('home.fog') : ''].filter(Boolean);
    return mapPreviewHtml(m, { name: e.name, sub: t(`games.${m.rules.base}`), marks }, box, this.versus.armyColor);
  }

  protected open(i: number): void {
    const e = this.entries()[i];
    if (!e) return;
    this.versus.sound('ui:confirm');
    const ai = e.map.players.map((p, k) => (e.stored ? (p.ai ?? k > 0) : k > 0));
    const opts: SheetOptions = { title: e.name, notes: '', withBase: true, actions: ['rules', 'editMap', 'play'], playable: true };
    this.openSetup(draftFor(e.mapId, e.map, ai), opts, this.versus, (d) => this.versus.edit(d.map, e.stored));
  }

  protected back(): void {
    this.versus.back();
  }
}
