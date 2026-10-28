import type { MapDef } from '@awm/engine';
import { t } from '../i18n/index.js';
import { DEMO_MAPS } from '../maps/index.js';
import type { SavedMap } from '../editor/store.js';
import { esc, focusNav } from './dom.js';
import { thumbnailHtml } from '../render/thumbnail.js';
import { consoleStyle } from './console.js';
import { pageHtml } from './page.js';

interface HomeHooks {
  /** Opens the editor on a copy of a map (null: a new map); `id` keeps saving to that stored map. */
  edit(map: MapDef | null, id?: string): void;
  myMaps(): Promise<SavedMap[]>;
  removeMap(id: string): Promise<void>;
  /** Back to the main menu. */
  back(): void;
}

const badgesHtml = (m: MapDef) =>
  [m.rules.custom ? `<span class="badge custom">${esc(t('home.customBadge'))}</span>` : '', m.fog ? `<span class="badge">${esc(t('home.fog'))}</span>` : ''].join('');

/**
 * The editor's page of the main menu: a new map, the maps made on this
 * device (edit, delete) and the demo maps to start from. (The campaign and
 * free battle have their console screens in `ui/setup/`.)
 */
export class HomeScreen {
  private mapId = 'island';
  private map: MapDef = DEMO_MAPS.island;
  /** Maps made in the editor on this device. */
  private myMaps: SavedMap[] = [];
  /** Destroyed: late answers (maps) must not draw over the next screen. */
  private closed = false;

  constructor(
    private root: HTMLElement,
    private hooks: HomeHooks,
  ) {
    root.addEventListener('click', this.onClick);
    void hooks.myMaps().then((list) => {
      this.myMaps = list;
      this.render();
    });
  }

  destroy(): void {
    this.closed = true;
    this.root.removeEventListener('click', this.onClick);
    this.root.innerHTML = '';
  }

  private pick(id: string, map: MapDef): void {
    this.mapId = id;
    this.map = map;
  }

  private myMapsHtml(): string {
    const cards = this.myMaps
      .map((s) => {
        const m = s.map;
        return `<button class="mapcard${this.mapId === `my:${s.id}` ? ' on' : ''}" data-cmd="myMap" data-id="${esc(s.id)}">${thumbnailHtml(m)}
          <b>${esc(m.name || t('editor.untitled'))}</b><span>${esc(t('home.size', { w: m.width, h: m.height }))} · ${esc(t(`gamesShort.${m.rules.base}`))}</span>${badgesHtml(m)}</button>`;
      })
      .join('');
    return `<h2>${esc(t('home.myMaps'))}</h2>
      <div class="row"><button data-cmd="newMap">${esc(t('home.newMap'))}</button>${this.mapId.startsWith('my:') ? `<button data-cmd="deleteMyMap">${esc(t('editor.delete'))}</button>` : ''}</div>
      ${cards ? `<div class="maps">${cards}</div>` : `<p class="hint">${esc(t('home.noMyMaps'))}</p>`}`;
  }

  render(): void {
    if (this.closed) return;
    const maps = Object.entries(DEMO_MAPS)
      .map(
        ([id, m]) => `<button class="mapcard${id === this.mapId ? ' on' : ''}" data-cmd="map" data-id="${id}">${thumbnailHtml(m)}
          <b>${esc(t(`maps.${id}`))}</b><span>${esc(t('home.size', { w: m.width, h: m.height }))} · ${esc(t(`gamesShort.${m.rules.base}`))}</span>${badgesHtml(m)}</button>`,
      )
      .join('');
    const body = `${this.myMapsHtml()}<h2>${esc(t('home.demoMaps'))}</h2><div class="maps">${maps}</div>
      <div class="row end"><button class="primary" data-cmd="editMap">${esc(t('home.editMap'))}</button></div>`;
    this.root.innerHTML = `<div class="ew ew-page home" style="${consoleStyle()}">${pageHtml(t('mainMenu.entries.editor'), `<div class="inner">${body}</div>`, ['move', 'ok', 'back'])}</div>`;
  }

  /** Keyboard / gamepad on the page: arrows move the focus, B / Escape goes back to the menu. */
  key(key: string): boolean {
    return focusNav(this.root, key, () => this.hooks.back()) || true;
  }

  private onClick = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-cmd]');
    if (!el) return;
    switch (el.dataset.cmd) {
      case 'map': {
        const map = DEMO_MAPS[el.dataset.id ?? ''];
        if (map) this.pick(el.dataset.id ?? '', map);
        break;
      }
      case 'myMap': {
        const saved = this.myMaps.find((s) => s.id === el.dataset.id);
        if (saved) this.pick(`my:${saved.id}`, saved.map);
        break;
      }
      case 'newMap':
        this.hooks.edit(null);
        return;
      case 'editMap':
        this.hooks.edit(this.map, this.mapId.startsWith('my:') ? this.mapId.slice(3) : undefined);
        return;
      case 'deleteMyMap': {
        const id = this.mapId.slice(3);
        if (!confirm(t('editor.confirmDelete'))) return;
        void this.hooks
          .removeMap(id)
          .then(() => {
            this.myMaps = this.myMaps.filter((s) => s.id !== id);
            this.pick('island', DEMO_MAPS.island);
            this.render();
          })
          .catch((err: unknown) => console.error('map not deleted', err));
        return;
      }
      case 'back':
        this.hooks.back();
        return;
      default:
        return;
    }
    const focusId = el.dataset.id ?? el.dataset.cmd;
    this.render();
    // Ids come from the player's maps: escaped for the selector.
    this.root.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId ?? '')}"]`)?.focus();
  };
}
