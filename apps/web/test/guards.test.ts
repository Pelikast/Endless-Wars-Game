import { describe, expect, it } from 'vitest';
import type { MapDef } from '@awm/engine';
import { mapIssues, newMap, paintTile, placeUnit, removePlayer } from '../src/editor/doc.js';
import { Editor } from '../src/editor/editor.js';
import { mirrorMap, resizeMap } from '../src/editor/reshape.js';
import { DEMO_MAPS } from '../src/maps/index.js';
import { goalsHtml } from '../src/ui/editor/goals-panel.js';
import type { EditorView } from '../src/ui/editor/view.js';
import { hasOwnGoals, objectiveLines } from '../src/ui/objectives.js';

/** AW1's mission end conditions in the client: the goals' words, and the editor keeping a group on its units. */

/** Player 1 has a mech and two soldiers, player 2 a tank; the group is player 1's mech and second soldier. */
function grouped(): MapDef {
  const m = newMap(8, 6);
  paintTile(m, 0, 0, 'hq', 0);
  paintTile(m, 7, 5, 'hq', 1);
  placeUnit(m, 1, 0, 'infantry', 0);
  placeUnit(m, 2, 0, 'mech', 0);
  placeUnit(m, 3, 0, 'infantry', 0);
  placeUnit(m, 6, 5, 'tank', 1);
  m.objectives = [{ type: 'protectGroup', player: 0, units: [1, 2] }];
  return m;
}

const groupOf = (m: MapDef) => m.objectives?.flatMap((o) => (o.type === 'protectGroup' ? o.units.map((i) => `${m.units[i]?.type} ${m.units[i]?.x}`) : []));

describe('goals of AW1 missions', () => {
  it('counts a group by type, for its army and for the other', () => {
    const map: MapDef = { ...grouped(), objectives: [{ type: 'protectGroup', player: 0, units: [0, 1, 2] }] };
    expect(objectiveLines(map, 0)[1]).toBe('Keep at least one of your starting units alive: Infantry ×2, Mech ×1.');
    expect(objectiveLines(map, 1)[1]).toBe('Destroy all of Orange Star’s starting units: Infantry ×2, Mech ×1.');
  });

  it('says that a rout does not win where the map has none', () => {
    const map = DEMO_MAPS.island;
    expect(objectiveLines(map, 0)[0]).toBe('Rout the enemy or capture their HQ.');
    expect(objectiveLines({ ...map, noRout: true }, 0)[0]).toBe('Capture the enemy HQ: a rout does not win.');
    const bare = { ...map, objectives: [], events: [] };
    expect(hasOwnGoals(bare)).toBe(false);
    expect(hasOwnGoals({ ...bare, noRout: true })).toBe(true);
  });
});

describe('a group in the editor', () => {
  it('keeps pointing at the same units and drops the removed ones', () => {
    const m = grouped();
    const ed = new Editor(m);
    ed.setTool('erase');
    ed.tap(1, 0);
    expect(groupOf(ed.map)).toEqual(['mech 2', 'infantry 3']);
    ed.tap(2, 0);
    expect(groupOf(ed.map)).toEqual(['infantry 3']);
    ed.tap(3, 0);
    expect(ed.map.objectives).toEqual([]);
  });

  it('keeps a unit replaced by one of its army and loses one that changes army', () => {
    const m = grouped();
    placeUnit(m, 2, 0, 'tank', 0);
    expect(groupOf(m)).toEqual(['tank 2', 'infantry 3']);
    placeUnit(m, 2, 0, 'tank', 1);
    expect(groupOf(m)).toEqual(['infantry 3']);
    placeUnit(m, 3, 0, 'infantry', 1);
    expect(m.objectives).toEqual([]);
  });

  it('follows a resize, a mirror and a removed player', () => {
    const m = grouped();
    resizeMap(m, 6, 6);
    expect(groupOf(m)).toEqual(['mech 2', 'infantry 3']);
    mirrorMap(m, 'h');
    expect(groupOf(m)).toEqual(['mech 2']);
    const three = grouped();
    three.players.push({ army: 'greenEarth', team: 2 });
    three.objectives = [{ type: 'protectGroup', player: 1, units: [3] }];
    removePlayer(three, 0);
    expect(three.objectives).toEqual([{ type: 'protectGroup', player: 0, units: [0] }]);
    expect(mapIssues(three, new Editor(three).rules()).map((i) => i.code)).not.toContain('objective');
  });

  it('shows the group in the goals panel, to be deleted but not added', () => {
    const ed = new Editor(grouped());
    const body = goalsHtml({ ed, color: () => '#fff' } as Pick<EditorView, 'ed' | 'color'> as EditorView).body;
    expect(body).toContain('Keep at least one of your starting units alive');
    expect(body).toContain('data-cmd="removeObjective"');
    expect(body).not.toContain('data-id="protectGroup"');
    expect(body).not.toContain('data-of="player"');
    ed.removeObjective(0);
    expect(ed.map.objectives).toBeUndefined();
  });
});
