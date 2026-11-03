import type { BattleHud, BattleKit } from '@awm/rom';
import { shownHp } from '@awm/engine';
import { backgroundShift, paintBackground } from './background.js';
import { globeFill, hpFigure, paintPanel } from './panel.js';
import { ARMY_COLOURS } from './pictures.js';
import { H, screenPoint, W } from './screen.js';
import { battleLandscape, type BattleSideSpec, type BattleSpec } from './spec.js';
import type { BattleSideView, BattleView } from './view.js';
import { BattleWeather } from './weather.js';

/**
 * Paints the battle screen of Dual Strike on its 256x192 canvas from what the battle's
 * timeline shows (`BattleView`): each side's half (background, figures, projectiles, effects,
 * the CO's line) sliding in from its edge and shaking with the hits, then the panels with the
 * HP and the faces. Without its world (`world` false) it paints only what lies over the
 * battlefield (panels, faces, lines) on a clear canvas, for the HD-2D battle drawn beneath.
 */
export class BattlePainter {
  private grounds: (HTMLCanvasElement | null)[] = [null, null];
  private groundAt = [-1, -1];
  /** Per side: the panel drawn for its HP figure and globe, the key it was drawn for. */
  private panels: { key: string; c: HTMLCanvasElement }[] = [];
  /** The weather falling over the battlefield (none in clear skies, nor under the HD-2D battle, which has its own). */
  private readonly weather: BattleWeather | null;

  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly kit: BattleKit,
    private readonly spec: BattleSpec,
    private readonly world = true,
  ) {
    ctx.imageSmoothingEnabled = false;
    const w = spec.weather ?? 'clear';
    this.weather = world && w !== 'clear' ? new BattleWeather(kit.weather, w) : null;
  }

  paint(view: BattleView): void {
    const ctx = this.ctx;
    ctx.save();
    if (this.world) {
      ctx.fillStyle = '#101018';
      ctx.fillRect(0, 0, W, H);
    } else ctx.clearRect(0, 0, W, H);
    view.sides.forEach((side, i) => {
      const off = (1 - view.open) * 128 * (i === 0 ? -1 : 1);
      ctx.save();
      ctx.beginPath();
      ctx.rect(i * 128 + 1, 0, 126, this.kit.hud ? H : 160);
      ctx.clip();
      ctx.translate(Math.round(off + (side.shake ? ((side.shake % 4) - 1.5) * 1.5 : 0)), 0);
      this.paintSide(view, side, i as 0 | 1);
      ctx.restore();
    });
    const hud = this.kit.hud;
    if (hud) this.paintPanels(view, hud);
    else this.paintHud(view);
    ctx.restore();
  }

  private paintSide(view: BattleView, side: BattleSideView, i: 0 | 1): void {
    const ctx = this.ctx;
    const x0 = i * 128;
    if (this.world) {
      ctx.drawImage(this.background(view, i, side), x0, 0);
      // Side 0 faces right (drawn mirrored), side 1 faces left.
      for (const p of side.pieces) {
        const [sx, sy] = screenPoint(i, side.air, side.lift, p.d, p.y, p.z);
        ctx.globalAlpha = p.alpha;
        ctx.save();
        ctx.translate(Math.round(sx), Math.round(sy));
        ctx.scale(i === 0 ? -p.scale : p.scale, p.scale);
        ctx.drawImage(p.picture.c, p.ox - p.picture.ox, p.oy - p.picture.oy);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      this.weather?.paint(ctx, view.t);
    }
    // The CO's line once the fight is over: a bubble under the figures, over them in the air.
    const said = side.line;
    if (said && view.saying) {
      const y = side.air ? 6 : 124;
      ctx.drawImage(said.bubble, x0 + 32, y);
      ctx.drawImage(said.line, x0 + 32, y);
    }
  }

  /** Side `i`'s background, repainted only when it has scrolled (`paintBackground`). */
  private background(view: BattleView, i: 0 | 1, side: BattleSideView): HTMLCanvasElement {
    const shift = backgroundShift(side.spec, view.t);
    const cached = this.grounds[i];
    if (cached && this.groundAt[i] === shift) return cached;
    const c = cached ?? document.createElement('canvas');
    paintBackground(c, this.kit, battleLandscape(this.spec), side.spec, i, shift, side.rail);
    this.grounds[i] = c;
    this.groundAt[i] = shift;
    return c;
  }

  /**
   * The game's side panels (`paintPanel`) with the face in the corner. HP drains over 20 frames plus one per 5 HP lost
   * (`Battle_ShowQuote`). The panels come in from the screen's edges a column at a time
   * (`Battle_UpdateHud`).
   */
  private paintPanels(view: BattleView, hud: BattleHud): void {
    const ctx = this.ctx;
    const n = Math.round(view.open * 15);
    if (n <= 0) return;
    view.sides.forEach((side, i) => {
      const { hpBefore, hpAfter } = side.spec;
      const lost = hpBefore - hpAfter;
      const frames = Math.floor(lost / 5) + 20;
      const hp = side.impact >= 0 && lost > 0 ? Math.max(hpAfter, Math.round(hpBefore - (lost * Math.min(frames, view.t - side.impact)) / frames)) : hpBefore;
      const panel = this.panel(hud, i as 0 | 1, hp, side.air, side.spec);
      const dx = (15 - n) * 8 * (i === 0 ? -1 : 1);
      const face = side.faces;
      if (face) {
        const pic = view.ending ? face.end : face.start;
        const fx = (i === 0 ? 0 : 27 * 8) + dx;
        const fy = side.air ? 18 * 8 : 0;
        ctx.drawImage(face.back, fx, fy);
        ctx.drawImage(pic, fx, fy);
      }
      ctx.drawImage(panel, i * 128 + dx, 0);
    });
  }

  /** One side's half of the panel layer (128x192), repainted when its HP figure or globe changes. */
  private panel(hud: BattleHud, i: 0 | 1, hp: number, air: boolean, spec: BattleSideSpec): HTMLCanvasElement {
    const fill = globeFill(hp);
    const figure = hpFigure(hp);
    const key = `${fill},${figure},${air}`;
    const old = this.panels[i];
    if (old?.key === key) return old.c;
    const c = old?.c ?? document.createElement('canvas');
    paintPanel(c, hud, i, fill, figure, air, spec);
    this.panels[i] = { key, c };
    return c;
  }

  /** Our own panel for kits without the game's (read before it was extracted): HP figure and bar. */
  private paintHud(view: BattleView): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#1c1f2a';
    ctx.fillRect(0, 160, W, 32);
    if (this.world) {
      ctx.fillStyle = '#000';
      ctx.fillRect(127, 0, 2, 160);
    }
    view.sides.forEach((side, i) => {
      const hp = side.impact >= 0 ? Math.max(shownHp(side.spec.hpAfter), Math.ceil(shownHp(side.spec.hpBefore) - (view.t - side.impact) / 4)) : shownHp(side.spec.hpBefore);
      const face = side.faces;
      ctx.globalAlpha = view.open;
      if (face) {
        // The face in its round frame, in the corner of its side (Co_LoadMoodPicture).
        const pic = view.ending ? face.end : face.start;
        const fx = i === 0 ? 0 : W - 40;
        ctx.drawImage(face.back, fx, 144);
        ctx.drawImage(pic, fx, 144);
      }
      const x = i === 0 ? (face ? 44 : 8) : 136;
      ctx.fillStyle = ARMY_COLOURS[side.spec.army] ?? '#999';
      ctx.fillRect(x - 4, 166, 4, 20);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 16px monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${hp}`, x + 4, 177);
      const per = face ? 5.6 : 8;
      const bar = x + (face ? 24 : 28);
      ctx.fillStyle = '#3a3f52';
      ctx.fillRect(bar, 172, per * 10, 10);
      ctx.fillStyle = hp > 6 ? '#5ad25a' : hp > 3 ? '#e8c830' : '#e85a3c';
      ctx.fillRect(bar, 172, hp * per, 10);
      ctx.globalAlpha = 1;
    });
  }
}
