import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset, type MapDef } from '@awm/engine';
import { actionMoments, DialogueDirector, dialoguePages, endTurnMoment, unbrokenPage } from '../src/game/dialogues.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session } from '../src/game/session.js';
import { facePicture } from '../src/ui/dialogue-box.js';

const w = 4;
const tiles: MapDef['tiles'] = Array.from({ length: w * w }, () => ({ terrain: 'plain' }));
tiles[0] = { terrain: 'hq', owner: 0 };
tiles[w * w - 1] = { terrain: 'hq', owner: 1 };
const map: MapDef = {
  formatVersion: 1,
  name: 'talk',
  width: w,
  height: w,
  tiles,
  units: [{ type: 'infantry', owner: 0, x: 1, y: 1 }, { type: 'infantry', owner: 1, x: 2, y: 2 }],
  players: [{ army: 'orangeStar', co: 'awds:jake' }, { army: 'blackHole', co: 'awds:koal' }],
  rules: { base: 'awds' },
  dialogues: [
    { when: { type: 'start' }, lines: [{ face: 'awds:jake', text: 'A' }, { face: 'awds:rachel', text: 'B\fC' }] },
    { when: { type: 'turn', day: 1, player: 0 }, lines: [{ face: 'awds:max', text: 'D', if: [{ player: 0, cos: ['awds:max'] }] }, { face: 'awds:jake', text: 'E' }] },
    { when: { type: 'turn', day: 2, player: 0 }, lines: [{ face: 'awds:jake', text: 'F' }] },
  ],
};
const s = createGame(map, resolveRuleset(map.rules, GAME_RULES), 1);

describe('dialogue director', () => {
  it('queues a CO power quote unless dialogue is off', () => {
    const on = new DialogueDirector(map);
    on.say([{ face: 'awds:andy', text: 'Pass me my wrench!' }]);
    expect(on.line?.text).toBe('Pass me my wrench!');
    expect(on.next()).toBe(false);
    const off = new DialogueDirector(map, () => false);
    off.say([{ face: 'awds:andy', text: 'Hi' }]);
    expect(off.active).toBe(false);
  });

  it('queues the scenes of each moment and shows them line by line', () => {
    const d = new DialogueDirector(map);
    expect(d.moment(s, { type: 'start' })).toBe(true);
    expect(d.moment(s, { type: 'turn', day: 1, player: 0 })).toBe(true);
    const seen: string[] = [];
    while (d.line) {
      seen.push(d.line.text);
      d.next();
    }
    expect(seen).toEqual(['A', 'B\fC', 'E']);
    expect(d.moment(s, { type: 'start' })).toBe(false);
    d.moment(s, { type: 'turn', day: 2, player: 0 });
    expect(d.skip()).toBe(false);
  });

  it('passes a scene with no line to show as seen, without holding the game', () => {
    const only: MapDef = { ...map, dialogues: [{ when: { type: 'start' }, lines: [{ face: 'awds:max', text: 'D', if: [{ player: 0, cos: ['awds:max'] }] }] }] };
    const d = new DialogueDirector(only);
    expect(d.moment(s, { type: 'start' })).toBe(false);
    expect(d.active).toBe(false);
    expect(d.moment(s, { type: 'start' })).toBe(false);
  });

  it('takes back the scenes of an action taken back, and only those', () => {
    const d = new DialogueDirector(map);
    d.moment(s, { type: 'start' });
    d.checkpoint();
    expect(d.moment(s, { type: 'turn', day: 1, player: 0 })).toBe(true);
    d.say([{ face: 'awds:jake', text: 'quote' }]);
    d.rollback();
    // The briefing queued before the action still shows; the action's scene and quote are gone and due again.
    expect(d.line?.text).toBe('A');
    d.skip();
    expect(d.active).toBe(false);
    expect(d.moment(s, { type: 'start' })).toBe(false);
    expect(d.moment(s, { type: 'turn', day: 1, player: 0 })).toBe(true);
  });

  it('does not show again what a game taken up again has shown', () => {
    const d = new DialogueDirector(map);
    d.resume({ ...s, day: 1, current: 1 });
    expect(d.moment(s, { type: 'start' })).toBe(false);
    expect(d.moment(s, { type: 'turn', day: 1, player: 0 })).toBe(false);
    expect(d.moment(s, { type: 'turn', day: 2, player: 0 })).toBe(true);
  });

  it('does not show again, in a game taken up again, the scenes it kept as seen (selection, capture, build, End, state)', () => {
    const once: MapDef = {
      ...map,
      dialogues: [
        ...(map.dialogues ?? []),
        { when: { type: 'select', unit: 'infantry' }, lines: [{ face: 'awds:jake', text: 'select' }] },
        { when: { type: 'capture' }, lines: [{ face: 'awds:jake', text: 'capture' }] },
        { when: { type: 'build' }, lines: [{ face: 'awds:jake', text: 'build' }] },
        { when: { type: 'endTurn' }, lines: [{ face: 'awds:jake', text: 'end' }] },
        { when: { type: 'hurt' }, lines: [{ face: 'awds:jake', text: 'hurt' }] },
        { when: { type: 'meter' }, lines: [{ face: 'awds:jake', text: 'meter' }] },
      ],
    };
    const hurt = { ...s, units: s.units.map((u) => (u.owner === 0 ? { ...u, hp: 50 } : u)), players: s.players.map((p, i) => (i === 0 ? { ...p, charge: 100 } : p)) };
    const rules = resolveRuleset(map.rules, GAME_RULES);
    const moments = [
      { type: 'select', unit: 'infantry', day: 1, player: 0 },
      { type: 'capture', day: 1, player: 0 },
      { type: 'build', unit: 'infantry', day: 1, player: 0 },
      { type: 'endTurn', day: 1, player: 0, orders: new Map() },
      { type: 'state', day: 1, player: 0, turnStart: false, rules },
    ] as const;
    const first = new DialogueDirector(once);
    for (const m of moments) expect(first.moment(hurt, m), m.type).toBe(true);
    expect(first.seen()).toEqual([3, 4, 5, 6, 7, 8]);
    const again = new DialogueDirector(once);
    again.resume(hurt, first.seen());
    for (const m of moments) expect(again.moment(hurt, m), m.type).toBe(false);
    // A save from before the scenes were kept: the briefing only, as before.
    const older = new DialogueDirector(once);
    older.resume(hurt);
    expect(older.seen()).toEqual([0, 1]);
    expect(older.moment(hurt, moments[0])).toBe(true);
  });

  it('splits pages and finds the portraits', () => {
    expect(dialoguePages('a\nb\fc')).toEqual(['a\nb', 'c']);
    // A box too narrow for the game's lines wraps the page itself; a word the game cut keeps its hyphen.
    expect(unbrokenPage('We took care of\nthe majority.')).toBe('We took care of the majority.');
    expect(unbrokenPage('im Haupt-\nquartier, Black-\nHole')).toBe('im Haupt-quartier, Black- Hole');
    expect(facePicture('awds:rachel')).toBe(21);
    expect(facePicture('awds:nell')).toBe(1);
    expect(facePicture('soldier:orangeStar')).toBe(28);
    expect(facePicture('soldier:blackHole')).toBe(32);
    expect(facePicture('aw2:nobody')).toBeNull();
  });
});

describe("the End scene's moment", () => {
  it('counts the orders given by unit type, and comes only while a unit still waits for orders', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'aw2', cos: [null, null], seed: 1 });
    const st = session.state;
    const [infantry, tank, mech] = st.units;
    if (!infantry || !tank || !mech) throw new Error('island units');
    session.apply({ type: 'move', unit: tank.id, path: [], then: { type: 'wait' } });
    expect(endTurnMoment(session)).toEqual({ type: 'endTurn', day: 1, player: 0, orders: new Map([['tank', 1]]) });
    mech.done = true;
    // Day 2 of Cleanup: everything moved, an infantry aboard the APC (not done, as every unit at a turn's start).
    infantry.carriedBy = tank.id;
    expect(endTurnMoment(session)).toBeNull();
  });
});

describe("an action's dialogue moments", () => {
  it('names the unit that acted and the orders given, and a cannon firing at a unit, whoever plays', () => {
    const session = new Session({ mapId: 'island', map: DEMO_MAPS.island!, base: 'aw2', cos: [null, null], seed: 1 });
    const st = session.state;
    const tank = st.units[1]!;
    const rules = session.rules;
    const events = session.apply({ type: 'move', unit: tank.id, path: [], then: { type: 'wait' } }).events;
    expect(actionMoments(session, events)).toEqual([{ type: 'state', day: 1, player: 0, turnStart: false, rules, unit: tank.id, to: { x: tank.x, y: tank.y }, orders: new Map([['tank', 1]]) }]);
    const cannon = { id: 1, type: 'blackCannon', x: 0, y: 0, width: 3, height: 3, facing: 'down', owner: 1, hp: 0, maxHp: 0, destroyed: false, countdown: 1, interval: 1, targets: [] } as const;
    st.structures.push({ ...cannon, targets: [] }, { ...cannon, id: 2, type: 'laser', targets: [] });
    const fired = (structure: number, hits: { unit: number; hp: number }[]) => actionMoments(session, [{ type: 'structureFired', structure, tiles: [], hits }]);
    expect(fired(1, [{ unit: tank.id, hp: 50 }])).toContainEqual({ type: 'cannon', day: 1, player: 0 });
    expect(fired(1, []).some((m) => m.type === 'cannon')).toBe(false);
    expect(fired(2, [{ unit: tank.id, hp: 50 }]).some((m) => m.type === 'cannon')).toBe(false);
  });
});

describe("a Black Bomb's blast", () => {
  it('is a dialogue moment, whoever plays (Dual Strike event 45)', () => {
    const map: MapDef = structuredClone(DEMO_MAPS.island!);
    const session = new Session({ mapId: 'island', map, base: 'awds', cos: [null, null], seed: 1 });
    const st = session.state;
    const infantry = st.units.find((u) => u.owner === 0)!;
    infantry.type = 'blackBomb';
    const events = session.apply({ type: 'move', unit: infantry.id, path: [], then: { type: 'explode' } }).events;
    expect(actionMoments(session, events)).toContainEqual({ type: 'blast', day: 1, player: 0 });
  });
});
