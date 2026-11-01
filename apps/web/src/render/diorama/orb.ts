import {
  CanvasTexture,
  CircleGeometry,
  ConeGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NearestFilter,
  OrthographicCamera,
  RingGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  type BufferGeometry,
  type Material,
  type WebGLRenderer,
} from 'three';
import { TILT_PER_PX, TURN_PER_PX, type Orbit } from './orbit.js';
import { aimCamera } from './rig.js';

/**
 * The free camera's orb, at the bottom right of the board: a lit globe on a compass ring, seen
 * from the camera's own side (it turns and tilts as the view does, its north mark where the
 * board's north is), framed by four arrows that stay put. A thumb or the mouse dragging it turns
 * the view (`Orbit.drag`), a flick glides on, a double tap goes back to the balanced angle.
 * It is drawn in the board's own canvas, a last small pass in its corner (no other canvas, no
 * full-screen pass); a transparent button over that corner takes the touches, so the board
 * around it keeps all of its own.
 */

/** The orb's half size in its own units (the arrows reach 1.95, the plate 2). */
const HALF = 2.05;
/** Milliseconds two taps may be apart to make a double tap, and pixels a tap may move. */
const DOUBLE_TAP_MS = 320;
const TAP_PX = 6;
/** Milliseconds a drag's speed is averaged over, and how old the last move may be for a flick. */
const SPEED_MS = 60;
const FLICK_MS = 80;

/** Our own colours (15-bit, as the games' palettes): the globe's sea and grid, the ring, north, the arrows, the plate. */
const SEA = '#2858a0';
const SEA_DEEP = '#204888';
const GRID = '#88c0f0';
const RING = 0xd8d0b8;
const NORTH = 0xe03828;
const ARROW = 0xf8b020;
const PLATE = 0x181830;
const RIM = 0x384050;

export class CameraOrb {
  /** The button over the orb's corner: it takes the touches and names the orb for screen readers. */
  readonly el = document.createElement('button');
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-HALF, HALF, HALF, -HALF, 0.1, 20);
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: Material[] = [];
  private readonly globeMap = globeTexture();
  /** Where it is drawn: CSS pixels from the canvas's left and bottom edges. */
  private readonly at = { x: 0, y: 0, size: 0 };
  private readonly full = new Vector2();
  private shown = false;
  private drag: { id: number; x: number; y: number; moved: number; time: number; speedX: number; speedY: number } | null = null;
  private lastTap = -Infinity;

  constructor(
    private readonly host: HTMLElement,
    private readonly orbit: Orbit,
    private readonly label: () => string,
  ) {
    this.el.type = 'button';
    this.el.className = 'camera-orb';
    this.el.dataset.cmd = 'cameraOrb';
    this.el.hidden = true;
    host.append(this.el);
    this.build();
    this.el.addEventListener('pointerdown', this.down);
    this.el.addEventListener('pointermove', this.move);
    this.el.addEventListener('pointerup', this.up);
    this.el.addEventListener('pointercancel', this.up);
    this.el.addEventListener('contextmenu', noMenu);
  }

  /** Shows or hides the orb (the free camera only, nothing covering the board). */
  show(on: boolean): void {
    if (on === this.shown) return;
    this.shown = on;
    this.el.hidden = !on;
    if (!on) this.drag = null;
    else {
      this.el.setAttribute('aria-label', this.label());
      this.place();
    }
  }

  /** Measures where its button stands over the canvas (after a layout change). */
  place(): void {
    if (!this.shown) return;
    const box = this.host.getBoundingClientRect();
    const r = this.el.getBoundingClientRect();
    this.at.x = r.left - box.left;
    this.at.y = box.bottom - r.bottom;
    this.at.size = Math.min(r.width, r.height);
  }

  /** Draws the orb seen from the camera's turn `yaw` and tilt `pitch` (radians) over what `renderer` drew. */
  render(renderer: WebGLRenderer, yaw: number, pitch: number): void {
    if (!this.shown || !this.at.size) return;
    aimCamera(this.camera, 0, 0, yaw, pitch, 8);
    this.camera.updateMatrixWorld();
    const { x, y, size } = this.at;
    renderer.setRenderTarget(null);
    renderer.setViewport(x, y, size, size);
    renderer.setScissor(x, y, size, size);
    renderer.setScissorTest(true);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = true;
    renderer.setScissorTest(false);
    const full = renderer.getSize(this.full);
    renderer.setViewport(0, 0, full.x, full.y);
  }

  private readonly down = (e: PointerEvent) => {
    if (this.drag) return;
    e.preventDefault();
    this.el.setPointerCapture(e.pointerId);
    // A touch catches a gliding view.
    this.orbit.turn(0, 0);
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, time: e.timeStamp, speedX: 0, speedY: 0 };
  };

  private readonly move = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    const dt = Math.max(1, e.timeStamp - d.time);
    // The speed of the last moments, for the flick.
    const k = Math.min(1, dt / SPEED_MS);
    d.speedX += (dx / dt - d.speedX) * k;
    d.speedY += (dy / dt - d.speedY) * k;
    d.x = e.clientX;
    d.y = e.clientY;
    d.time = e.timeStamp;
    d.moved += Math.hypot(dx, dy);
    this.orbit.drag(dx, dy);
  };

  private readonly up = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    if (d.moved < TAP_PX && e.type === 'pointerup') {
      if (e.timeStamp - this.lastTap < DOUBLE_TAP_MS) {
        this.orbit.reset();
        this.lastTap = -Infinity;
      } else this.lastTap = e.timeStamp;
      return;
    }
    this.lastTap = -Infinity;
    if (e.timeStamp - d.time < FLICK_MS) this.orbit.fling(d.speedX * TURN_PER_PX, d.speedY * TILT_PER_PX);
  };

  /** The globe and its compass ring (turning with the view), the arrows and the plate (facing the screen), the light from the top left. */
  private build(): void {
    const lambert = (color: number, map: CanvasTexture | null = null) => this.own(new MeshLambertMaterial({ color, map }));
    const world = new Group();
    world.add(new Mesh(this.geometry(new SphereGeometry(1, 24, 16)), lambert(0xffffff, this.globeMap)));
    const ring = new Mesh(this.geometry(new TorusGeometry(1.26, 0.1, 6, 40)), lambert(RING));
    ring.rotation.x = Math.PI / 2;
    world.add(ring);
    // North on the ring, pointing out (the board's north: -z); a small stud at each other point.
    const north = new Mesh(this.geometry(new ConeGeometry(0.2, 0.42, 4)), lambert(NORTH));
    north.position.set(0, 0, -1.48);
    north.rotation.x = -Math.PI / 2;
    world.add(north);
    const stud = this.geometry(new SphereGeometry(0.11, 6, 4));
    for (const [sx, sz] of [[1, 0], [0, 1], [-1, 0]] as const) {
      const m = new Mesh(stud, lambert(RING));
      m.position.set(sx * 1.26, 0.08, sz * 1.26);
      world.add(m);
    }
    this.scene.add(world, this.camera, new HemisphereLight(0xe8eeff, 0x405070, 1.1));
    const sun = new DirectionalLight(0xfff0d8, 1.6);
    // From the screen's top left, in front: the light of the games' drawings.
    sun.position.set(-1.2, 1.4, 2);
    this.camera.add(sun);
    // The frame, fixed on the screen: four arrows round the globe, on a dark round plate.
    const arrow = this.geometry(new ConeGeometry(0.18, 0.26, 4));
    for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const m = new Mesh(arrow, lambert(ARROW));
      m.position.set(ax * 1.82, ay * 1.82, -4);
      m.rotation.z = Math.atan2(ay, ax) - Math.PI / 2;
      this.camera.add(m);
    }
    const plate = new Mesh(this.geometry(new CircleGeometry(1.98, 32)), this.own(new MeshBasicMaterial({ color: PLATE, transparent: true, opacity: 0.55, depthWrite: false })));
    const rim = new Mesh(this.geometry(new RingGeometry(1.9, 2, 32)), this.own(new MeshBasicMaterial({ color: RIM, depthWrite: false })));
    plate.position.z = rim.position.z = -12;
    plate.renderOrder = rim.renderOrder = -1;
    this.camera.add(plate, rim);
  }

  private geometry<G extends BufferGeometry>(g: G): G {
    this.geometries.push(g);
    return g;
  }

  private own<M extends Material>(m: M): M {
    this.materials.push(m);
    return m;
  }

  dispose(): void {
    this.el.remove();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.globeMap.dispose();
  }
}

const noMenu = (e: Event) => e.preventDefault();

/** Our own pixel drawing of the globe (wrapped round the sphere): sea in two bands, a grid of meridians and parallels. */
function globeTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 16;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = SEA;
    ctx.fillRect(0, 0, 32, 8);
    ctx.fillStyle = SEA_DEEP;
    ctx.fillRect(0, 8, 32, 8);
    ctx.fillStyle = GRID;
    for (let x = 0; x < 32; x += 4) ctx.fillRect(x, 1, 1, 14);
    for (const y of [4, 8, 12]) ctx.fillRect(0, y, 32, 1);
  }
  const t = new CanvasTexture(c);
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.colorSpace = SRGBColorSpace;
  return t;
}
