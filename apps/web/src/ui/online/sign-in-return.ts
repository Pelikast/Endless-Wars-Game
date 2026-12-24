/**
 * Where the community maps and Battles screens ask their player back after the sign-in window
 * (it opens on Options, which closes them): what was on view, and where each way out leads.
 */
import type { MapDef } from '@awm/engine';
import type { SignInReturn } from '../account.js';
import type { MapPage } from './map-page.js';
import type { Query } from './windows.js';

export type OnlineTab = 'maps' | 'mine';
export type BattlesTab = 'turn' | 'waiting' | 'finished';

/** The community maps screen as it was when signing in was asked. */
export interface OnlinePlace {
  tab: OnlineTab;
  query: Query;
  /** The window signing in was asked from: a map's page, or a publication from the editor. */
  open?: { kind: 'map'; page: MapPage } | { kind: 'publish'; map: MapDef; localId: string; id?: string };
}

/** `resume` opens the screen as it was; closing the window of a publication `leave`s, as closing the publish window does. */
export function onlineReturn(place: OnlinePlace, app: { resume(place: OnlinePlace): void; leave(): void }): SignInReturn {
  const again = () => app.resume(place);
  return { done: again, cancel: place.open?.kind === 'publish' ? () => app.leave() : again };
}

/** The Battles screen answers a waiting battle link once signed in; closing the window drops the link. */
export function battlesReturn(tab: BattlesTab, app: { resume(tab: BattlesTab): void; dropLink(): void }): SignInReturn {
  return {
    done: () => app.resume(tab),
    cancel: () => {
      app.dropLink();
      app.resume(tab);
    },
  };
}
