/**
 * What the editor's buttons do to the map and the brush: the bottom area's tools and brushes,
 * the Map and Players panels, the Goals panel and the banners' Done. Each returns what the
 * interface must do next (`Handled`), or null for a command that is not its own.
 */
import type { StructureType, UnitTypeId } from '@awm/engine';
import { addPlayer, removePlayer } from '../../editor/doc.js';
import { mirrorMap, resizeMap, transformMap, type MapTransform, type Symmetry } from '../../editor/reshape.js';
import type { Editor, Tool } from '../../editor/editor.js';
import { newObjective, PICKED_OBJECTIVES, type AddableObjective } from './goals-panel.js';
import type { Handled, SizeField } from './view.js';

/** What the panel commands ask of the interface around them. */
export interface CommandContext {
  /** A width or height typed in a panel; `current` when empty. */
  size(field: SizeField, current: number): number;
  /** The map's size changed: the camera refits. */
  resized(): void;
  open(panel: 'goals'): void;
  close(): void;
  /** Shows this page of the open panel. */
  page(id: string): void;
}

/** Tools, brushes and the selection's commands (bottom area). */
export function brushCommand(ed: Editor, cmd: string, id: string): Handled {
  const owner = id === '' ? null : Number(id);
  switch (cmd) {
    case 'tool':
      ed.setTool(id as Tool);
      return 'touch';
    case 'terrain':
      ed.terrain = id as typeof ed.terrain;
      if (ed.terrain === 'hq' && ed.owner === null) ed.owner = 0;
      return 'touch';
    case 'owner':
      ed.owner = owner;
      return 'touch';
    case 'fill':
      ed.fill = !ed.fill;
      return 'touch';
    case 'touchPaint':
      ed.touchPaint = !ed.touchPaint;
      return 'touch';
    case 'copy':
      ed.copy();
      return 'done';
    case 'cut':
      ed.cut();
      return 'done';
    case 'paste':
      if (ed.pasting) ed.cancel();
      else ed.startPaste();
      return 'done';
    case 'clearArea':
      ed.clearSelection();
      return 'done';
    case 'unitType':
      ed.unitType = id as UnitTypeId;
      return 'touch';
    case 'unitOwner':
      ed.unitOwner = Number(id);
      return 'touch';
    case 'structure':
      ed.structure = id as StructureType;
      return 'touch';
    case 'structureOwner':
      ed.structureOwner = owner;
      return 'touch';
    case 'facing':
      ed.facing = id as typeof ed.facing;
      return 'touch';
    case 'unload':
      ed.unload(Number(id));
      return 'done';
    case 'aiTarget':
      ed.startAiTargetPick();
      return 'done';
  }
  return null;
}

/** Map and Players panels. */
export function mapCommand(ed: Editor, cmd: string, id: string, ctx: CommandContext): Handled {
  switch (cmd) {
    case 'resize': {
      const w = ctx.size('resW', ed.map.width);
      const h = ctx.size('resH', ed.map.height);
      if (ed.edit((m) => (w !== m.width || h !== m.height ? resizeMap(m, w, h) : false))) ctx.resized();
      return 'touch';
    }
    case 'transform':
      ed.edit((m) => transformMap(m, id as MapTransform));
      if (id === 'rotateCW') ctx.resized();
      return 'touch';
    case 'mirror':
      ed.edit((m) => mirrorMap(m, id as Symmetry));
      return 'touch';
    case 'fog':
      ed.edit((m) => {
        m.fog = !m.fog;
      });
      return 'touch';
    case 'landscape':
      ed.edit((m) => {
        if (id === 'normal') delete m.landscape;
        else m.landscape = id as typeof m.landscape;
      });
      return 'touch';
    case 'weather':
      // "Random" starts clear and draws the game's weather at each turn start (engine weather.ts).
      ed.edit((m) => {
        if (id === 'random') m.randomWeather = true;
        else delete m.randomWeather;
        if (id === 'clear' || id === 'random') delete m.weather;
        else m.weather = id as typeof m.weather;
      });
      return 'touch';
    case 'addPlayer':
      // The new army's page.
      if (ed.edit(addPlayer)) ctx.page(String(ed.map.players.length - 1));
      return 'touch';
    case 'removePlayerYes':
      // Objectives and events may be dropped or renumbered: leave picking and the event layer.
      if (ed.edit((m) => removePlayer(m, Number(id)))) {
        ed.pick = null;
        ed.layer = null;
      }
      return 'touch';
  }
  return null;
}

/** Goals panel (objectives, events) and the banners' Done buttons. */
export function goalsCommand(ed: Editor, cmd: string, id: string, el: HTMLElement, ctx: CommandContext): Handled {
  const num = Number(id);
  switch (cmd) {
    case 'who': {
      const p = Number(el.dataset.player);
      ed.edit((m) => {
        const player = m.players[p];
        if (!player) return false;
        player.ai = id.startsWith('computer');
      });
      return 'touch';
    }
    case 'addObjective': {
      const type = id as AddableObjective;
      ed.edit((m) => {
        (m.objectives ??= []).push(newObjective(ed, type));
      });
      if (PICKED_OBJECTIVES.includes(type)) {
        ed.pick = { kind: 'objective', index: (ed.map.objectives?.length ?? 0) - 1 };
        ctx.close();
        return 'done';
      }
      return 'touch';
    }
    case 'removeObjective':
      ed.removeObjective(num);
      return 'touch';
    case 'pick':
      ed.pick = { kind: 'objective', index: num };
      ctx.close();
      return 'done';
    case 'endPick': {
      // Back to the goals panel after picking an objective's tiles; a unit's target needs no panel.
      const objective = ed.pick?.kind === 'objective';
      ed.pick = null;
      if (!objective) return 'touch';
      ctx.open('goals');
      return 'done';
    }
    case 'addEvent':
      ed.edit((m) => {
        (m.events ??= []).push({ day: 2, player: 0, kind: 'reinforcements' });
      });
      return 'touch';
    case 'removeEvent':
      ed.edit((m) => {
        if (!m.events?.[num]) return false;
        m.events.splice(num, 1);
        if (!m.events.length) delete m.events;
      });
      ed.layer = null;
      return 'touch';
    case 'layer':
      ed.layer = num;
      ed.setTool('unit');
      ctx.close();
      ed.touch();
      return 'done';
    case 'endLayer':
      ed.layer = null;
      ctx.open('goals');
      return 'done';
  }
  return null;
}
