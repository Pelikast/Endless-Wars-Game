import { describe, expect, it } from 'vitest';
import { createGame, dueDialogues, dialogueLines, GAME_RULES, parseMapFile, resolveRuleset, type MapDef, type UnitTypeId } from '../src/index.js';

function map(dialogues: MapDef['dialogues']): MapDef {
  const w = 5;
  const tiles: MapDef['tiles'] = Array.from({ length: w * w }, () => ({ terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[w * w - 1] = { terrain: 'hq', owner: 1 };
  return {
    formatVersion: 1,
    name: 'talk',
    width: w,
    height: w,
    tiles,
    units: [
      { type: 'infantry', owner: 0, x: 1, y: 1 },
      { type: 'infantry', owner: 1, x: 3, y: 3 },
    ],
    players: [
      { army: 'orangeStar', co: 'awds:jake', tagCo: 'awds:rachel' },
      { army: 'blackHole', co: 'awds:koal' },
    ],
    rules: { base: 'awds' },
    ...(dialogues ? { dialogues } : {}),
  };
}

describe('mission dialogue', () => {
  const scenes: NonNullable<MapDef['dialogues']> = [
    { when: { type: 'start' }, lines: [{ face: 'awds:jake', text: 'Hi.\nThere.\fNext page.' }] },
    { when: { type: 'turn', day: 2, player: 1 }, lines: [{ face: 'awds:koal', mood: 1, right: true, text: 'Heh.', focus: { x: 3, y: 3 } }] },
    {
      when: { type: 'turn', day: 1, player: 0 },
      lines: [
        { face: 'awds:rachel', text: 'Pick.' },
        { face: 'awds:jake', text: 'Jake leads.', if: [{ player: 0, cos: ['awds:jake'] }] },
        { face: 'awds:max', text: 'Max leads.', if: [{ player: 0, cos: ['awds:max'] }] },
        { face: 'awds:rachel', text: 'Pair.', if: [{ player: 0, cos: ['awds:rachel', 'awds:jake'] }] },
        { face: 'awds:rachel', text: 'Not Max.', if: [{ player: 0, cos: ['awds:max'], not: true }] },
      ],
    },
    { when: { type: 'select', unit: 'infantry', player: 0 }, lines: [{ face: 'soldier:orangeStar', text: 'Sir!' }], repeat: true },
    { when: { type: 'end', winner: 0 }, lines: [{ face: 'awds:jake', mood: 1, text: 'Won!' }], rom: true },
    { when: { type: 'end', winner: 1 }, lines: [{ face: 'awds:koal', text: 'Lost.' }] },
  ];
  const m = map(scenes);
  const s = createGame(m, resolveRuleset(m.rules, GAME_RULES), 1);

  it('says which scenes are due at each moment', () => {
    expect(dueDialogues(m, s, { type: 'start' })).toEqual([0]);
    expect(dueDialogues(m, s, { type: 'turn', day: 1, player: 0 })).toEqual([2]);
    expect(dueDialogues(m, s, { type: 'turn', day: 2, player: 0 })).toEqual([]);
    expect(dueDialogues(m, s, { type: 'turn', day: 2, player: 1 })).toEqual([1]);
    expect(dueDialogues(m, s, { type: 'select', unit: 'infantry', day: 3, player: 0 }, new Set([3]))).toEqual([3]);
    expect(dueDialogues(m, s, { type: 'select', unit: 'tank', day: 3, player: 0 })).toEqual([]);
    expect(dueDialogues(m, s, { type: 'end', winnerTeam: 0 })).toEqual([4]);
    expect(dueDialogues(m, s, { type: 'end', winnerTeam: 1 })).toEqual([5]);
    expect(dueDialogues(m, s, { type: 'start' }, new Set([0]))).toEqual([]);
  });

  it('keeps the lines whose CO conditions hold', () => {
    expect(dialogueLines(s, scenes[2]!).map((l) => l.text)).toEqual(['Pick.', 'Jake leads.', 'Pair.', 'Not Max.']);
  });

  it('survives a map file round trip, cleaned', () => {
    const raw = JSON.parse(JSON.stringify(m));
    raw.dialogues.push({ when: { type: 'nope' }, lines: [{ face: 'x', text: 'y' }] }, { when: { type: 'start' }, lines: [] });
    raw.dialogues[1].lines[0].focus = { x: 99, y: 0 };
    raw.dialogues[1].lines.push({ face: 'awds:koal', text: 'x'.repeat(5000), mood: 7 });
    const back = parseMapFile(JSON.stringify(raw));
    expect(back.dialogues).toHaveLength(scenes.length);
    expect(back.dialogues![0]).toEqual(scenes[0]);
    expect(back.dialogues![2]).toEqual(scenes[2]);
    expect(back.dialogues![4]).toEqual(scenes[4]);
    expect(back.dialogues![1]!.lines[0]!.focus).toBeUndefined();
    expect(back.dialogues![1]!.lines[1]!.text.length).toBe(1200);
    expect(back.dialogues![1]!.lines[1]!.mood).toBeUndefined();
  });

  it('places scenes on a player\'s own actions', () => {
    const own = map([
      { when: { type: 'build', unit: 'recon' }, lines: [{ face: 'aw2:nell', text: 'Recon.' }] },
      { when: { type: 'build', player: 0 }, lines: [{ face: 'aw2:nell', text: 'Any.' }] },
      { when: { type: 'capture', day: 2 }, lines: [{ face: 'aw2:nell', text: 'Capture.' }] },
      { when: { type: 'endTurn', player: 1 }, lines: [{ face: 'aw2:nell', text: 'Wait!' }] },
    ]);
    const g = createGame(own, resolveRuleset({ base: 'aw2' }, GAME_RULES), 1);
    expect(dueDialogues(own, g, { type: 'build', unit: 'recon', day: 1, player: 0 })).toEqual([0, 1]);
    expect(dueDialogues(own, g, { type: 'build', unit: 'tank', day: 1, player: 1 })).toEqual([]);
    expect(dueDialogues(own, g, { type: 'capture', day: 1, player: 0 })).toEqual([]);
    expect(dueDialogues(own, g, { type: 'capture', day: 2, player: 1 })).toEqual([2]);
    expect(dueDialogues(own, g, { type: 'endTurn', day: 5, player: 1, orders: new Map() })).toEqual([3]);
    expect(dueDialogues(own, g, { type: 'turn', day: 5, player: 1 })).toEqual([]);
    expect(parseMapFile(JSON.stringify(own)).dialogues).toEqual(own.dialogues);
  });

  it("holds AW2's tutorial End scene while its order tests hold (Cleanup: until an infantry and the APC were given orders)", () => {
    const tutorial = map([
      {
        when: { type: 'endTurn', orders: [[{ unit: 'infantry' }, { unit: 'apc', fewer: true }], [{ unit: 'infantry', fewer: true }]] },
        lines: [{ face: 'aw2:nell', text: 'You chose End.' }],
        repeat: true,
      },
    ]);
    const g = createGame(tutorial, resolveRuleset({ base: 'aw2' }, GAME_RULES), 1);
    const end = (orders: [UnitTypeId, number][]) => dueDialogues(tutorial, g, { type: 'endTurn', day: 2, player: 0, orders: new Map(orders) });
    expect(end([])).toEqual([0]);
    expect(end([['infantry', 1]])).toEqual([0]);
    expect(end([['apc', 1]])).toEqual([0]);
    expect(end([['infantry', 3], ['apc', 1]])).toEqual([]);
    expect(parseMapFile(JSON.stringify(tutorial)).dialogues).toEqual(tutorial.dialogues);
  });

  it('looks at the game state for meter, power, fuel and hurt scenes', () => {
    const st = map([
      { when: { type: 'meter', full: true, of: 0, onTurn: true }, lines: [{ face: 'aw2:nell', text: 'Full!' }] },
      { when: { type: 'meter', full: false, of: 0 }, lines: [{ face: 'aw2:nell', text: 'Charging.' }] },
      { when: { type: 'power', of: 0, player: 1 }, lines: [{ face: 'aw2:flak', text: 'A power?!' }] },
      { when: { type: 'fuel' }, lines: [{ face: 'aw2:nell', text: 'No fuel.' }] },
      { when: { type: 'fuel', unit: 'infantry', half: true }, lines: [{ face: 'aw2:nell', text: 'Low.' }] },
      { when: { type: 'hurt', unit: 'infantry', player: 0 }, lines: [{ face: 'aw2:nell', text: 'Ouch.' }] },
    ]);
    const rules = resolveRuleset({ base: 'aw2' }, GAME_RULES);
    const g = createGame(st, rules, 1);
    const at = (player: number, turnStart = false) => dueDialogues(st, g, { type: 'state', day: 1, player, turnStart, rules });
    expect(at(0, true)).toEqual([]);
    g.players[0]!.charge = 1;
    expect(at(0)).toEqual([1]);
    g.players[0]!.charge = 1e6;
    expect(at(0)).toEqual([]);
    expect(at(0, true)).toEqual([0]);
    g.players[0]!.powerState = 'power';
    expect(at(1)).toEqual([2]);
    const inf = g.units.find((u) => u.owner === 0)!;
    inf.fuel = rules.units.infantry!.fuel / 2;
    expect(at(0)).toEqual([4]);
    inf.fuel = 0;
    inf.hp = 91;
    expect(at(0)).toEqual([3, 4]);
    inf.hp = 90;
    expect(at(0)).toEqual([3, 4, 5]);
    expect(at(1)).toEqual([2]);
    expect(parseMapFile(JSON.stringify(st)).dialogues).toEqual(st.dialogues);
  });
  it("places AW2's list 3 scenes: a tile owned, two armies meeting, orders given, a cannon firing", () => {
    const st = map([
      { when: { type: 'owns', tiles: [{ x: 2, y: 2 }], of: 0 }, lines: [{ face: 'soldier:orangeStar', text: 'We recovered this.' }] },
      { when: { type: 'meet', armies: ['orangeStar', 'greenEarth'] }, lines: [{ face: 'aw2:eagle', text: 'Joined up.' }] },
      { when: { type: 'orders', orders: [[{ unit: 'infantry', count: 2 }, { unit: 'apc' }]], day: 1, player: 0 }, lines: [{ face: 'aw2:nell', text: 'Select End.' }] },
      { when: { type: 'cannon' }, lines: [{ face: 'aw2:lash', right: true, text: 'Black Cannon...attack!' }] },
    ]);
    st.players.push({ army: 'greenEarth', co: 'aw2:eagle' });
    st.units.push({ type: 'apc', owner: 2, x: 1, y: 2 });
    st.tiles[2 * 5 + 2] = { terrain: 'city', owner: null };
    const rules = resolveRuleset({ base: 'aw2' }, GAME_RULES);
    const g = createGame(st, rules, 1);
    const at = (more: { unit?: number; orders?: [UnitTypeId, number][] } = {}, day = 1, turnStart = false) =>
      dueDialogues(st, g, { type: 'state', day, player: 0, turnStart, rules, orders: new Map(more.orders ?? []), ...(more.unit !== undefined ? { unit: more.unit } : {}) });
    const inf = g.units.find((u) => u.owner === 0)!;
    const apc = g.units.find((u) => u.owner === 2)!;
    expect(at()).toEqual([]);
    g.tiles[2 * 5 + 2]!.owner = 1;
    expect(at()).toEqual([]);
    g.tiles[2 * 5 + 2]!.owner = 0;
    expect(at()).toEqual([0]);
    expect(at({ unit: inf.id }, 1, true)).toEqual([0]);
    // The unit that acted stands next to a unit of the other army (either way round).
    expect(at({ unit: inf.id }, 1).includes(1)).toBe(true);
    expect(at({ unit: apc.id }, 1).includes(1)).toBe(true);
    expect(at({ unit: inf.id }, 1, true).includes(1)).toBe(false);
    apc.x = 3;
    expect(at({ unit: inf.id }).includes(1)).toBe(false);
    expect(at({ orders: [['infantry', 2]] }).includes(2)).toBe(false);
    expect(at({ orders: [['infantry', 2], ['apc', 1]] }).includes(2)).toBe(true);
    expect(at({ orders: [['infantry', 2], ['apc', 1]] }, 2).includes(2)).toBe(false);
    expect(dueDialogues(st, g, { type: 'cannon', day: 3, player: 1 })).toEqual([3]);
    expect(dueDialogues(st, g, { type: 'turn', day: 3, player: 1 })).toEqual([]);
    expect(parseMapFile(JSON.stringify(st)).dialogues).toEqual(st.dialogues);
  });
  it("places Dual Strike's list 3 and event scenes", () => {
    const say = (text: string) => [{ face: 'awds:rachel', text }];
    const st = map([
      { when: { type: 'allActed', day: 1, player: 0 }, lines: say('Tap the menu button.') },
      { when: { type: 'acted', unit: 'infantry' }, lines: say('An infantry waited.') },
      { when: { type: 'noUnit', unit: 'infantry', of: 1 }, lines: say('They lost their infantry.') },
      { when: { type: 'structures', kind: 'minicannon', count: 2 }, lines: say('One cannon down.') },
      { when: { type: 'structures', kind: 'minicannon', count: 2, full: true }, lines: say('A cannon was hit.') },
      { when: { type: 'sees', unit: 'oozium' }, lines: say('What is that?') },
      { when: { type: 'moveEnd', terrain: 'airport', of: 0 }, lines: say('We captured an airport.') },
      { when: { type: 'owns', tiles: [{ x: 2, y: 2 }], of: 0, team: true }, lines: say('A map to the lab.') },
      { when: { type: 'blast', player: 0 }, lines: say('Kaboom!') },
    ]);
    st.players.push({ army: 'blueMoon', co: 'awds:sasha', team: 1 });
    st.players[0]!.team = 1;
    st.players[1]!.team = 2;
    st.units.push({ type: 'oozium', owner: 1, x: 4, y: 0 });
    st.tiles[2 * 5 + 2] = { terrain: 'airport', owner: null };
    const rules = resolveRuleset({ base: 'awds' }, GAME_RULES);
    const g = createGame(st, rules, 1);
    const at = (more: { unit?: number; to?: { x: number; y: number } } = {}, player = 0, turnStart = false) =>
      dueDialogues(st, g, { type: 'state', day: 1, player, turnStart, rules, ...more });
    const inf = g.units.find((u) => u.owner === 0)!;
    const enemy = g.units.find((u) => u.owner === 1 && u.type === 'infantry')!;
    const cannon = (id: number, hp: number) => ({ id, type: 'minicannon' as const, x: 0, y: 4, width: 1, height: 1, facing: 'down' as const, owner: 1, hp, maxHp: 99, destroyed: false, countdown: 1, interval: 1, targets: [] });
    g.structures.push(cannon(1, 99), cannon(2, 99));
    // No fog: every tile is in sight, the Oozium too.
    expect(at()).toEqual([5]);
    inf.done = true;
    expect(at({ unit: inf.id })).toEqual([0, 1, 5]);
    expect(at({ unit: inf.id }, 0, true)).toEqual([0, 5]);
    expect(at({ unit: inf.id }, 2)).toEqual([1, 5]);
    g.units.splice(g.units.indexOf(enemy), 1);
    expect(at().includes(2)).toBe(true);
    g.structures[0]!.hp = 50;
    expect(at().includes(3)).toBe(false);
    expect(at().includes(4)).toBe(true);
    g.structures[0]!.destroyed = true;
    expect(at().includes(3)).toBe(true);
    expect(at({ to: { x: 2, y: 2 } }).includes(6)).toBe(false);
    g.tiles[2 * 5 + 2]!.owner = 0;
    expect(at({ to: { x: 2, y: 2 } }).includes(6)).toBe(true);
    expect(at({ to: { x: 2, y: 2 } }, 0, true).includes(6)).toBe(false);
    expect(at().includes(7)).toBe(true);
    g.tiles[2 * 5 + 2]!.owner = 2;
    expect(at().includes(7)).toBe(true);
    expect(at({ to: { x: 2, y: 2 } }).includes(6)).toBe(false);
    g.tiles[2 * 5 + 2]!.owner = 1;
    expect(at().includes(7)).toBe(false);
    expect(dueDialogues(st, g, { type: 'blast', day: 4, player: 0 })).toEqual([8]);
    expect(dueDialogues(st, g, { type: 'blast', day: 4, player: 1 })).toEqual([]);
    expect(parseMapFile(JSON.stringify(st)).dialogues).toEqual(st.dialogues);
  });
  it('plays a scene only once the scenes setting its story flags were shown', () => {
    const st = map([
      { when: { type: 'turn', player: 0 }, lines: [{ face: 'awds:rachel', text: 'I found the energy source!' }], needs: [5] },
      { when: { type: 'turn', day: 2 }, lines: [{ face: 'awds:colin', text: 'We cannot damage it.' }], flag: 5 },
    ]);
    const g = createGame(st, resolveRuleset({ base: 'awds' }, GAME_RULES), 1);
    expect(dueDialogues(st, g, { type: 'turn', day: 2, player: 0 })).toEqual([1]);
    expect(dueDialogues(st, g, { type: 'turn', day: 3, player: 0 }, new Set([1]))).toEqual([0]);
    expect(parseMapFile(JSON.stringify(st)).dialogues).toEqual(st.dialogues);
  });
});
