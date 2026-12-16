import { isInt, tileOf } from './check.js';
import { DIALOGUE_LIMITS, SATELLITE_MOMENTS, type DialogueLine, type DialogueOrderTest, type DialogueWhen, type MapDialogue, type SatelliteMoment } from './dialogue.js';
import { ARMIES, TERRAINS, UNIT_TYPES, type Army, type TerrainId, type UnitTypeId } from './ids.js';
import { STRUCTURE_TYPES, type StructureType } from './structures.js';

/** The map file reader's part for mission dialogue (`MapDef.dialogues`): every field checked, a malformed scene left out. */

/** An End scene's groups of order tests (`DialogueOrderTest`), or undefined when there are none worth keeping. */
function cleanOrderTests(v: unknown): DialogueOrderTest[][] | undefined {
  if (!Array.isArray(v)) return undefined;
  const groups = v.slice(0, DIALOGUE_LIMITS.marks).flatMap((g: unknown) => {
    if (!Array.isArray(g)) return [];
    const tests = g.slice(0, DIALOGUE_LIMITS.marks).flatMap((t: unknown) => {
      const o = t as Partial<DialogueOrderTest> | null;
      if (!o || !UNIT_TYPES.includes(o.unit as UnitTypeId)) return [];
      return [{ unit: o.unit as UnitTypeId, ...(isInt(o.count, 2, 99) ? { count: o.count } : {}), ...(o.fewer === true ? { fewer: true } : {}) }];
    });
    return tests.length ? [tests] : [];
  });
  return groups.length ? groups : undefined;
}

/**
 * The moments read from the games' trigger lists (a tile owned, two armies meeting, orders given, a
 * unit type gone, structures lost, a unit in sight, a move's end, a cannon firing, a Black Bomb
 * exploding, the battle satellite's moments); null when malformed.
 */
function cleanListWhen(wh: Record<string, unknown>, nPlayers: number, w: number, h: number): DialogueWhen | null {
  const at = { ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...(isInt(wh.player, 0, nPlayers - 1) ? { player: wh.player } : {}) };
  const state = { ...at, ...(wh.onTurn === true ? { onTurn: true } : {}) };
  const team = wh.team === true ? { team: true } : {};
  const unit = UNIT_TYPES.includes(wh.unit as UnitTypeId) ? (wh.unit as UnitTypeId) : null;
  const of = isInt(wh.of, 0, nPlayers - 1) ? wh.of : null;
  switch (wh.type) {
    case 'cannon':
    case 'blast':
      return { type: wh.type, ...at };
    case 'satellite':
      return SATELLITE_MOMENTS.includes(wh.is as SatelliteMoment) ? { type: 'satellite', is: wh.is as SatelliteMoment, ...at } : null;
    case 'allActed':
      return { type: 'allActed', ...state };
    case 'acted':
      return unit ? { type: 'acted', unit, ...at } : null;
    case 'sees':
      return unit ? { type: 'sees', unit, ...state } : null;
    case 'noUnit':
      return unit && of !== null ? { type: 'noUnit', unit, of, ...state } : null;
    case 'structures':
      if (!STRUCTURE_TYPES.includes(wh.kind as StructureType) || !isInt(wh.count, 0, 99)) return null;
      return { type: 'structures', kind: wh.kind as StructureType, count: wh.count, ...(wh.full === true ? { full: true } : {}), ...state };
    case 'moveEnd':
      return TERRAINS.includes(wh.terrain as TerrainId) && of !== null ? { type: 'moveEnd', terrain: wh.terrain as TerrainId, of, ...team, ...at } : null;
    case 'orders': {
      const orders = cleanOrderTests(wh.orders);
      return orders ? { type: 'orders', orders, ...at } : null;
    }
    case 'meet': {
      const [a, b] = Array.isArray(wh.armies) ? wh.armies : [];
      const army = (v: unknown): v is string => ARMIES.includes(v as Army);
      return army(a) && army(b) ? { type: 'meet', armies: [a, b], ...at } : null;
    }
    case 'owns': {
      if (!Array.isArray(wh.tiles) || of === null) return null;
      // A tile off the map leaves the scene out: fewer tiles would be another test.
      const tiles = wh.tiles.slice(0, DIALOGUE_LIMITS.marks).map((t) => tileOf(t, w, h));
      return tiles.length && tiles.every((t) => t !== null) ? { type: 'owns', tiles, of, ...team, ...state } : null;
    }
    default:
      return null;
  }
}

/** Story flags: one byte each, at most `DIALOGUE_LIMITS.marks` of them. */
function storyFlags(r: Partial<MapDialogue>): Pick<MapDialogue, 'flag' | 'needs'> {
  const needs = Array.isArray(r.needs) ? r.needs.slice(0, DIALOGUE_LIMITS.marks).filter((f) => isInt(f, 0, 255)) : [];
  return { ...(isInt(r.flag, 0, 255) ? { flag: r.flag } : {}), ...(needs.length ? { needs } : {}) };
}

export function cleanDialogue(d: unknown, nPlayers: number, w: number, h: number): MapDialogue | null {
  const r = d as Partial<MapDialogue> | null;
  const wh = r?.when as Record<string, unknown> | undefined;
  if (!r || !wh || !Array.isArray(r.lines)) return null;
  const pl = (v: unknown) => (isInt(v, 0, nPlayers - 1) ? { player: v } : {});
  let when: DialogueWhen;
  if (wh.type === 'start') when = { type: 'start' };
  else if (wh.type === 'turn') when = { type: 'turn', ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player) };
  else if (wh.type === 'select' && UNIT_TYPES.includes(wh.unit as UnitTypeId)) when = { type: 'select', unit: wh.unit as UnitTypeId, ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player) };
  else if (wh.type === 'build') {
    const unit = UNIT_TYPES.includes(wh.unit as UnitTypeId) ? { unit: wh.unit as UnitTypeId } : {};
    when = { type: 'build', ...unit, ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player) };
  } else if (wh.type === 'capture') when = { type: wh.type, ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player) };
  else if (wh.type === 'endTurn') {
    const orders = cleanOrderTests(wh.orders);
    when = { type: 'endTurn', ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player), ...(orders ? { orders } : {}) };
  }
  else if (wh.type === 'meter' || wh.type === 'power' || wh.type === 'fuel' || wh.type === 'hurt') {
    const at = { ...(isInt(wh.day, 1, 999) ? { day: wh.day } : {}), ...pl(wh.player), ...(wh.onTurn === true ? { onTurn: true } : {}) };
    const of = isInt(wh.of, 0, nPlayers - 1) ? { of: wh.of } : {};
    if (wh.type === 'meter') when = { type: 'meter', ...(typeof wh.full === 'boolean' ? { full: wh.full } : {}), ...of, ...at };
    else if (wh.type === 'power') when = { type: 'power', ...of, ...at };
    else if (wh.type === 'hurt') when = { type: 'hurt', ...(UNIT_TYPES.includes(wh.unit as UnitTypeId) ? { unit: wh.unit as UnitTypeId } : {}), ...at };
    else when = { type: 'fuel', ...(UNIT_TYPES.includes(wh.unit as UnitTypeId) ? { unit: wh.unit as UnitTypeId } : {}), ...(wh.half === true ? { half: true } : {}), ...at };
  }
  else if (wh.type === 'end') when = { type: 'end', ...(isInt(wh.winner, 0, nPlayers - 1) ? { winner: wh.winner } : {}) };
  else {
    const read = cleanListWhen(wh, nPlayers, w, h);
    if (!read) return null;
    when = read;
  }
  const lines: DialogueLine[] = [];
  for (const l of r.lines.slice(0, DIALOGUE_LIMITS.lines)) {
    if (!l || typeof l.face !== 'string' || typeof l.text !== 'string') continue;
    const focus = l.focus && tileOf(l.focus, w, h);
    const marks = Array.isArray(l.marks) ? l.marks.slice(0, DIALOGUE_LIMITS.marks).map((t) => tileOf(t, w, h)).filter((t) => t !== null) : [];
    const conds = Array.isArray(l.if)
      ? l.if
          .filter((c) => c && Array.isArray(c.cos) && c.cos.length >= 1 && c.cos.length <= 2 && c.cos.every((k) => typeof k === 'string'))
          .map((c) => ({ ...pl(c.player), cos: c.cos.map((k) => k.slice(0, 40)), ...(c.tag === true ? { tag: true } : {}), ...(c.not === true ? { not: true } : {}) }))
      : [];
    lines.push({
      face: l.face.slice(0, 40),
      ...(isInt(l.mood, 0, 4) && l.mood ? { mood: l.mood } : {}),
      ...(l.right === true ? { right: true } : {}),
      text: l.text.slice(0, DIALOGUE_LIMITS.text),
      ...(focus ? { focus } : {}),
      ...(marks.length ? { marks } : {}),
      ...(isInt(l.song, 0, 9999) ? { song: l.song } : {}),
      ...(isInt(l.song, 0, 9999) && (l.songOf === 'aw1' || l.songOf === 'aw2') ? { songOf: l.songOf } : {}),
      ...(conds.length ? { if: conds } : {}),
    });
  }
  if (!lines.length) return null;
  return { when, lines, ...(r.repeat === true ? { repeat: true } : {}), ...(r.rom === true ? { rom: true } : {}), ...storyFlags(r) };
}
