import type { MapDef } from '@awm/engine';
import type { SceneSource } from '../../brand/title-scene.js';
import type { SavedMap } from '../../editor/store.js';
import { t } from '../../i18n/index.js';
import { DEMO_MAPS } from '../../maps/index.js';
import { esc } from '../dom.js';
import type { ListRow } from '../widgets/list.js';
import type { Box } from '../widgets/parts.js';
import { PickScreen, type ScreenHooks } from './pick-screen.js';
import { mapPreviewHtml } from './preview.js';

interface MapsHooks extends ScreenHooks {
  /** Opens the editor on a copy of a map (null: a new map); `id` keeps saving to that stored map. */
  edit(map: MapDef | null, id?: string): void;
  myMaps(): Promise<SavedMap[]>;
  removeMap(id: string): Promise<void>;
  armyColor(army: string): number;
}

type Source = 'mine' | 'demo';

/** A row of the list: a new map, or a map with its name. */
type Entry = { kind: 'new' } | { kind: 'map'; name: string; map: MapDef; stored?: string };

/**
 * The editor's screen of the main menu: tabs for the maps made on this
 * device (a new map first) and the demo maps to start from, the list with
 * the preview of the chosen map. A on one of my maps asks what to do with
 * it (edit, delete); on a demo map it opens a copy in the editor.
 */
export class MapsScreen extends PickScreen {
  private source: Source = 'mine';
  private mine: SavedMap[] = [];

  constructor(
    root: HTMLElement,
    platform: 'gba' | 'nds',
    source: SceneSource,
    private maps: MapsHooks,
  ) {
    super(root, platform, source, 'ew-maps', maps);
    this.refresh(0);
    this.begin();
    void maps.myMaps().then((list) => {
      if (this.gone) return;
      this.mine = list;
      this.refresh(this.list.index);
    });
  }

  /** Texts changed (language): everything is drawn again. */
  render(): void {
    if (!this.gone) this.refresh(this.list.index);
  }

  private entries(): Entry[] {
    if (this.source === 'demo') return Object.entries(DEMO_MAPS).map(([id, map]) => ({ kind: 'map', name: t(`maps.${id}`), map }));
    return [{ kind: 'new' }, ...this.mine.map((s): Entry => ({ kind: 'map', name: s.map.name || t('editor.untitled'), map: s.map, stored: s.id }))];
  }

  protected tabs() {
    return { tabs: (['mine', 'demo'] as const).map((id) => ({ id, label: t(id === 'demo' ? 'home.demoMaps' : 'home.myMaps') })), current: this.source };
  }

  protected pickTab(id: string): void {
    this.source = id === 'demo' ? 'demo' : 'mine';
    this.refresh(0);
  }

  protected title(): string {
    return esc(t('home.map'));
  }

  protected rows(): ListRow[] {
    return this.entries().map((e) =>
      e.kind === 'new'
        ? { html: `<span class="ew-name ew-action">${esc(t('home.newMap'))}</span>`, cmd: 'newMap' }
        : { html: `<span class="ew-name">${esc(e.name)}</span><span class="ew-count">${esc(t(`gamesShort.${e.map.rules.base}`))}</span>`, cls: 'mapcard' },
    );
  }

  protected preview(i: number, box: Box): string {
    const e = this.entries()[i];
    if (!e || e.kind === 'new') return `<p class="ew-ptext">${esc(t('home.newMapAbout'))}</p><p class="ew-ptext ew-dim">${esc(t('home.noMyMaps'))}</p>`;
    const m = e.map;
    const marks = [m.rules.custom ? t('home.customBadge') : '', m.fog ? t('home.fog') : ''].filter(Boolean);
    return mapPreviewHtml(m, { name: e.name, sub: t(`games.${m.rules.base}`), marks }, box, this.maps.armyColor);
  }

  protected open(i: number): void {
    const e = this.entries()[i];
    if (!e) return;
    this.maps.sound('ui:confirm');
    if (e.kind === 'new') return this.maps.edit(null);
    const { stored } = e;
    if (stored === undefined) return this.maps.edit(e.map);
    this.ask(
      {
        title: e.name,
        choices: [
          { id: 'edit', label: t('home.editMap'), primary: true },
          { id: 'delete', label: t('editor.delete') },
          { id: 'cancel', label: t('menu.cancel') },
        ],
      },
      (id) => {
        if (id === 'edit') this.maps.edit(e.map, stored);
        else if (id === 'delete') this.confirmDelete(stored, i);
      },
    );
  }

  private confirmDelete(id: string, index: number): void {
    this.ask(
      { title: t('editor.delete'), text: t('editor.confirmDelete'), choices: [{ id: 'no', label: t('menu.cancel') }, { id: 'yes', label: t('editor.delete') }] },
      (answer) => {
        if (answer !== 'yes') return;
        void this.maps
          .removeMap(id)
          .then(() => {
            if (this.gone) return;
            this.mine = this.mine.filter((s) => s.id !== id);
            this.refresh(index - 1);
          })
          .catch((err: unknown) => console.error('map not deleted', err));
      },
    );
  }

  protected back(): void {
    this.maps.back();
  }
}
