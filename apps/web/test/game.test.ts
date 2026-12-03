import { describe, expect, it } from 'vitest';
import { tileIndex, unitAt } from '@awm/engine';
import { DEMO_MAPS } from '../src/maps/index.js';
import { Session, type GameSetup } from '../src/game/session.js';
import { Controller } from '../src/game/controller.js';
import { availableActions, buildOptions, forecast } from '@awm/ai';

const setup = (mapId = 'island', base: GameSetup['base'] = 'awds'): GameSetup => ({
  mapId,
  map: DEMO_MAPS[mapId]!,
  base,
  cos: [null, null],
  seed: 1,
});

function start(mapId = 'island') {
  const session = new Session(setup(mapId));
  const ctrl = new Controller(session);
  ctrl.tap(0, 0); // dismiss the "day 1" screen
  return { session, ctrl };
}

describe('demo maps', () => {
  it('load under every base game', () => {
    for (const id of Object.keys(DEMO_MAPS)) {
      for (const base of ['aw1', 'aw2', 'awds'] as const) expect(() => new Session(setup(id, base))).not.toThrow();
    }
  });
});

describe('selection', () => {
  it('selects an own unit and shows where it can go', () => {
    const { ctrl } = start();
    ctrl.tap(4, 3); // OS tank
    expect(ctrl.mode.kind).toBe('selected');
    if (ctrl.mode.kind !== 'selected') return;
    expect(ctrl.mode.ends.size).toBeGreaterThan(10);
    // The enemy tank's tile is not a destination.
    expect(ctrl.mode.ends.has(tileIndex(ctrl.session.state, 7, 4))).toBe(false);
  });

  it('only inspects enemy units', () => {
    const { ctrl } = start();
    ctrl.tap(7, 4);
    expect(ctrl.mode.kind).toBe('inspect');
    ctrl.cancel();
    expect(ctrl.mode.kind).toBe('idle');
  });

  it("shows an enemy artillery's fire range from where it stands, over its move tiles (AW2's B-held range)", () => {
    const { ctrl } = start();
    const s = ctrl.session.state;
    ctrl.tap(10, 5);
    if (ctrl.mode.kind !== 'inspect') throw new Error('not inspecting');
    const ring: number[] = [];
    for (let y = 0; y < s.height; y++) {
      for (let x = 0; x < s.width; x++) {
        const d = Math.abs(x - 10) + Math.abs(y - 5);
        if (d >= 2 && d <= 3) ring.push(tileIndex(s, x, y));
      }
    }
    expect([...ctrl.mode.threat].sort((a, b) => a - b)).toEqual(ring);
    // Its move tiles show too, and some of them lie in that range.
    expect(ring.some((i) => ctrl.mode.kind === 'inspect' && ctrl.mode.ends.has(i))).toBe(true);
    // A direct unit's red tiles stay the ring around its reach.
    ctrl.cancel();
    ctrl.tap(7, 4);
    if (ctrl.mode.kind !== 'inspect') throw new Error('not inspecting');
    const { ends, threat } = ctrl.mode;
    expect(threat.size).toBeGreaterThan(0);
    expect([...threat].some((i) => ends.has(i))).toBe(false);
  });

  it('cancels back step by step and puts the unit back', () => {
    const { ctrl, session } = start();
    ctrl.tap(4, 3);
    ctrl.tap(5, 3);
    expect(ctrl.mode.kind).toBe('menu');
    expect(ctrl.ghost()).toMatchObject({ x: 5, y: 3 });
    ctrl.cancel();
    expect(ctrl.mode.kind).toBe('selected');
    ctrl.cancel();
    expect(ctrl.mode.kind).toBe('idle');
    expect(unitAt(session.state, 4, 3)?.type).toBe('tank');
  });

  it('cycles through units that can still act', () => {
    const { ctrl } = start();
    ctrl.cursor = [0, 0];
    ctrl.cycleUnit(1);
    expect(ctrl.cursor).toEqual([4, 3]);
    ctrl.cycleUnit(1);
    expect(ctrl.cursor).toEqual([2, 4]);
    ctrl.cycleUnit(-1);
    expect(ctrl.cursor).toEqual([4, 3]);
  });
});

describe('paths', () => {
  it('moves through an allied unit to the tile behind it', () => {
    const { ctrl, session } = start();
    // Infantry (2,4) walks through the mech placed at (2,5) down to (2,6).
    session.state.units.find((u) => u.type === 'mech')!.x = 2;
    session.state.units.find((u) => u.type === 'mech')!.y = 5;
    ctrl.tap(2, 4);
    ctrl.tap(2, 6);
    expect(ctrl.path()).toEqual([[2, 5], [2, 6]]);
    ctrl.choose('wait');
    expect(unitAt(session.state, 2, 6)?.type).toBe('infantry');
  });
});

describe('action menus', () => {
  it('offers Capture on a neutral city and plays it', () => {
    const { ctrl, session } = start();
    ctrl.tap(2, 4); // OS infantry
    ctrl.tap(1, 4); // neutral city
    expect(ctrl.mode.kind === 'menu' && ctrl.mode.menu.items.map((i) => i.id)).toEqual(['capture', 'wait']);
    ctrl.choose('capture');
    expect(ctrl.mode.kind).toBe('idle');
    expect(session.state.tiles[tileIndex(session.state, 1, 4)]!.capturePoints).toBe(10);
    expect(unitAt(session.state, 1, 4)?.done).toBe(true);
  });

  it('offers Fire next to an enemy, shows a forecast and attacks with two taps', () => {
    const { ctrl, session } = start();
    ctrl.tap(4, 3);
    ctrl.tap(6, 4);
    const items = ctrl.mode.kind === 'menu' ? ctrl.mode.menu.items.map((i) => i.id) : [];
    expect(items).toEqual(['attack', 'wait']);
    ctrl.choose('attack');
    expect(ctrl.mode.kind).toBe('target');
    expect(ctrl.cursor).toEqual([7, 4]);
    const s = session.state;
    const f = forecast(s, session.rules, unitAt(s, 4, 3)!, 6, 4, unitAt(s, 7, 4)!);
    expect(f!.damage).toBeGreaterThan(0);
    expect(f!.counter).not.toBeNull();
    ctrl.tap(7, 4); // cursor is already there: fires
    expect(ctrl.mode.kind).toBe('idle');
    expect(unitAt(s, 7, 4)!.hp).toBeLessThan(100);
    expect(session.log.at(-1)).toMatchObject({ type: 'move', then: { type: 'attack', x: 7, y: 4 } });
  });

  it('needs a second tap to fire when the first one picks the target', () => {
    const { ctrl, session } = start();
    ctrl.tap(4, 3);
    ctrl.tap(6, 4);
    ctrl.choose('attack');
    ctrl.cursor = [6, 4];
    ctrl.tap(7, 4);
    expect(ctrl.mode.kind).toBe('target');
    ctrl.tap(7, 4);
    expect(ctrl.mode.kind).toBe('idle');
    expect(session.log).toHaveLength(1);
  });

  it('offers Join, Load and Unload where they apply', () => {
    const { session } = start();
    const s = session.state;
    const view = session.view();
    const inf = unitAt(s, 2, 4)!;
    const other = { ...inf, id: 999, x: 2, y: 5, hp: 50 };
    s.units.push(other);
    expect(availableActions(s, session.rules, inf, 2, 5, view)).toEqual(['join']);
    other.type = 'apc';
    other.hp = 100;
    expect(availableActions(s, session.rules, inf, 2, 5, view)).toEqual(['load']);
    other.cargo = [inf.id];
    inf.carriedBy = other.id;
    expect(availableActions(s, session.rules, other, 2, 5, view)).toContain('unload');
    expect(availableActions(s, session.rules, other, 2, 6, view)).toContain('supply'); // next to the mech
  });

  it('lists the units a base can deploy with their price', () => {
    const { session } = start();
    const opts = buildOptions(session.state, session.rules, 3, 2)!;
    expect(opts[0]).toEqual({ type: 'infantry', cost: 1000, affordable: true });
    expect(opts.some((o) => o.type === 'fighter')).toBe(false);
    expect(opts.find((o) => o.type === 'tank')!.affordable).toBe(false);
    expect(buildOptions(session.state, session.rules, 8, 5)).toBeNull(); // enemy base
  });

  it('deploys from the build menu, ends the turn and shows the next turn screen', () => {
    const { ctrl, session } = start();
    ctrl.tap(3, 2);
    expect(ctrl.mode.kind === 'menu' && ctrl.mode.menu.kind).toBe('build');
    ctrl.choose('infantry');
    expect(unitAt(session.state, 3, 2)?.type).toBe('infantry');
    ctrl.openMainMenu();
    ctrl.choose('endTurn');
    expect(ctrl.mode.kind).toBe('turnStart');
    expect(session.state.current).toBe(1);
  });

  it('resigns from the main menu after a confirmation', () => {
    const { ctrl, session } = start();
    ctrl.openMainMenu();
    ctrl.choose('resign'); // behind Quit: nothing happens from the game menu itself
    expect(ctrl.mode.kind === 'menu' && ctrl.mode.menu.items[0]?.id).toBe('endTurn');
    ctrl.choose('exit');
    ctrl.choose('resign');
    expect(session.state.winnerTeam).toBeNull();
    ctrl.choose('cancel');
    expect(ctrl.mode.kind).toBe('idle');
    ctrl.openMainMenu();
    ctrl.choose('exit');
    ctrl.choose('resign');
    ctrl.choose('resignYes');
    expect(session.state.winnerTeam).toBe(session.state.players[1]!.team);
  });

  it('navigates menus with the cursor keys and confirm', () => {
    const { ctrl, session } = start();
    ctrl.tap(2, 4);
    ctrl.tap(1, 4);
    ctrl.moveCursor(0, 1); // capture -> wait
    ctrl.confirm();
    expect(session.log.at(-1)).toMatchObject({ then: { type: 'wait' } });
  });

  it('replays a game from its log', () => {
    const { ctrl, session } = start();
    ctrl.tap(2, 4);
    ctrl.tap(1, 4);
    ctrl.choose('capture');
    ctrl.endTurn();
    const copy = Session.replay(session.setup, session.log);
    expect(copy.state).toEqual(session.state);
  });
});

describe('custom rules map', () => {
  it('applies its rules', () => {
    const s = new Session(setup('houseRules'));
    expect(s.rules.custom).toBe(true);
    expect(s.rules.units.tank!.cost).toBe(6000);
    expect(s.exactRules.units.tank!.cost).toBe(7000);
  });
});

describe('rules screen', () => {
  it('lists the custom changes in plain words', async () => {
    const { summarizeRules } = await import('../src/ui/rules-text.js');
    const { setLanguage } = await import('../src/i18n/index.js');
    setLanguage('fr');
    const s = new Session(setup('houseRules'));
    const sum = summarizeRules(s.rules, s.exactRules);
    expect(sum.custom).toBe(true);
    const lines = sum.sections.flatMap((x) => x.lines);
    expect(lines).toContain('Tank, coût : 7000 → 6000');
    expect(lines).toContain('Points de capture : 20 → 10');
    expect(lines).toContain('Infanterie, déplacement : 3 → 4');
    setLanguage('en');
    expect(summarizeRules(s.rules, s.exactRules).sections[0]!.lines).toContain('Luck (max %): CO’s own → 0');
    const exact = new Session(setup('island'));
    expect(summarizeRules(exact.rules, exact.exactRules)).toMatchObject({ custom: false, sections: [] });
  });
});

describe('playing the computer', () => {
  it('lets the computer play its turns, then hands back to the human without the turn screen', () => {
    const session = new Session({ ...setup(), ai: [false, true] });
    const ctrl = new Controller(session);
    expect(ctrl.mode.kind).toBe('idle'); // one human: no "day 1" screen to dismiss
    ctrl.endTurn();
    expect(ctrl.mode.kind).toBe('ai');
    ctrl.tap(4, 3); // ignored while the computer plays
    expect(ctrl.mode.kind).toBe('ai');
    let steps = 0;
    while (ctrl.mode.kind === 'ai' && steps++ < 200) ctrl.aiStep();
    expect(session.state.current).toBe(0);
    expect(session.state.day).toBe(2);
    expect(ctrl.mode.kind).toBe('idle');
    expect(session.log.length).toBeGreaterThan(3);
  });

  it('shows the board through the human’s eyes during the computer’s turn', () => {
    const session = new Session({ ...setup('river'), ai: [false, true] });
    session.state.current = 1;
    expect(session.viewerTeam()).toBe(0);
  });

  it('follows with the cursor and the camera only the computer’s moves the human sees in fog', () => {
    const session = new Session({ ...setup(), ai: [false, true] });
    session.state.fog = true;
    const ctrl = new Controller(session);
    ctrl.endTurn();
    const { width } = session.state;
    let followed = 0;
    let hidden = 0;
    for (let steps = 0; ctrl.mode.kind === 'ai' && steps < 200; steps++) {
      ctrl.follow = false;
      const before = session.log.length;
      ctrl.aiStep();
      const a = session.log[before];
      if (a?.type === 'move' && !ctrl.follow) hidden++;
      if (!ctrl.follow || ctrl.mode.kind !== 'ai') continue;
      followed++;
      const [x, y] = ctrl.cursor;
      expect(session.view().vis[y * width + x]).toBeTruthy();
      // The walk's start is kept in view too, when it is seen.
      if (a?.type === 'move' && ctrl.followFrom) expect(ctrl.followFrom).toEqual(a.path[0]);
    }
    expect(followed).toBeGreaterThan(0);
    expect(hidden).toBeGreaterThan(0);
  });

  it('plays a whole game computer against computer', () => {
    const session = new Session({ ...setup(), ai: [true, true] });
    const ctrl = new Controller(session);
    let steps = 0;
    while (ctrl.mode.kind === 'ai' && steps++ < 5000) ctrl.aiStep();
    expect(ctrl.mode.kind).toBe('gameOver');
  });
});
