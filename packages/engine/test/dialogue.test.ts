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
});
