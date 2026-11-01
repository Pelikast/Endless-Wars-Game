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
import { BASE_Y } from '../terrain.js';
import { BattleSet } from './set.js';

/** The table's side, and its back edge (tiles, just behind the backdrops: `backdrop.ts`; the sky shows beyond it). */
const TABLE = 400;
const TABLE_BACK = -2.4;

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
    this.el.append(this.canvas, this.hud);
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
    this.table.receiveShadow = true;
    // The table ends under the backdrop: beyond it, over the table's edge, the sky shows.
    this.table.scale.set(TABLE, TABLE, 1);
    this.table.position.set(0, BASE_Y, TABLE_BACK + TABLE / 2);
    this.scene.fog = new Fog(0x000000, 40, 120);
    // The camera carries the sky (`sky.ts`).
    this.scene.add(this.table, this.lights.group, this.particles.points, this.camera);
  }

  /** A battle shown in the theatre; it plays the battle screen's own timeline (`BattleScene`). */
  show(kit: BattleKit, spec: BattleSpec, sound: (seq: number) => void, theme: BoardTheme, game: GameState, drawnShadow: readonly [number, number, number] | undefined): BattleSet {
    this.resize();
    this.current?.ended();
    this.current = new BattleSet(this, kit, spec, sound, theme, game, drawnShadow);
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
