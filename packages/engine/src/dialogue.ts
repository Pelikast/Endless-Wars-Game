import type { CoDef } from './co.js';
import { shownHp } from './combat.js';
import { visibleTiles } from './fog.js';
import type { TerrainId, UnitTypeId } from './ids.js';
import { canUsePower } from './powers.js';
import type { Ruleset } from './rules.js';
import { tileAt, tileIndex, unitAt, unitById, type GameState, type MapDef } from './state.js';
import type { StructureType } from './structures.js';

/**
 * Mission dialogue: presentation only. The engine never reads it while playing (rules, replays
 * and ranked-run checks ignore it); these helpers only say which scenes are due at a moment.
 */
export interface MapDialogue {
  when: DialogueWhen;
  lines: DialogueLine[];
  /** Plays every time its moment comes (default: once per game). */
  repeat?: boolean;
  /** Read from the player's ROM: kept on the device, never published. */
  rom?: boolean;
  /** A story flag set once the scene is shown (Dual Strike's trigger flags). */
  flag?: number;
  /** Plays only once scenes setting all these flags were shown. */
  needs?: number[];
}

/**
 * The map without the dialogue read from the player's ROM (`rom`) and its guidance (`guide`, always
 * read from one), which never leave the device (publishing, cloud saves, save files).
 */
export function withoutRomDialogues(map: MapDef): MapDef {
  if (!map.dialogues?.some((d) => d.rom) && !map.guide) return map;
  const { dialogues, guide: _guide, ...rest } = map;
  const own = (dialogues ?? []).filter((d) => !d.rom);
  return own.length ? { ...rest, dialogues: own } : rest;
}

/**
 * - `start`: before the first turn (the mission briefing).
 * - `turn`: when that player's turn starts on that day (absent: any player / any day).
 * - `select`: when a player selects one of their units of that type (on that day).
 * - `build`: when a player deploys a unit (of that type) from a base, airport or port.
 * - `capture`: when one of a player's units starts capturing a property.
 * - `endTurn`: when a player chooses End while some of their units have not acted yet; with
 *   `orders`, only while one of these groups of tests all hold.
 * - `end`: when the game ends and `winner`'s team won (absent: whoever won).
 * State scenes, looked at when a turn starts and after each of a player's actions (`onTurn`: only
 * when the turn starts), `player` being whose turn it is:
 * - `meter`: player `of`'s CO Power Meter (absent: the player's) has some charge; with `full`
 *   true, a CO Power can be used; false, charged but not enough for it;
 * - `power`: player `of`'s CO Power (or Super CO Power) is on;
 * - `fuel`: all of the player's units are out of fuel; with `half`, one of them (of that type) has
 *   half its fuel or less;
 * - `hurt`: one of the player's units (of that type) has lost HP;
 * - `owns`: player `of` (with `team`, a player of `of`'s team) owns all these tiles (AW2 and Dual
 *   Strike: the intel found in a captured city);
 * - `allActed`: every one of the player's units has acted (Dual Strike's Jake's Trial: "tap the
 *   menu button");
 * - `noUnit`: player `of` has no unit of that type left (a Megatank or a Piperunner destroyed);
 * - `structures`: the number of standing structures of that kind (with `full`, at full HP) is no
 *   longer `count` (one of the Black Arc's cannons destroyed, or hit; a black crystal shattered);
 * - `sees`: a unit of that type stands on a tile in the player's sight (the first Oozium);
 * - after an action only: `meet`, the unit that acted stands next to a unit, one of them of each
 *   army (AW2's To the Rescue: Green Earth joins up with Orange Star); `orders`, one of these
 *   groups of order tests holds (AW2's Cleanup: every unit was given orders); `acted`, the unit
 *   that acted is of that type and has finished its orders (a Carrier); `moveEnd`, its move ended
 *   on a tile of that terrain that player `of` (with `team`, `of`'s team) owns (an airport or a
 *   Com Tower just captured).
 * - `cannon`: a Black Cannon or a Minicannon fires at a unit (AW2's event 0x2C, Dual Strike's 44,
 *   raised as a cannon's shot starts).
 * - `blast`: a Black Bomb explodes (Dual Strike's event 45).
 * - `satellite`: one of the battle satellite's moments (`SATELLITE_MOMENTS`).
 */
export type DialogueWhen =
  | { type: 'start' }
  | { type: 'turn'; day?: number; player?: number }
  | { type: 'select'; unit: UnitTypeId; day?: number; player?: number }
  | { type: 'build'; unit?: UnitTypeId; day?: number; player?: number }
  | { type: 'capture'; day?: number; player?: number }
  | { type: 'endTurn'; day?: number; player?: number; orders?: DialogueOrderTest[][] }
  | { type: 'meter'; full?: boolean; of?: number; day?: number; player?: number; onTurn?: boolean }
  | { type: 'power'; of?: number; day?: number; player?: number; onTurn?: boolean }
  | { type: 'fuel'; unit?: UnitTypeId; half?: boolean; day?: number; player?: number; onTurn?: boolean }
  | { type: 'hurt'; unit?: UnitTypeId; day?: number; player?: number; onTurn?: boolean }
  | { type: 'owns'; tiles: { x: number; y: number }[]; of: number; team?: boolean; day?: number; player?: number; onTurn?: boolean }
  | { type: 'allActed'; day?: number; player?: number; onTurn?: boolean }
  | { type: 'noUnit'; unit: UnitTypeId; of: number; day?: number; player?: number; onTurn?: boolean }
  | { type: 'structures'; kind: StructureType; count: number; full?: boolean; day?: number; player?: number; onTurn?: boolean }
  | { type: 'sees'; unit: UnitTypeId; day?: number; player?: number; onTurn?: boolean }
  | { type: 'acted'; unit: UnitTypeId; day?: number; player?: number }
  | { type: 'moveEnd'; terrain: TerrainId; of: number; team?: boolean; day?: number; player?: number }
  | { type: 'meet'; armies: [string, string]; day?: number; player?: number }
  | { type: 'orders'; orders: DialogueOrderTest[][]; day?: number; player?: number }
  | { type: 'cannon'; day?: number; player?: number }
  | { type: 'blast'; day?: number; player?: number }
  | { type: 'satellite'; is: SatelliteMoment; day?: number; player?: number }
  | { type: 'end'; winner?: number };

/**
 * The battle satellite's moments (Dual Strike's Black Onyx, satellite.ts), `player` being whose turn it
 * is: `charged`, its laser charged to 90 % or more (list 6, the client's charge); `fired`, the laser's
 * first shot, unless a `discharged` scene was shown (both groups set the game's flag 13); `discharged`, a missile dispersed a charge of 90 % or more before the laser ever fired;
 * `down`, its last HP taken; `seized`, its own team launched a silo (event 50: that team wins).
 */
export const SATELLITE_MOMENTS = ['charged', 'fired', 'discharged', 'down', 'seized'] as const;
export type SatelliteMoment = (typeof SATELLITE_MOMENTS)[number];

/**
 * The orders given so far in the game, by anyone, to units of a type: at least `count` (1 when
 * absent), or with `fewer`, fewer than that. AW2's tutorial End scenes test its script flags,
 * which its after-action list sets as units of a type are given orders (one more flag per order).
 */
export interface DialogueOrderTest {
  unit: UnitTypeId;
  count?: number;
  fewer?: boolean;
}

/** Moments looked at from the game state (`DialogueMoment` `state`). */
export const STATE_MOMENTS: readonly DialogueWhen['type'][] = ['meter', 'power', 'fuel', 'hurt', 'owns', 'meet', 'orders', 'allActed', 'noUnit', 'structures', 'sees', 'acted', 'moveEnd'];

export interface DialogueLine {
  /** Portrait: a CO id ("awds:rachel", "aw2:nell") or an army's soldier ("soldier:blackHole"). */
  face: string;
  /** 0 normal, 1 happy, 2 angry; AW1's Nell and Andy also 3 surprised, 4 worried. */
  mood?: number;
  /** Portrait on the right of the box (in the games: Black Hole speakers). */
  right?: boolean;
  /** "\n" breaks a line, "\f" starts a new page of the box. */
  text: string;
  /** The view moves to this tile before the line. */
  focus?: { x: number; y: number };
  /** Arrows pointing at these tiles while the line shows. */
  marks?: { x: number; y: number }[];
  /** Song started at this line: a Dual Strike sequence number, or AW1 / AW2's m4a number with `songOf`. */
  song?: number;
  songOf?: 'aw1' | 'aw2';
  /** Shown only when all of these hold. */
  if?: DialogueCond[];
}

/**
 * The COs a player has: `cos` with one CO tests the front CO (the tag partner with `tag`), with
 * two the pair in either order. `player` absent: the player whose turn it is.
 */
export interface DialogueCond {
  player?: number;
  cos: string[];
  tag?: boolean;
  not?: boolean;
}

export const DIALOGUE_LIMITS = { scenes: 300, lines: 400, text: 1200, marks: 16 } as const;

function coKey(co: CoDef | null | undefined): string {
  if (!co) return '';
  return co.id.includes(':') ? co.id : `${co.game}:${co.id}`;
}

function dialogueCondHolds(s: GameState, c: DialogueCond): boolean {
  const p = s.players[c.player ?? s.current];
  let ok = false;
  if (p) {
    const front = coKey(p.co);
    const back = coKey(p.tag?.co);
    if (c.cos.length >= 2) ok = (c.cos[0] === front && c.cos[1] === back) || (c.cos[1] === front && c.cos[0] === back);
    else ok = c.cos[0] === (c.tag ? back : front);
  }
  return c.not ? !ok : ok;
}

/** The lines of a scene shown in this game state (its CO conditions met). */
export function dialogueLines(s: GameState, d: MapDialogue): DialogueLine[] {
  return d.lines.filter((l) => !l.if || l.if.every((c) => dialogueCondHolds(s, c)));
}

export type DialogueMoment =
  | { type: 'start' }
  | { type: 'turn'; day: number; player: number }
  | { type: 'select'; unit: UnitTypeId; day: number; player: number }
  | { type: 'build'; unit: UnitTypeId; day: number; player: number }
  | { type: 'capture'; day: number; player: number }
  | { type: 'cannon'; day: number; player: number }
  | { type: 'blast'; day: number; player: number }
  | { type: 'satellite'; is: SatelliteMoment; day: number; player: number }
  /** `orders`: how many orders units of each type were given so far in the game. */
  | { type: 'endTurn'; day: number; player: number; orders: ReadonlyMap<UnitTypeId, number> }
  /**
   * A turn started (`turnStart`) or `player` acted (with `unit`, the unit that acted, and `to`, the
   * tile its move ended on): the state scenes are looked at; `orders` as at `endTurn` (absent: none given).
   */
  | { type: 'state'; day: number; player: number; turnStart: boolean; rules: Ruleset; unit?: number; to?: { x: number; y: number }; orders?: ReadonlyMap<UnitTypeId, number> }
  | { type: 'end'; winnerTeam: number | null };

function stateHolds(s: GameState, w: DialogueWhen, m: Extract<DialogueMoment, { type: 'state' }>): boolean {
  if (w.type === 'meter' || w.type === 'power') {
    const of = w.of ?? m.player;
    const p = s.players[of];
    if (!p) return false;
    if (w.type === 'power') return p.powerState !== 'none';
    const ready = canUsePower(s, m.rules, of, 'power');
    return w.full === true ? ready : w.full === false ? p.charge > 0 && !ready && p.powerState === 'none' : p.charge > 0;
  }
  if (w.type === 'owns') return w.tiles.every(({ x, y }) => x < s.width && y < s.height && ownedBy(s, tileAt(s, x, y).owner, w.of, w.team));
  if (w.type === 'noUnit') return !s.units.some((u) => u.owner === w.of && u.type === w.unit);
  if (w.type === 'structures') return s.structures.filter((st) => st.type === w.kind && !st.destroyed && (!w.full || st.hp >= st.maxHp)).length !== w.count;
  if (w.type === 'sees') return sees(s, m, w.unit);
  if (w.type === 'allActed') return s.units.every((u) => u.owner !== m.player || u.carriedBy !== null || u.done);
  if (w.type === 'meet' || w.type === 'orders' || w.type === 'acted' || w.type === 'moveEnd') return !m.turnStart && actionHolds(s, w, m);
  const units = s.units.filter((u) => u.owner === m.player);
  if (w.type === 'fuel' && w.half) return units.some((u) => (!w.unit || u.type === w.unit) && u.fuel <= (m.rules.units[u.type]?.fuel ?? 0) / 2);
  if (w.type === 'fuel') return units.length > 0 && units.every((u) => u.fuel <= 0);
  if (w.type === 'hurt') return units.some((u) => (!w.unit || u.type === w.unit) && shownHp(u.hp) < 10);
  return false;
}

/** The moments looked at after an action only: they test the unit that acted or where it went. */
function actionHolds(s: GameState, w: Extract<DialogueWhen, { type: 'meet' | 'orders' | 'acted' | 'moveEnd' }>, m: Extract<DialogueMoment, { type: 'state' }>): boolean {
  if (w.type === 'meet') return m.unit !== undefined && meets(s, m.unit, w.armies);
  if (w.type === 'orders') return w.orders.some((group) => group.every((o) => ordersHold(o, m.orders ?? new Map())));
  if (w.type === 'acted') {
    const u = m.unit === undefined ? undefined : unitById(s, m.unit);
    return !!u && u.type === w.unit && u.done;
  }
  const tile = m.to && m.to.x < s.width && m.to.y < s.height ? tileAt(s, m.to.x, m.to.y) : null;
  return !!tile && tile.terrain === w.terrain && ownedBy(s, tile.owner, w.of, w.team);
}

/** `owner` is player `of` or, with `team`, a player of `of`'s team. */
function ownedBy(s: GameState, owner: number | null, of: number, team?: boolean): boolean {
  if (owner === null) return false;
  return team ? s.players[owner]?.team === s.players[of]?.team : owner === of;
}

/** A unit of that type stands on a tile the player's team sees (Dual Strike: an Oozium in sight). */
function sees(s: GameState, m: Extract<DialogueMoment, { type: 'state' }>, type: UnitTypeId): boolean {
  const team = s.players[m.player]?.team;
  if (team === undefined) return false;
  const vis = visibleTiles(s, m.rules, team);
  return s.units.some((u) => u.type === type && u.carriedBy === null && vis[tileIndex(s, u.x, u.y)] === 1);
}

/** The unit `id` stands next to a unit (aboard nothing) of the other army of the pair `armies`. */
function meets(s: GameState, id: number, armies: [string, string]): boolean {
  const u = unitById(s, id);
  const army = u && s.players[u.owner]?.army;
  const other = army === armies[0] ? armies[1] : army === armies[1] ? armies[0] : null;
  if (!u || u.carriedBy !== null || other === null) return false;
  return ([[0, -1], [0, 1], [-1, 0], [1, 0]] as const).some(([dx, dy]) => {
    const n = unitAt(s, u.x + dx, u.y + dy);
    return !!n && s.players[n.owner]?.army === other;
  });
}

function ordersHold(o: DialogueOrderTest, orders: ReadonlyMap<UnitTypeId, number>): boolean {
  const given = (orders.get(o.unit) ?? 0) >= (o.count ?? 1);
  return o.fewer ? !given : given;
}

/**
 * Indices of the map's scenes due at a moment, in order, skipping those in `played` that do not
 * repeat and those whose story flags (`needs`) no scene shown so far set (the caller adds the ones it shows).
 */
export function dueDialogues(map: MapDef, s: GameState, m: DialogueMoment, played: ReadonlySet<number> = new Set()): number[] {
  const out: number[] = [];
  const scenes = map.dialogues ?? [];
  const flags = new Set([...played].map((i) => scenes[i]?.flag));
  const shown = (is: SatelliteMoment) => [...played].some((i) => scenes[i]?.when.type === 'satellite' && scenes[i]?.when.is === is);
  scenes.forEach((d, i) => {
    if (played.has(i) && !d.repeat) return;
    if (d.needs && !d.needs.every((f) => flags.has(f))) return;
    const w = d.when;
    if (w.type === 'satellite' && w.is === 'fired' && shown('discharged')) return;
    let hit = false;
    if (w.type === 'start') hit = m.type === 'start';
    else if (STATE_MOMENTS.includes(w.type) && w.type !== 'end') {
      hit =
        m.type === 'state' &&
        (m.turnStart || !('onTurn' in w && w.onTurn)) &&
        (w.day === undefined || w.day === m.day) &&
        (w.player === undefined || w.player === m.player) &&
        stateHolds(s, w, m);
    } else if (w.type !== 'end' && m.type === w.type && 'day' in m) {
      const unit = 'unit' in w ? w.unit : undefined;
      hit = (w.day === undefined || w.day === m.day) && (w.player === undefined || w.player === m.player) && (unit === undefined || ('unit' in m && unit === m.unit));
      if (w.type === 'satellite' && m.type === 'satellite') hit &&= w.is === m.is;
      if (w.type === 'endTurn' && w.orders && m.type === 'endTurn') hit &&= w.orders.some((group) => group.every((o) => ordersHold(o, m.orders)));
    } else if (w.type === 'end' && m.type === 'end') {
      hit = w.winner === undefined || (m.winnerTeam !== null && s.players[w.winner]?.team === m.winnerTeam);
    }
    if (hit && dialogueLines(s, d).length) out.push(i);
  });
  return out;
}
