import { describe, expect, it } from 'vitest';
import { nextAiAction } from '@awm/ai';
import { canUsePower, canUseTagPower, type GameId, type MapDef } from '@awm/engine';
import { MATCH_RULES, matchRuleChoices, matchRulesOf, withMatchRules, type MatchRules } from '../src/game/match-rules.js';
import { playAction, startGame, type GameSetup } from '@awm/online';
import { draftFor, gameSetup, matchRuleRows, missionDraft, rowChoices, rowValue, setupRows, stepRow, type SetupDraft } from '../src/game/setup-draft.js';
import { setLanguage } from '../src/i18n/index.js';
import { ticketMatching } from '../src/online/mission-runs.js';
import { hasOwnGoals, objectiveLines } from '../src/ui/objectives.js';
import { matchRulesValue, matchRuleValue } from '../src/ui/setup/match-rules.js';
import type { RomMission } from '@awm/rom';

const GAMES: GameId[] = ['aw1', 'aw2', 'awds'];

/** 8x4: an HQ and a base each, six neutral cities, a tank and an infantry per side. */
function field(base: GameId): MapDef {
  const tiles: MapDef['tiles'] = Array.from({ length: 32 }, () => ({ terrain: 'plain' }));
  tiles[0] = { terrain: 'hq', owner: 0 };
  tiles[1] = { terrain: 'base', owner: 0 };
  tiles[31] = { terrain: 'hq', owner: 1 };
  tiles[30] = { terrain: 'base', owner: 1 };
  for (const i of [3, 4, 11, 20, 27, 28]) tiles[i] = { terrain: 'city' };
  return {
    formatVersion: 1,
    name: 'Field',
    width: 8,
    height: 4,
    tiles,
    units: [
      { type: 'tank', owner: 0, x: 1, y: 1 },
      { type: 'infantry', owner: 0, x: 0, y: 1 },
      { type: 'tank', owner: 1, x: 6, y: 2 },
      { type: 'infantry', owner: 1, x: 7, y: 2 },
    ],
    players: [
      { army: 'orangeStar', co: `${base}:andy` },
      { army: 'blueMoon', co: `${base}:andy` },
    ],
    rules: { base },
  };
}

const versus = (map: MapDef, group: RomMission['group'] = 'versus'): RomMission => ({
  id: `${map.rules.base}:200`,
  game: map.rules.base,
  group,
  index: 200,
  name: 'V',
  hard: false,
  map,
  coChoice: [0, 1],
  structures: [],
  issues: [],
  playable: true,
});

const changed = (map: MapDef, rules: Partial<MatchRules>) => withMatchRules(map, { ...matchRulesOf(map), ...rules });
const setupOf = (map: MapDef, seed = 3): GameSetup => ({ mapId: 'x', map, base: map.rules.base, cos: map.players.map((p) => p.co ?? null), ai: [true, true], aiLevel: ['normal', 'normal'], seed });

describe('match rules of a map', () => {
  it('reads a map as its games set it up', () => {
    expect(matchRulesOf(field('aw2'))).toEqual({ fog: false, weather: 'clear', startingFunds: 0, fundsPerProperty: 1000, dayLimit: null, captureLimit: null, powers: true });
  });

  it('leaves the map itself when nothing is changed, and writes only what is', () => {
    const map = field('aw2');
    expect(withMatchRules(map, matchRulesOf(map))).toBe(map);
    expect(changed(map, { fog: true })).toEqual({ ...map, fog: true });
    expect(changed(map, { weather: 'random' })).toEqual({ ...map, randomWeather: true });
    expect(changed(map, { weather: 'snow', dayLimit: 20, captureLimit: 7, fundsPerProperty: 2000 })).toEqual({ ...map, weather: 'snow', dayLimit: 20, captureLimit: 7, fundsPerProperty: 2000 });
    const limited: MapDef = { ...map, dayLimit: 12, weather: 'rain' };
    const free = changed(limited, { dayLimit: null, weather: 'clear' });
    expect(free).not.toHaveProperty('dayLimit');
    expect(free).not.toHaveProperty('weather');
  });

  it('offers the sandstorm with Dual Strike rules only', () => {
    expect(matchRuleChoices(field('aw1'), 'aw1', 'weather')).toEqual(['clear', 'rain', 'snow', 'random']);
    expect(matchRuleChoices(field('aw2'), 'aw2', 'weather')).toEqual(['clear', 'rain', 'snow', 'random']);
    expect(matchRuleChoices(field('awds'), 'awds', 'weather')).toEqual(['clear', 'rain', 'snow', 'sandstorm', 'random']);
  });

  it("puts the map's own value in its place among the choices", () => {
    const map: MapDef = { ...field('aw2'), startingFunds: 4500, fundsPerProperty: 800, dayLimit: 12 };
    expect(matchRuleChoices(map, 'aw2', 'startingFunds').slice(3, 7)).toEqual([3000, 4000, 4500, 5000]);
    expect(matchRuleChoices(map, 'aw2', 'fundsPerProperty').slice(0, 2)).toEqual([800, 1000]);
    expect(matchRuleChoices(map, 'aw2', 'dayLimit').slice(0, 5)).toEqual([null, 5, 10, 12, 15]);
  });

  it('walks the property limits up to all the properties, above what a side starts with', () => {
    expect(matchRuleChoices(field('aw2'), 'aw2', 'captureLimit')).toEqual([null, 5, 6, 7, 8, 9, 10]);
    const map = field('aw2');
    for (const i of [3, 4, 11, 20]) map.tiles[i] = { terrain: 'city', owner: 0 };
    expect(matchRuleChoices(map, 'aw2', 'captureLimit')).toEqual([null, 7, 8, 9, 10]);
  });

  it('keeps the funds each army has of its own until the line is changed', () => {
    const map = field('aw2');
    map.players = [{ ...map.players[0]!, funds: 7000 }, map.players[1]!];
    expect(matchRulesOf(map).startingFunds).toBeNull();
    expect(changed(map, { fog: true }).players).toBe(map.players);
    expect(matchRuleChoices(map, 'aw2', 'startingFunds').slice(0, 3)).toEqual([null, 0, 1000]);
    const set = changed(map, { startingFunds: 3000 });
    expect(set.startingFunds).toBe(3000);
    expect(set.players.some((p) => 'funds' in p)).toBe(false);
    const s = startGame(setupOf(set)).state;
    // The first army has had its first turn's income.
    expect(s.players.map((p) => p.funds)).toEqual([3000 + 2000, 3000]);
  });

  it('keeps the meters a map locks while powers stay on', () => {
    const map = field('aw1');
    map.players = [{ ...map.players[0]!, powerLocked: true }, map.players[1]!];
    expect(matchRulesOf(map).powers).toBe(true);
    expect(changed(map, { fog: true }).players).toBe(map.players);
    const off = changed(map, { powers: false });
    expect(off.players.every((p) => p.powerLocked)).toBe(true);
    expect(matchRulesOf(off).powers).toBe(false);
  });

  it('gives back the powers of a map that has none', () => {
    const map: MapDef = { ...field('aw2'), rules: { base: 'aw2', custom: { general: { powers: false, luck: 0 } } } };
    expect(matchRulesOf(map).powers).toBe(false);
    expect(changed(map, { powers: true }).rules).toEqual({ base: 'aw2', custom: { general: { luck: 0 } } });
    expect(changed(changed(field('aw2'), { powers: false }), { powers: true }).rules).toEqual({ base: 'aw2' });
  });

  for (const base of GAMES) {
    it(`${base}: no CO power can be used with the powers off, a tag partner's neither`, () => {
      const map = changed(field(base), { powers: false });
      if (base === 'awds') map.players = map.players.map((p) => ({ ...p, tagCo: 'awds:sami' }));
      const { rules, state } = startGame(setupOf(map));
      const usable = () => state.players.some((p) => canUsePower(state, rules, p.index, 'power') || canUsePower(state, rules, p.index, 'superPower') || canUseTagPower(state, rules, p.index));
      // Meters filled as far as any battle could, the partner's included.
      for (const p of state.players) {
        p.charge = 1e9;
        if (p.tag) p.tag.charge = 1e9;
      }
      expect(usable()).toBe(false);
    });
  }

  it('computer games run under changed rules in the three games', () => {
    for (const base of GAMES) {
      const map = changed(field(base), { fog: true, weather: 'random', dayLimit: 5, captureLimit: 7, powers: false, startingFunds: 5000 });
      let { rules, state } = startGame(setupOf(map));
      let powers = 0;
      // The end is the engine's event: a tie at the day limit leaves `winnerTeam` null.
      let over = false;
      for (let i = 0; i < 600 && !over; i++) {
        const { state: next, action, events } = playAction(state, rules, nextAiAction(state, rules, 'normal'));
        if (action.type === 'power' || action.type === 'tagPower') powers++;
        over = events.some((e) => e.type === 'gameOver');
        state = next;
      }
      expect(powers, base).toBe(0);
      expect(over, base).toBe(true);
      expect(state.day, base).toBeLessThanOrEqual(6);
    }
  });
});

describe('match rules in the setup window', () => {
  const draft = () => missionDraft(versus(field('aw2')));
  const row = (rule: keyof MatchRules) => matchRuleRows().find((r) => r.kind === 'rule' && r.rule === rule)!;

  it('offers them on the versus and Design Room maps of the ROMs only', () => {
    const offers = (d: SetupDraft) => setupRows(d).some((r) => r.kind === 'matchRules');
    expect(offers(draft())).toBe(true);
    expect(offers(missionDraft(versus(field('aw2'), 'design')))).toBe(true);
    for (const group of ['campaign', 'training', 'warRoom'] as const) expect(offers(missionDraft(versus(field('aw2'), group)))).toBe(false);
    expect(offers(draftFor('my:1', field('aw2')))).toBe(false);
  });

  it('marks a game with changed rules, and only that one', () => {
    const d = draft();
    const own = gameSetup(d, 1);
    expect(own.map).toBe(d.map);
    expect(own).not.toHaveProperty('customRules');
    const fog = stepRow(d, row('fog'), 1);
    expect(gameSetup(fog, 1)).toMatchObject({ customRules: true, map: { fog: true } });
    // Back on the map's own values, the game is the map's again.
    const again = gameSetup(stepRow(fog, row('fog'), 1), 1);
    expect(again.map).toBe(d.map);
    expect(again).not.toHaveProperty('customRules');
  });

  it('holds no ticket for a game with changed rules', () => {
    const ticket = { runId: 'r', missionId: 'aw2:200', seed: 1, level: 'normal' as const, aiRevision: 1 };
    const setup = { ...gameSetup(draft(), 1), aiRevision: 1 };
    expect(ticketMatching(ticket, setup)).toBe(ticket);
    expect(ticketMatching(ticket, { ...setup, customRules: true })).toBeNull();
  });

  it('says the day limit among the goals of the game', () => {
    setLanguage('en');
    const map = changed(field('aw2'), { dayLimit: 20 });
    expect(hasOwnGoals(map)).toBe(true);
    expect(objectiveLines(map, 0)).toContain('After day 20, the side with the most properties wins (a tie is a draw).');
  });

  it('walks every line round its values', () => {
    for (const r of matchRuleRows()) {
      let d = draft();
      const values = rowChoices(d, r);
      expect(values).toContain(rowValue(d, r));
      for (let i = 0; i < values.length; i++) d = stepRow(d, r, 1);
      expect(d.rules).toEqual(draft().rules);
    }
  });

  it('says each value in words', () => {
    setLanguage('en');
    const { rules, map } = { rules: draft().rules!, map: draft().map };
    expect(MATCH_RULES.map((k) => matchRuleValue(rules, k))).toEqual(['Off', 'Clear', '0', '1000', 'Off', 'Off', 'On']);
    expect(matchRuleValue({ ...rules, startingFunds: null }, 'startingFunds')).toBe('By army');
    expect(matchRulesValue(map, rules)).toBe('Map’s own');
    expect(matchRulesValue(map, { ...rules, fog: true })).toBe('Changed');
  });
});
