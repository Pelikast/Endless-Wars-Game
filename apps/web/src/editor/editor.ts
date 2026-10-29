import {
  aiOrderHasTarget,
  GAME_RULES,
  isProperty,
  resolveRuleset,
  STRUCTURE_SIZE,
  STRUCTURE_TYPES,
  TERRAINS,
  UNIT_TYPES,
  type Facing,
  type MapDef,
  type Objective,
  type Ruleset,
  type StructureType,
  type TerrainId,
  type UnitTypeId,
} from '@awm/engine';
import { clearArea, copyArea, normArea, pasteArea, type Area, type Clip } from './area.js';
import { boardUnit, eraseAt, fillArea, paintTile, placeStructure, placeUnit, structureAt, unitAt, unloadCargo } from './doc.js';
import { setOrder, setTarget } from './unit-ai.js';

export type Tool = 'terrain' | 'unit' | 'structure' | 'erase' | 'select';
export const TOOLS: Tool[] = ['terrain', 'unit', 'structure', 'erase', 'select'];

/** Terrains the brush offers (structure tiles come with structures). */
export const BRUSH_TERRAINS: TerrainId[] = TERRAINS.filter((t) => t !== 'structure' && t !== 'siloUsed' && t !== 'brokenSeam');

const HISTORY = 100;

/** What a tap on the board does besides painting: pick tiles for an objective, or the target of the unit on (x, y) (orders 8-10). */
export type Pick = { kind: 'objective'; index: number } | { kind: 'aiTarget'; x: number; y: number } | null;

/**
 * Map editor state and commands, without graphics. Inputs (touch, mouse,
 * keyboard, gamepad) call the same methods as for a game: tap, hover,
 * moveCursor, confirm, cancel, cycleUnit, showInfo.
 */
export class Editor {
  map: MapDef;
  cursor: [number, number] = [0, 0];
  /** Unused by the editor; the inputs read it. */
  info: null = null;
  tool: Tool = 'terrain';
  terrain: TerrainId = 'plain';
  /** Owner painted on properties (null: neutral). */
  owner: number | null = null;
  unitType: UnitTypeId = 'infantry';
  unitOwner = 0;
  unitHp = 100;
  structure: StructureType = 'minicannon';
  structureOwner: number | null = 1;
  facing: Facing = 'down';
  /** Fill the connected area instead of one tile. */
  fill = false;
  /** On touch screens, dragging paints instead of moving the map. */
  touchPaint = false;
  /** Units are placed on the map (null) or in this event (reinforcements). */
  layer: number | null = null;
  pick: Pick = null;
  /** Selection tool: the selected area, whether its second corner is still to come (tap, tap), the copied area, paste mode. */
  selection: Area | null = null;
  selecting = false;
  clipboard: Clip | null = null;
  pasting = false;
  /** Taps since the current stroke started (a paste happens once per drag). */
  private strokeTaps = 0;
  /** Bumped on any change; `mapVersion` only when the map itself changes. */
  version = 0;
  mapVersion = 0;
  /** Unsaved changes since the last save. */
  dirty = false;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  /** Snapshot taken when the current stroke started (null: no stroke), and whether the stroke changed the map. */
  private stroke: string | null = null;
  private strokeChanged = false;
  private listeners = new Set<() => void>();
  private rulesCache: { key: string; rules: Ruleset } | null = null;

  constructor(map: MapDef) {
    this.map = map;
  }

  /** Always ready for input: the editor has no animations to wait for (inputs check it before opening the menu). */
  readonly idle = true;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Something other than the map changed (tool, cursor, panel). */
  touch(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  private changed(): void {
    this.mapVersion++;
    this.dirty = true;
    this.fitToMap();
    this.touch();
  }

  /**
   * Keeps the editor's own state valid after the map changed (undo, removed player or
   * event, resize): brush owners must be players of the map, the event layer and the
   * objective being picked must exist, the cursor must be on the map.
   */
  private fitToMap(): void {
    const m = this.map;
    if (this.layer !== null && !m.events?.[this.layer]) this.layer = null;
    if (this.pick?.kind === 'objective' && !m.objectives?.[this.pick.index]) this.pick = null;
    if (this.pick?.kind === 'aiTarget' && !aiOrderHasTarget(unitAt(m, this.pick.x, this.pick.y, this.layer)?.aiOrder)) this.pick = null;
    if (this.owner !== null && !m.players[this.owner]) this.owner = this.terrain === 'hq' ? 0 : null;
    if (!m.players[this.unitOwner]) this.unitOwner = 0;
    if (this.structureOwner !== null && !m.players[this.structureOwner]) this.structureOwner = null;
    this.clampCursor();
  }

  /** Exact rules of the map (custom ones applied), for previews and checks. */
  rules(): Ruleset {
    const key = JSON.stringify(this.map.rules);
    if (this.rulesCache?.key !== key) this.rulesCache = { key, rules: resolveRuleset(this.map.rules, GAME_RULES) };
    return this.rulesCache.rules;
  }

  /** Runs a change to the map as one undo step (or as part of the current stroke). Returns whether anything changed. */
  edit(fn: (m: MapDef) => boolean | void): boolean {
    const before = this.stroke ?? JSON.stringify(this.map);
    const did = fn(this.map) !== false;
    if (!did) return false;
    if (this.stroke === null) this.push(before);
    else this.strokeChanged = true;
    this.changed();
    return true;
  }

  private push(snapshot: string): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  /**
   * A drag that paints several tiles (or typing in one dialogue box) is one undo step.
   * A stroke still open (its end never came) is closed first, so its changes keep their step.
   */
  strokeStart(): void {
    this.strokeEnd();
    this.strokeTaps = 0;
    this.stroke = JSON.stringify(this.map);
    this.strokeChanged = false;
  }

  strokeEnd(): void {
    if (this.stroke !== null && this.strokeChanged) this.push(this.stroke);
    this.stroke = null;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    this.restore(this.undoStack, this.redoStack);
  }

  redo(): void {
    this.restore(this.redoStack, this.undoStack);
  }

  /**
   * Restores the snapshot on top of `from`, keeping the current map on `to`. During a
   * drag (Ctrl+Z while painting) what the drag already changed becomes its own step
   * first, and the rest of the drag starts a new one.
   */
  private restore(from: string[], to: string[]): void {
    const dragging = this.stroke !== null;
    if (dragging) this.strokeEnd();
    const s = from.pop();
    if (s !== undefined) {
      to.push(JSON.stringify(this.map));
      this.map = JSON.parse(s) as MapDef;
      this.changed();
    }
    if (dragging) {
      this.stroke = JSON.stringify(this.map);
      this.strokeChanged = false;
    }
  }

  /** Replaces the whole map (new, opened, imported): a fresh history. */
  load(map: MapDef): void {
    this.map = map;
    this.undoStack = [];
    this.redoStack = [];
    this.layer = null;
    this.pick = null;
    // An HQ is never neutral (the brush offers no neutral HQ).
    this.owner = this.terrain === 'hq' ? 0 : null;
    this.unitOwner = 0;
    this.structureOwner = map.players.length > 1 ? 1 : null;
    this.clampCursor();
    this.dirty = false;
    this.mapVersion++;
    this.touch();
  }

  clampCursor(): void {
    this.cursor = [Math.min(this.cursor[0], this.map.width - 1), Math.min(this.cursor[1], this.map.height - 1)];
  }

  /** Applies the current tool (or the objective pick) to a tile. */
  tap(x: number, y: number): void {
    this.cursor = [x, y];
    if (this.pick?.kind === 'objective') {
      this.pickTile(this.pick.index, x, y);
      return;
    }
    if (this.pick?.kind === 'aiTarget') {
      this.pickAiTarget(this.pick.x, this.pick.y, x, y);
      return;
    }
    if (this.tool === 'select') {
      this.selectTap(x, y);
      return;
    }
    const m = this.map;
    const did = this.edit(() => {
      switch (this.tool) {
        case 'terrain':
          return this.fill
            ? fillArea(m, x, y, this.terrain, isProperty(this.terrain) ? this.owner : null) > 0
            : paintTile(m, x, y, this.terrain, isProperty(this.terrain) ? this.owner : null);
        case 'unit': {
          // A unit dropped on a transport of its army that carries it boards it (nothing when full);
          // otherwise it replaces what is there.
          const tr = unitAt(m, x, y, this.layer);
          const rules = this.rules();
          return tr && tr.owner === this.unitOwner && rules.units[tr.type]?.carries?.types.includes(this.unitType)
            ? boardUnit(m, rules, x, y, this.unitType, this.unitOwner, this.unitHp, this.layer)
            : placeUnit(m, x, y, this.unitType, this.unitOwner, this.unitHp, this.layer);
        }
        case 'structure':
          return placeStructure(m, this.structure, x, y, this.structureOwner, this.facing);
        case 'erase':
          return eraseAt(m, x, y, this.layer);
      }
    });
    if (!did) this.touch();
  }

  /** Objective tile picking: a reach objective takes the tile, a capture one toggles it, protect takes the unit there. */
  private pickTile(index: number, x: number, y: number): void {
    if (!this.map.objectives?.[index]) {
      this.pick = null;
      this.touch();
      return;
    }
    const did = this.edit((m) => {
      const ob = m.objectives?.[index];
      if (!ob) return false;
      if (ob.type === 'reach') {
        if (ob.x === x && ob.y === y) return false;
        ob.x = x;
        ob.y = y;
      } else if (ob.type === 'capture') {
        const i = ob.tiles.findIndex((t) => t.x === x && t.y === y);
        if (i >= 0) ob.tiles.splice(i, 1);
        else ob.tiles.push({ x, y });
      } else if (ob.type === 'protectUnit') {
        const u = m.units.findIndex((p) => p.x === x && p.y === y);
        const unit = m.units[u];
        if (!unit || u === ob.unit) return false;
        ob.unit = u;
        ob.player = unit.owner;
      } else {
        return false;
      }
    });
    if (!did) this.touch();
  }

  /** The unit on (ux, uy) heads for the tapped tile; then the cursor goes back to the unit. */
  private pickAiTarget(ux: number, uy: number, x: number, y: number): void {
    this.pick = null;
    this.cursor = [ux, uy];
    const did = this.edit((m) => {
      const u = unitAt(m, ux, uy, this.layer);
      return !!u && setTarget(u, x, y);
    });
    if (!did) this.touch();
  }

  /** The standing order of the unit under the cursor (null: the computer draws one). */
  setUnitOrder(order: number | null): void {
    const [x, y] = this.cursor;
    this.edit((m) => {
      const u = unitAt(m, x, y, this.layer);
      return !!u && setOrder(u, order, x, y);
    });
  }

  /** Starts picking the target of the unit under the cursor (orders 8-10). */
  startAiTargetPick(): void {
    const [x, y] = this.cursor;
    if (!aiOrderHasTarget(unitAt(this.map, x, y, this.layer)?.aiOrder)) return;
    this.pick = { kind: 'aiTarget', x, y };
    this.touch();
  }

  /** Removes an objective; picking goes on with the same objective (now one place up), or stops when it was this one. */
  removeObjective(index: number): boolean {
    return this.edit((m) => {
      if (!m.objectives?.[index]) return false;
      m.objectives.splice(index, 1);
      if (!m.objectives.length) delete m.objectives;
      if (this.pick?.kind === 'objective' && this.pick.index >= index) this.pick = this.pick.index === index ? null : { ...this.pick, index: this.pick.index - 1 };
    });
  }

  /** Tiles the pick uses (drawn highlighted): the objective's, or the unit's current target. */
  pickedTiles(): [number, number][] {
    if (this.pick?.kind === 'aiTarget') {
      const target = unitAt(this.map, this.pick.x, this.pick.y, this.layer)?.aiTarget;
      return target ? [[target.x, target.y]] : [];
    }
    const o: Objective | undefined = this.pick ? this.map.objectives?.[this.pick.index] : undefined;
    if (!o) return [];
    if (o.type === 'reach') return [[o.x, o.y]];
    if (o.type === 'capture') return o.tiles.map((t) => [t.x, t.y]);
    if (o.type === 'protectUnit') {
      const u = this.map.units[o.unit];
      return u ? [[u.x, u.y]] : [];
    }
    return [];
  }

  hover(x: number, y: number): void {
    if (this.cursor[0] === x && this.cursor[1] === y) return;
    this.cursor = [x, y];
    this.touch();
  }

  moveCursor(dx: number, dy: number): void {
    const x = Math.max(0, Math.min(this.map.width - 1, this.cursor[0] + dx));
    const y = Math.max(0, Math.min(this.map.height - 1, this.cursor[1] + dy));
    this.cursor = [x, y];
    this.follow = true;
    this.touch();
  }

  /** The camera should keep the cursor on screen (keyboard, gamepad). */
  follow = false;

  confirm(): void {
    this.tap(this.cursor[0], this.cursor[1]);
  }

  /** Leaves (first found) tile picking, paste mode, the selection or the event layer; false when there was nothing to leave. */
  cancel(): boolean {
    if (this.pick) {
      this.pick = null;
    } else if (this.pasting) {
      this.pasting = false;
    } else if (this.tool === 'select' && this.selection) {
      this.selection = null;
      this.selecting = false;
    } else if (this.layer !== null) {
      this.layer = null;
    } else {
      return false;
    }
    this.touch();
    return true;
  }

  /** Shoulder buttons / Tab: next or previous brush of the current tool. */
  cycleUnit(dir: 1 | -1): void {
    const step = <T>(list: readonly T[], v: T) => list[(list.indexOf(v) + dir + list.length) % list.length]!;
    if (this.tool === 'terrain') this.terrain = step(BRUSH_TERRAINS, this.terrain);
    else if (this.tool === 'unit') this.unitType = step(this.unitTypes(), this.unitType);
    else if (this.tool === 'structure') this.structure = step(STRUCTURE_TYPES, this.structure);
    else this.tool = step(TOOLS, this.tool);
    this.touch();
  }

  /**
   * Selection tool. Paste mode: a tap pastes the copy there (once per drag).
   * Otherwise a drag selects from where it started; tapping sets one corner, then the other.
   */
  private selectTap(x: number, y: number): void {
    const dragging = this.stroke !== null;
    const first = !dragging || this.strokeTaps++ === 0;
    const clip = this.clipboard;
    if (this.pasting && clip) {
      if (first) this.edit((m) => pasteArea(m, clip, x, y, this.layer));
      this.selection = { x0: x, y0: y, x1: x + clip.width - 1, y1: y + clip.height - 1 };
      this.touch();
      return;
    }
    if (dragging ? first : !this.selecting) {
      this.selection = { x0: x, y0: y, x1: x, y1: y };
      this.selecting = !dragging;
    } else if (this.selection) {
      this.selection = { ...this.selection, x1: x, y1: y };
      this.selecting = false;
    }
    this.touch();
  }

  /** The selection clamped to the map (null when nothing is selected). */
  area(): Area | null {
    return this.selection && normArea(this.map, this.selection);
  }

  copy(): boolean {
    const a = this.area();
    if (!a) return false;
    this.clipboard = copyArea(this.map, a, this.layer);
    this.touch();
    return true;
  }

  cut(): boolean {
    if (!this.copy()) return false;
    this.clearSelection();
    return true;
  }

  clearSelection(): void {
    const a = this.area();
    if (a) this.edit((m) => clearArea(m, a, this.layer));
  }

  /** Paste mode: the copy follows the cursor, each tap pastes it. */
  startPaste(): void {
    if (!this.clipboard) return;
    this.tool = 'select';
    this.pasting = true;
    this.selecting = false;
    this.touch();
  }

  /** Takes the i-th loaded unit out of the transport under the cursor. */
  unload(i: number): void {
    const [x, y] = this.cursor;
    this.edit((m) => unloadCargo(m, x, y, i, this.layer));
  }

  /** Long press / right click / I: eyedropper, the brush takes what is on the tile. */
  showInfo(x: number, y: number): void {
    const m = this.map;
    const u = unitAt(m, x, y, this.layer);
    const st = structureAt(m, x, y);
    if (u) {
      this.tool = 'unit';
      this.unitType = u.type;
      this.unitOwner = u.owner;
      this.unitHp = u.hp ?? 100;
    } else if (st) {
      this.tool = 'structure';
      this.structure = st.type;
      this.structureOwner = st.owner ?? null;
      if (st.facing) this.facing = st.facing;
    } else {
      const tile = m.tiles[y * m.width + x];
      if (!tile) return;
      this.tool = 'terrain';
      this.terrain = tile.terrain;
      if (isProperty(tile.terrain)) this.owner = tile.owner ?? null;
    }
    this.cursor = [x, y];
    this.touch();
  }

  /** Drag paints (mouse always with a brush; touch when chosen) instead of moving the map. */
  paintDrag(pointerType: string): boolean {
    if (this.pick || this.tool === 'structure' || (this.tool === 'terrain' && this.fill)) return false;
    return pointerType === 'mouse' || this.touchPaint;
  }

  /** Unit types the map's rules have (the base game and the units taken from other games). */
  unitTypes(): UnitTypeId[] {
    const r = this.rules();
    return UNIT_TYPES.filter((u) => r.units[u]);
  }

  /** Footprint of the structure brush, for the cursor. */
  brushSize(): [number, number] {
    if (this.tool === 'select' && this.pasting && this.clipboard) return [this.clipboard.width, this.clipboard.height];
    return this.tool === 'structure' ? STRUCTURE_SIZE[this.structure] : [1, 1];
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.pick = null;
    this.pasting = false;
    this.selecting = false;
    this.touch();
  }
}
