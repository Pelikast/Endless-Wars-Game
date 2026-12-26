import { Fog, Mesh, MeshLambertMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, Scene, SRGBColorSpace, Vector2, WebGLRenderer } from 'three';
import type { GameState } from '@awm/engine';
import type { BattleKit } from '@awm/rom';
import type { BattleSpec } from '../../battle/spec.js';
import type { BoardTheme } from '../../theme.js';
import { setViewport } from '../billboard.js';
import { Lights } from '../light.js';
import { Particles } from '../particles.js';
import { Post, type Focus } from '../post.js';
import { pickQuality, type DioramaQuality } from '../quality.js';
import { FOV } from '../rig.js';
import { H, lineRows, W } from '../../battle/screen.js';
import { BASE_Y } from '../terrain.js';
import { onDevicePixel, STRIP_BOTTOM, STRIP_GAP, STRIP_TOP, type BattleScreen, type Insets } from './camera.js';
import { BattleSet } from './set.js';

/** The table's side (tiles): it fades into the room far around the blocks. */
const TABLE = 400;
/**
 * The battle screen rows each strip copies: the panels' (`STRIP_TOP`, `STRIP_BOTTOM`) and, hanging
 * over the view, the COs' lines next to their faces (ground units' under the top panels, flying
 * units' over the bottom ones).
 */
const TOP_ROWS = Math.max(STRIP_TOP, lineRows(false)[1]);
const BOTTOM_FROM = Math.min(STRIP_BOTTOM, lineRows(true)[0]);

/**
 * The HD-2D battle's theatre: its own canvas, renderer, light, particles and post-processing,
 * made once with the HD-2D board and kept from battle to battle (its shaders are compiled once),
 * where each battle builds its set (`BattleSet`): the two plinths, the flats behind, the figures.
 * The battle screen's panels (HP, faces, lines) are painted over it by the DS screen's painter,
 * crisp, in the battle screen's box.
 */
export class BattleTheatre {
  /** What a battle shows on the stage: the 3D view, and the panels over it. */
  readonly el = document.createElement('div');
  readonly hud = document.createElement('canvas');
  /** On an upright screen, the panels in two strips at the top and the bottom of the screen (copied from `hud`). */
  private readonly strips = [document.createElement('canvas'), document.createElement('canvas')] as const;
  /** An empty box over the safe area (`env(safe-area-inset-*)`), measured for the strips' places. */
  private readonly safe = document.createElement('div');
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 1, 400);
  readonly lights: Lights;
  readonly particles: Particles;
  readonly quality: DioramaQuality;
  private readonly canvas = document.createElement('canvas');
  private readonly table = new Mesh(new PlaneGeometry(1, 1), new MeshLambertMaterial({ color: 0x3a2c22 }));
  private readonly buffer = new Vector2();
  private post: Post | null;
  /** The battle on the stage (taken off when the next comes or the theatre goes). */
  private current: BattleSet | null = null;

  constructor(private readonly host: HTMLElement) {
    this.el.className = 'battle-diorama';
    this.canvas.className = 'diorama';
    this.hud.className = 'battle-scene';
    this.safe.className = 'battle-safe';
    this.el.append(this.canvas, this.hud, ...this.strips, this.safe);
    this.strips[0].height = TOP_ROWS;
    this.strips[1].height = H - BOTTOM_FROM;
    for (const s of this.strips) {
      s.className = 'battle-strip';
      s.width = W;
      s.hidden = true;
    }
    this.quality = pickQuality(host.clientWidth, host.clientHeight, matchMedia('(pointer: coarse)').matches);
    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.maxPixelRatio));
    this.lights = new Lights(this.quality.shadowMap);
    this.particles = new Particles(this.quality.particles);
    this.post = this.quality.post ? new Post(this.quality.blurScale) : null;
    this.table.rotation.x = -Math.PI / 2;
    // Shadows fall on the plinths' tops only, never beyond them on the table (as on the board).
    this.table.scale.set(TABLE, TABLE, 1);
    this.table.position.y = BASE_Y;
    this.scene.fog = new Fog(0x000000, 40, 120);
    this.scene.add(this.table, this.lights.group, this.particles.points);
  }

  /** A battle shown in the theatre; it plays the battle screen's own timeline (`BattleScene`). */
  show(kit: BattleKit, spec: BattleSpec, sound: (seq: number) => void, theme: BoardTheme, game: GameState): BattleSet {
    this.resize();
    this.current?.ended();
    this.current = new BattleSet(this, kit, spec, sound, theme, game);
    return this.current;
  }

  /** Whether a battle covers the board now (the board need not be drawn under it). */
  get covering(): boolean {
    return this.el.isConnected && !this.el.hidden;
  }

  /** The view's size in CSS pixels. */
  get viewW(): number {
    return this.host.clientWidth;
  }

  get viewH(): number {
    return this.host.clientHeight;
  }

  /** Turns the post-processing off or on (measures). */
  setPost(on: boolean): void {
    this.post?.dispose();
    this.post = on ? new Post(this.quality.blurScale) : null;
    this.resize();
  }

  /** The screen's safe area (a phone's notch and home bar), read from `safe` while the theatre is on the page; none before. */
  get insets(): Insets {
    if (!this.el.isConnected) return { top: 0, right: 0, bottom: 0, left: 0 };
    const s = this.safe;
    return { top: s.offsetTop, left: s.offsetLeft, right: this.viewW - s.offsetLeft - s.offsetWidth, bottom: this.viewH - s.offsetTop - s.offsetHeight };
  }

  resize(): void {
    this.renderer.setSize(this.viewW, this.viewH, false);
    const size = this.renderer.getDrawingBufferSize(this.buffer);
    setViewport(size.x, size.y);
    this.post?.resize(size.x, size.y);
    this.camera.aspect = this.viewW / Math.max(1, this.viewH);
    this.camera.updateProjectionMatrix();
  }

  /** The drawing buffer's height in pixels (the particles' size). */
  get bufferHeight(): number {
    return this.buffer.y;
  }

  /**
   * Shows the panels painted on `hud`: in the battle screen's box, or upright in their two strips
   * across the screen against the blocks: the top one over the boards (`above`), the bottom one
   * under the plinths (`under`; CSS pixels from the top), within the safe area; the lines' rows hang over the view.
   */
  showHud(screen: BattleScreen, above: number, under: number): void {
    this.hud.hidden = screen.upright;
    const [top, bottom] = this.strips;
    top.hidden = bottom.hidden = !screen.upright;
    if (!screen.upright) return;
    for (const s of this.strips) {
      s.style.left = `${screen.stripLeft}px`;
      s.style.width = `${W * screen.hudScale}px`;
    }
    const ratio = window.devicePixelRatio || 1;
    top.style.top = `${onDevicePixel(Math.max(screen.stripTop, above - STRIP_GAP - STRIP_TOP * screen.hudScale), ratio)}px`;
    bottom.style.top = `${onDevicePixel(Math.min(screen.stripBottom, under + STRIP_GAP) - (STRIP_BOTTOM - BOTTOM_FROM) * screen.hudScale, ratio)}px`;
    copyRows(this.hud, top, 0);
    copyRows(this.hud, bottom, BOTTOM_FROM);
  }

  /** Fogs the table beyond `distance` (the camera's from the plinths), the empty room in the lights' background colour. */
  render(distance: number, focus: Focus): void {
    const fog = this.scene.fog as Fog;
    this.scene.background = this.lights.background;
    fog.color.copy(this.lights.background);
    fog.near = distance + 6;
    fog.far = distance + 60;
    if (this.post) this.post.render(this.renderer, this.scene, this.camera, focus, 0);
    else {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.current?.ended();
    this.el.remove();
    this.post?.dispose();
    this.particles.dispose();
    this.table.geometry.dispose();
    this.table.material.dispose();
    this.renderer.dispose();
  }
}

/** Copies `from`'s rows from `row` on onto all of `to`. */
function copyRows(from: HTMLCanvasElement, to: HTMLCanvasElement, row: number): void {
  const ctx = to.getContext('2d')!;
  ctx.clearRect(0, 0, to.width, to.height);
  ctx.drawImage(from, 0, row, to.width, to.height, 0, 0, to.width, to.height);
}
