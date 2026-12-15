import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createGame, GAME_RULES, resolveRuleset, type DialogueLine, type MapDef, type MapGuide } from '@awm/engine';
import { readRom } from '@awm/rom';
import { Controller } from '../src/game/controller.js';
import { GuideDirector } from '../src/game/guide.js';
import { Session } from '../src/game/session.js';
import { draftFor, gameSetup } from '../src/game/setup-draft.js';

const line = (text: string): DialogueLine => ({ face: 'aw1:nell', text });

/** Select (1,1), then Wait; End; the enemy's turn; then the guidance ends. */
const guide: MapGuide = {
  nodes: [
    { type: 'say', lines: [line('Select it.')], next: 1 },
    { type: 'input', next: 2 },
    { type: 'test', tiles: [{ x: 1, y: 1 }], ok: 3, wrong: 4 },
    { type: 'accept', next: 5 },
    { type: 'say', lines: [line('No, not there.')], next: 1 },
    { type: 'on', events: [{ input: 'wait', next: 6 }, { input: 'end', next: 7 }] },
    { type: 'accept', next: 8 },
    { type: 'say', lines: [line('Not yet.')], next: 5 },
    { type: 'enemy', next: 9 },
    { type: 'say', lines: [line('Your turn.')], next: 10 },
    { type: 'end' },
  ],
};

const plain: MapDef = {
  formatVersion: 1,
  name: 't',
  width: 4,
  height: 4,
  tiles: Array.from({ length: 16 }, () => ({ terrain: 'plain' as const })),
  units: [{ type: 'infantry', owner: 0, x: 1, y: 1 }, { type: 'infantry', owner: 1, x: 3, y: 3 }],
  players: [{ army: 'orangeStar' }, { army: 'blueMoon' }],
  rules: { base: 'aw1' },
};

describe('the guidance of a tutorial', () => {
  const s = createGame(plain, resolveRuleset(plain.rules, GAME_RULES), 1);

  it('says the briefing, refuses a wrong tile with its correction, lets the right one through', () => {
    const said: string[] = [];
    const g = new GuideDirector(guide, (lines) => said.push(...lines.map((l) => l.text)));
    g.start(s);
    expect([said, g.step]).toEqual([['Select it.'], 1]);
    expect(g.allow('select', [2, 2], s)).toBe(false);
    expect(said.at(-1)).toBe('No, not there.');
    // Held to its step: no stepping back while a tested choice waits.
    expect([g.allow('cancel', [1, 1], s), g.allow('undo', [1, 1], s)]).toEqual([false, false]);
    expect(g.allow('select', [1, 1], s)).toBe(true);
    // An input the table does not list goes through untouched; one it answers with a correction does not.
    expect([g.allow('fire', [1, 1], s), g.allow('cancel', [1, 1], s), g.allow('end', [0, 0], s)]).toEqual([true, true, false]);
    expect(said.at(-1)).toBe('Not yet.');
    expect(g.allow('wait', [1, 1], s)).toBe(true);
    expect(g.step).toBe(8);
  });

  it('waits for the enemy\'s turn to pass, then goes on; a game taken up again resumes at its step', () => {
    const said: string[] = [];
    const g = new GuideDirector(guide, (lines) => said.push(...lines.map((l) => l.text)));
    g.resume(8);
    g.turn(1, s);
    expect(said).toEqual([]);
    g.turn(0, s);
    expect([said, g.active]).toEqual([['Your turn.'], false]);
    // Over, or without a guide: everything goes through.
    expect(g.allow('undo', [0, 0], s)).toBe(true);
    expect(new GuideDirector(undefined, () => {}).allow('end', [0, 0], s)).toBe(true);
    const off = new GuideDirector(guide, () => {});
    off.resume(99);
    expect(off.active).toBe(false);
  });
});

const ROM = fileURLToPath(new URL('../../../roms/AdvanceWars1.gba', import.meta.url));

describe.skipIf(!existsSync(ROM))('Troop Orders, guided', () => {
  it('walks Nell\'s first day, corrects the person, and Olaf moves as recorded', () => {
    const map = readRom(new Uint8Array(readFileSync(ROM))).missions.find((m) => m.id === 'aw1:115')!.map;
    const said: string[] = [];
    const g = new GuideDirector(map.guide, (lines) => said.push(...lines.map((l) => l.text)));
    const session = new Session(gameSetup(draftFor('aw1:115', map, { base: 'aw1' }), 1));
    const ctrl = new Controller(session, {
      guide: (ask, tile) => g.allow(ask, tile, session.state),
      onAction: (events) => {
        for (const e of events) if (e.type === 'turn') g.turn(e.player, session.state);
      },
    });
    g.start(session.state);
    expect(said.at(-1)).toMatch(/place the cursor\non the infantry unit/);
    ctrl.tap(0, 0);
    ctrl.tap(5, 3);
    expect(ctrl.mode.kind).toBe('idle');
    expect(said.at(-1)).toMatch(/^No, not there\./);
    ctrl.tap(3, 5);
    expect(ctrl.mode.kind).toBe('selected');
    ctrl.tap(5, 5);
    expect([ctrl.mode.kind, said.at(-1)]).toEqual(['selected', expect.stringMatching(/^That's not quite right\./)]);
    ctrl.tap(6, 5);
    expect(ctrl.mode.kind).toBe('menu');
    ctrl.choose('wait');
    ctrl.tap(5, 3);
    ctrl.tap(8, 3);
    ctrl.choose('wait');
    ctrl.openMainMenu();
    ctrl.choose('endTurn');
    expect(said.at(-1)).toMatch(/^Eh\? Orange Star Army units/);
    for (let n = 0; n < 10 && ctrl.mode.kind === 'ai'; n++) ctrl.aiStep();
    const s = session.state;
    expect([s.current, s.day, s.units.filter((u) => u.owner === 1).map((u) => [u.x, u.y])]).toEqual([0, 2, [[10, 5], [13, 7]]]);
    expect(said.some((t) => /^It looks like Olaf has\nnoticed our arrival/.test(t))).toBe(true);
  });
});
