import { Container, Graphics } from 'pixi.js';
import { shownHp } from '@awm/engine';
import { previewState } from '../editor/doc.js';
import type { Editor } from '../editor/editor.js';
import { drawCursor } from './board.js';
import type { Camera } from './camera.js';
import { facesRight } from './heading.js';
import type { BoardTheme } from './theme.js';

/**
 * Draws the map being edited with the same theme as games (the ROM's
 * graphics when they are there): terrain, structures, units, the units of
 * the event being edited (faded map units), objective tiles and the cursor.
 */
export class EditorBoard {
  readonly root = new Container();
  private terrain = new Container();
  private units = new Container();
  private overlay = new Graphics();
  private grid = new Graphics();
  private cursorG = new Graphics();
  private size = 0;
  private key = '';
  private overlayVersion = -1;
  private clock = 0;

  constructor(
    private theme: BoardTheme,
    private camera: Camera,
    private ed: Editor,
  ) {
    this.root.addChild(this.terrain, this.grid, this.units, this.overlay, this.cursorG);
  }

  frame(dt: number): void {
    this.clock += dt;
    const size = this.camera.drawTile;
    const ed = this.ed;
    const key = `${size}|${ed.mapVersion}|${ed.layer}`;
    if (key !== this.key) {
      this.key = key;
      this.size = size;
      this.rebuild();
      this.overlayVersion = -1;
    }
    if (ed.version !== this.overlayVersion) {
      this.overlayVersion = ed.version;
      this.drawOverlay();
    }
    const g = this.cursorG;
    g.clear();
    const [w, h] = ed.brushSize();
    drawCursor(g, ed.cursor[0], ed.cursor[1], w, h, size, this.clock);
    this.root.scale.set(this.camera.tile / size);
    this.root.position.set(this.camera.x, this.camera.y);
  }

  private rebuild(): void {
    const ed = this.ed;
    const m = ed.map;
    const size = this.size;
    const s = previewState(m, ed.rules());
    const armies = s.players.map((p) => p.army);
    for (const c of this.terrain.removeChildren()) c.destroy({ children: true });
    this.terrain.addChild(this.theme.terrain(s, armies, size, m.landscape));
    for (const c of this.units.removeChildren()) c.destroy({ children: true });
    const draw = (list: typeof s.units, alpha: number) => {
      for (const u of list.filter((x) => x.carriedBy === null).sort((a, b) => a.y - b.y)) {
        const c = this.theme.unit(u, { army: armies[u.owner] ?? '', shownHp: shownHp(u.hp), done: false, dived: false, capturing: false, loaded: u.cargo.length > 0, faceRight: facesRight(u.owner) }, size);
        c.position.set(u.x * size, u.y * size);
        c.alpha = alpha;
        this.units.addChild(c);
      }
    };
    const event = ed.layer !== null ? m.events?.[ed.layer] : undefined;
    draw(s.units, event ? 0.35 : 1);
    if (event?.units?.length) draw(previewState({ ...m, units: event.units }, ed.rules()).units, 1);
    // Faint tile grid: easier to count tiles while building.
    const g = this.grid;
    g.clear();
    for (let x = 1; x < m.width; x++) g.moveTo(x * size, 0).lineTo(x * size, m.height * size);
    for (let y = 1; y < m.height; y++) g.moveTo(0, y * size).lineTo(m.width * size, y * size);
    g.stroke({ width: 1, color: 0x000000, alpha: 0.12 });
  }

  private drawOverlay(): void {
    const g = this.overlay;
    g.clear();
    const size = this.size;
    const a = this.ed.tool === 'select' && !this.ed.pasting ? this.ed.area() : null;
    if (a) {
      const [x, y, w, h] = [a.x0 * size, a.y0 * size, (a.x1 - a.x0 + 1) * size, (a.y1 - a.y0 + 1) * size];
      g.rect(x, y, w, h).fill({ color: 0x4aa3ff, alpha: 0.18 });
      g.rect(x + 1, y + 1, w - 2, h - 2).stroke({ width: 2, color: 0x4aa3ff });
    }
    for (const [x, y] of this.ed.pickedTiles()) {
      g.rect(x * size, y * size, size, size).fill({ color: 0xffcc00, alpha: 0.35 });
      g.rect(x * size + 1, y * size + 1, size - 2, size - 2).stroke({ width: 2, color: 0xffcc00 });
    }
  }
}
