import type { Action, Facing, GameEvent, GameState, Unit } from '@awm/engine';
import type { Tile } from '@awm/ai';
import type { Sight } from './blasts.js';

/** A unit hit by a shot: where it stands and the HP it has left. */
export interface ShotHit {
  tile: Tile;
  hp: number;
}

/** What fires at the map during an action, in the order it shows. */
export type Shot =
  /** A silo's missile: the launch from the silo (null when out of sight, or for Rachel's missiles, which only fall), the fall on the target (null when out of sight). */
  | { kind: 'silo'; from: Tile | null; to: Tile | null; hits: ShotHit[] }
  /** A Black Bomb going off where it stands. */
  | { kind: 'bomb'; at: Tile; hits: ShotHit[] }
  /** A cannon's shot: its top-left tile, which way it faces, the unit it hits. */
  | { kind: 'cannon'; type: 'blackCannon' | 'minicannon'; at: Tile; facing: Facing; target: Tile; hits: ShotHit[] }
  /** The volcano's rocks on the tiles of the day's list. */
  | { kind: 'volcano'; at: Tile; tiles: Tile[]; hits: ShotHit[] }
  /** The laser's and the Deathray's beams (AW2's, which Dual Strike has not): every tile hit at once. */
  | { kind: 'beam'; at: Tile; tiles: Tile[]; hits: ShotHit[] }
  /** Von Bolt's bolt (Ex Machina) on the centre of the diamond it strikes. */
  | { kind: 'bolt'; at: Tile; hits: ShotHit[] }
  /** Sturm's meteor on the centre of the diamond it strikes. */
  | { kind: 'meteor'; at: Tile; hits: ShotHit[] };

/** Tiles a silo's missile and a Black Bomb reach (`Map_AddTileOffset` lists 1 and 3: diamonds). */
const SILO_RANGE = 2;
const BOMB_RANGE = 3;

/**
 * The shots an action shows on the map (Dual Strike's `SiloMissile*`, `BlackBombBlast_*`,
 * `MapObjectFireTask_*`): the action's own launch or explosion, then the scripted missiles (`strike`
 * events), the battle satellite's laser (`laser`) and the structures that fired (`structureFired` events). `s` is the state after the action; `before` the units before it.
 * Only what the viewer can see: the viewer's own units, or a tile in sight.
 */
export function mapShots(action: Action | undefined, events: readonly GameEvent[], s: GameState, before: ReadonlyMap<number, Unit>, sight: Sight): Shot[] {
  const shots: Shot[] = [];
  const seen = ([x, y]: Tile) => !!sight.vis[y * s.width + x];
  const own = (owner: number) => s.players[owner]?.team === sight.team;
  // Units in reach of a blast that lost HP (`Unit_DamageAtTile`), as the game pops their HP.
  const blastHits = (centre: Tile, range: number): ShotHit[] => {
    const hits: ShotHit[] = [];
    for (const u of s.units) {
      const was = before.get(u.id);
      if (!was || u.carriedBy !== null || u.hp >= was.hp) continue;
      if (Math.abs(u.x - centre[0]) + Math.abs(u.y - centre[1]) > range) continue;
      if (own(u.owner) || seen([u.x, u.y])) hits.push({ tile: [u.x, u.y], hp: u.hp });
    }
    return hits;
  };
  if (action?.type === 'move' && (action.then.type === 'launch' || action.then.type === 'explode')) {
    const u = before.get(action.unit);
    const at: Tile | undefined = action.path.at(-1) ?? (u ? [u.x, u.y] : undefined);
    if (u && at) {
      const visible = own(u.owner) || seen(at);
      if (action.then.type === 'launch' && s.satellite) {
        // A battle satellite's map: the missile flies up to it (engine satellite.ts), no tile is hit.
        if (visible) shots.push({ kind: 'silo', from: at, to: null, hits: [] });
      } else if (action.then.type === 'launch') {
        const to: Tile = [action.then.x, action.then.y];
        const hits = blastHits(to, SILO_RANGE);
        // The fall shows when the target tile is in sight, or one of the viewer's own units is hit there.
        const toSeen = own(u.owner) || seen(to) || hits.length > 0;
        if (visible || toSeen) shots.push({ kind: 'silo', from: visible ? at : null, to: toSeen ? to : null, hits });
      } else if (visible) shots.push({ kind: 'bomb', at, hits: blastHits(at, BOMB_RANGE) });
    }
  }
  // The units an event says it hit, where the viewer sees them.
  const hitsOf = (list: readonly { unit: number; hp: number }[]): ShotHit[] => {
    const hits: ShotHit[] = [];
    for (const h of list) {
      const u = s.units.find((x) => x.id === h.unit);
      if (u && (own(u.owner) || seen([u.x, u.y]))) hits.push({ tile: [u.x, u.y], hp: h.hp });
    }
    return hits;
  };
  for (const e of events) {
    if (e.type === 'strike' || e.type === 'laser') {
      // A scripted missile (Victory or Death!'s Black Arc) and the satellite's laser only fall, like Rachel's.
      const at = e.type === 'strike' ? e : e.at;
      if (!at) continue;
      const to: Tile = [at.x, at.y];
      const hits = hitsOf(e.hits);
      if (seen(to) || hits.length) shots.push({ kind: 'silo', from: null, to, hits });
      continue;
    }
    if (e.type !== 'structureFired') continue;
    const st = s.structures.find((o) => o.id === e.structure);
    if (!st) continue;
    const at: Tile = [st.x, st.y];
    const hits = hitsOf(e.hits);
    const core: Tile = [st.x + Math.floor(st.width / 2), st.y + st.height - 1];
    if (st.type === 'minicannon' || st.type === 'blackCannon') {
      const target = hits[0];
      if (target) shots.push({ kind: 'cannon', type: st.type, at, facing: st.facing, target: target.tile, hits: [target] });
    } else if (!seen(core) && !hits.length) continue;
    else if (st.type === 'volcano') shots.push({ kind: 'volcano', at, tiles: e.tiles.filter(seen), hits });
    else shots.push({ kind: 'beam', at, tiles: e.tiles.filter(seen), hits });
  }
  return shots;
}
