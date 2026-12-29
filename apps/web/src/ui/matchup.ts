/** Who fights whom, drawn as one row (pure): the player's commanders, the minimap, the others'. */
import { t } from '../i18n/index.js';
import { armyName, coName } from '../names.js';
import { esc, hex } from './dom.js';

/** A CO's portrait as an image address (from the player's ROM), mirrored for the right side; null without one. */
export type Portrait = (co: string, right: boolean) => string | null;

/** One face of a side: a commander (null: an army without a CO) and the army whose colour frames it. */
export interface Fighter {
  co: string | null;
  army: string;
}

/** The two sides: the first army's team, then everyone else. */
export type Sides = readonly [readonly Fighter[], readonly Fighter[]];

export function matchupSides(players: readonly { army: string; team?: number; co?: string | null; tagCo?: string | null }[]): Sides {
  // An army without a team is its own one, as the engine reads it (`createGame`).
  const teams = players.map((p, i) => p.team ?? i);
  const side = (own: boolean) =>
    players
      .filter((_, i) => (teams[i] === teams[0]) === own)
      .flatMap((p): Fighter[] => [{ co: p.co ?? null, army: p.army }, ...(p.tagCo ? [{ co: p.tagCo, army: p.army }] : [])]);
  return [side(true), side(false)];
}

/** A portrait of the ROMs is 48 art pixels square. */
const ART = 48;
/** What a face's two frames (army, then ink) add around it, in logical pixels. */
const FRAME = 4;

/**
 * The largest size up to `target` logical pixels at which one art pixel covers a whole number of device
 * pixels (`scale`: device pixels per logical pixel), so that the portrait stays sharp; `target` itself
 * when even one device pixel is too much, and the portrait is then cut.
 */
export function faceSize(target: number, scale: number): number {
  const n = Math.floor((target * scale) / ART);
  return n >= 1 ? (ART * n) / scale : target;
}

interface SideLayout {
  face: number;
  columns: number;
  /** Footprint of the side's faces, frames included. */
  width: number;
  height: number;
}

export interface MatchupLayout {
  sides: readonly [SideLayout, SideLayout];
  scale: number;
}

/**
 * One face a side is large; several share two columns of smaller ones. `target`: the large face at
 * most; `room`: the height the row may take.
 */
export function matchupLayout(sides: Sides, size: { target: number; room: number }, scale: number): MatchupLayout {
  const layout = (n: number): SideLayout => {
    const columns = n > 1 ? 2 : 1;
    const rows = Math.max(1, Math.ceil(n / columns));
    const most = n > 1 ? size.target / 2 : size.target;
    const face = faceSize(Math.max(8, Math.floor(Math.min(most, size.room / rows - FRAME))), scale);
    return { face, columns, width: columns * (face + FRAME), height: rows * (face + FRAME) };
  };
  return { sides: [layout(sides[0].length), layout(sides[1].length)], scale };
}

/** The room a `width` leaves the minimap between the two sides, which are as wide as the wider one. */
export const miniRoom = (l: MatchupLayout, width: number) => width - 2 * Math.max(l.sides[0].width, l.sides[1].width) - FRAME;

interface MatchupLook {
  portrait: Portrait;
  armyColor(army: string): number;
}

/** A fighter's name: the CO's, else the army's "no CO". */
export const fighterName = (f: Fighter) => (f.co ? coName(f.co) : t('home.noCo'));

function faceHtml(f: Fighter, right: boolean, face: number, scale: number, look: MatchupLook): string {
  const url = f.co ? look.portrait(f.co, right) : null;
  const name = fighterName(f);
  // Larger than its box only when the portrait has to be cut (`faceSize`).
  const art = Math.max(face, ART / scale);
  const inner = url ? `<img src="${esc(url)}" alt="${esc(name)}">` : `<span role="img" aria-label="${esc(name)}">${esc((f.co ? name : armyName(f.army)).slice(0, 1))}</span>`;
  return `<span class="ew-face" style="--army:${hex(look.armyColor(f.army))};--face:${face};--art:${art}">${inner}</span>`;
}

/** The row: `mini` is the minimap (html), drawn by the screen for the room `miniRoom` leaves. */
export function matchupHtml(sides: Sides, l: MatchupLayout, mini: string, look: MatchupLook): string {
  const side = (i: 0 | 1) => {
    const { face, columns } = l.sides[i];
    return `<div class="ew-faces" style="--cols:${columns}">${sides[i].map((f) => faceHtml(f, i === 1, face, l.scale, look)).join('')}</div>`;
  };
  return `<div class="ew-matchup">${side(0)}<div class="ew-mini">${mini}</div>${side(1)}</div>`;
}
