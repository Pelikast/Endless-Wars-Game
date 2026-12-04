/** A rectangle on the screen, in CSS pixels from the board's top-left corner. */
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** How the board frames the map: all of it, or close (tiles a finger can aim at, or the player's own zoom). */
export type Zoom = 'whole' | 'close';

/**
 * CSS pixels per tile a fingertip aims at reliably: about Apple's 44-point touch target. The art's
 * whole scales put the close view just above it on the usual phones: 42.7 px at 3 device pixels per
 * CSS pixel (8 per art pixel; 32 px was still hard to hit, 48 px showed under 9 columns upright),
 * 40 px at 2, 48 px at 1.
 */
export const FINGER_TILE = 40;
/** The farthest a pinch zooms out (CSS px per tile) when the whole map is bigger at that size: a map too big for it still fits whole. */
const MIN_TILE = 16;
/** The closest the board zooms in, and the largest tile the whole map is shown at (CSS px). */
const MAX_TILE = 160;
const MAX_FIT_TILE = 72;

/**
 * Camera over the board, in CSS pixels. The zoom is free (a pinch follows the
 * fingers exactly); the board is drawn at the nearest allowed tile size
 * (`drawTile`: a whole multiple of the theme's pixels in device pixels, so
 * the sprites stay sharp) and scaled by the small rest. The offset snaps to
 * device pixels.
 */
export class Camera {
  /** Screen position (CSS px) of the map's top-left corner. */
  x = 0;
  y = 0;
  /** Device pixels per tile (any value: the zoom is free). */
  tileDev = 48;
  viewW = 1;
  viewH = 1;
  /** Screen space covered by the interface at the top and bottom, and by the screen's rounded corners and notch at the sides. */
  insetTop = 0;
  insetBottom = 0;
  insetLeft = 0;
  insetRight = 0;
  /**
   * Room (CSS px) the board's bottom-right controls take from the right edge (the HD-2D camera's orb,
   * the whole-map button): a map the screen does not hold whole may be pulled that much past the
   * edge, so its last columns come out from under them.
   */
  cornerReach = 0;
  /**
   * The whole map is framed (`show`), and stays so through resizes (a phone turned, the bars
   * redrawn); any zoom leaves it.
   */
  whole = false;
  /** The close view's tile (CSS px): a finger's at first, then the zoom the player left before asking for the whole map. */
  private closeTile = 0;
  /**
   * Set while the HD-2D board films this view turned any way: it keeps the board
   * on its screen itself (`render/diorama/rig.ts`), so here only the middle of the view stays on
   * the map (keeping the flat screen's edges would block a pan the turned view allows).
   */
  loose = false;

  constructor(
    public dpr: number,
    public mapW: number,
    public mapH: number,
    /** Pixel-art themes: tiles are a whole multiple of this many device pixels (crisp scaling). */
    public step = 1,
  ) {}

  /** Nearest allowed tile size to `dev`, rounded down, up or to the nearest. */
  private snap(dev: number, dir: -1 | 0 | 1 = 0): number {
    const k = dir < 0 ? Math.floor(dev / this.step) : dir > 0 ? Math.ceil(dev / this.step) : Math.round(dev / this.step);
    return Math.max(1, k) * this.step;
  }

  /** CSS pixels per tile. */
  get tile(): number {
    return this.tileDev / this.dpr;
  }

  /** CSS pixels per tile the board is drawn at: the allowed size nearest to the zoom. */
  get drawTile(): number {
    return this.snap(this.tileDev) / this.dpr;
  }

  /** The farthest zoom: `MIN_TILE`, or less when the whole map needs it (a pinch can always see all of it). */
  get minTileDev(): number {
    return Math.min(this.snap(MIN_TILE * this.dpr, 1), this.fitTileDev);
  }

  get maxTileDev(): number {
    return this.snap(MAX_TILE * this.dpr, -1);
  }

  /** The smallest whole scale at least `FINGER_TILE` CSS pixels wide (device px). */
  get fingerTileDev(): number {
    return Math.min(this.maxTileDev, this.snap(FINGER_TILE * this.dpr, 1));
  }

  /** The close view's tile (device px): never smaller than the whole map's, so a map that fits at a finger's size shows whole. */
  private get closeTileDev(): number {
    const dev = this.closeTile ? this.closeTile * this.dpr : this.fingerTileDev;
    return Math.max(this.fitTileDev, Math.min(this.maxTileDev, dev));
  }

  /** The whole-map control has something to do: the close view is bigger than the whole map's, or the view is not the whole map. */
  get canToggle(): boolean {
    return !this.whole || this.closeTileDev > this.fitTileDev;
  }

  resize(w: number, h: number, dpr: number): void {
    const cx = (this.viewW / 2 - this.x) / this.tile;
    const cy = (this.viewH / 2 - this.y) / this.tile;
    const css = this.tile;
    this.dpr = dpr;
    this.viewW = w;
    this.viewH = h;
    this.tileDev = this.whole ? this.fitTileDev : Math.min(this.maxTileDev, Math.max(this.minTileDev, css * dpr));
    this.x = w / 2 - cx * this.tile;
    this.y = h / 2 - cy * this.tile;
    this.clamp();
  }

  screenToTile(sx: number, sy: number): [number, number] | null {
    const x = Math.floor((sx - this.x) / this.tile);
    const y = Math.floor((sy - this.y) / this.tile);
    return x >= 0 && y >= 0 && x < this.mapW && y < this.mapH ? [x, y] : null;
  }

  /** Height left to the board between the interface's bars (CSS px). */
  private get availH(): number {
    return Math.max(100, this.viewH - this.insetTop - this.insetBottom);
  }

  /** Width left to the board between the screen's safe sides (CSS px). */
  private get availW(): number {
    return Math.max(100, this.viewW - this.insetLeft - this.insetRight);
  }

  /** Largest whole scale (device px per tile) that shows the whole map between the bars, up to `MAX_FIT_TILE`. */
  get fitTileDev(): number {
    const css = Math.min(this.availW / this.mapW, this.availH / this.mapH, MAX_FIT_TILE);
    return this.snap(css * this.dpr, -1);
  }

  /** Zooms out to `fitTileDev` and centres the map. */
  fit(): void {
    this.show('whole', [this.mapW / 2, this.mapH / 2]);
  }

  /**
   * Frames the map: whole, or close (`closeTileDev`) with tile `focus` in the middle of the free
   * area. Along an axis the map fits at that size, it is centred instead; along one it does not,
   * the view stops at its edges (the margin past them is for pans, not a band to start with).
   */
  show(zoom: Zoom, focus: readonly [number, number]): void {
    this.tileDev = zoom === 'whole' ? this.fitTileDev : this.closeTileDev;
    // A map that fits at the close size is the whole map, and stays framed so.
    this.whole = this.tileDev === this.fitTileDev;
    const t = this.tile;
    const place = (tiles: number, start: number, room: number, at: number) => {
      const size = tiles * t;
      if (size <= room) return start + (room - size) / 2;
      return Math.min(start, Math.max(start + room - size, start + room / 2 - (Math.floor(at) + 0.5) * t));
    };
    this.x = place(this.mapW, this.insetLeft, this.availW, focus[0]);
    this.y = place(this.mapH, this.insetTop, this.availH, focus[1]);
    this.clamp();
  }

  /** The whole-map control: the whole map, or back to the close view (the zoom the player left) around `focus`. */
  toggle(focus: readonly [number, number]): void {
    if (this.whole) return this.show('close', focus);
    if (this.tileDev > this.fitTileDev) this.closeTile = this.tile;
    this.show('whole', focus);
  }

  /** Zooms by `factor`, keeping the board point under (sx, sy) in place. */
  zoomAt(factor: number, sx: number, sy: number): void {
    const wx = (sx - this.x) / this.tile;
    const wy = (sy - this.y) / this.tile;
    const dev = Math.min(this.maxTileDev, Math.max(this.minTileDev, this.tileDev * factor));
    if (dev === this.tileDev) return;
    this.tileDev = dev;
    this.whole = false;
    this.x = sx - wx * this.tile;
    this.y = sy - wy * this.tile;
    this.clamp();
  }

  pan(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    this.clamp();
  }

  /** Keeps the map on screen: centred when it fits, otherwise no farther than a margin past its edges. */
  clamp(): void {
    if (this.loose) this.keepMiddle();
    else this.keepBoard();
    this.x = Math.round(this.x * this.dpr) / this.dpr;
    this.y = Math.round(this.y * this.dpr) / this.dpr;
  }

  private keepBoard(): void {
    const w = this.mapW * this.tile;
    const h = this.mapH * this.tile;
    const margin = this.tile;
    const top = this.insetTop;
    const bottom = this.viewH - this.insetBottom;
    const left = this.insetLeft;
    const right = this.viewW - this.insetRight;
    if (w + 2 * margin <= right - left) this.x = left + (right - left - w) / 2;
    else this.x = Math.min(left + margin, Math.max(right - w - Math.max(margin, this.cornerReach), this.x));
    if (h + 2 * margin <= bottom - top) this.y = top + (bottom - top - h) / 2;
    else this.y = Math.min(top + margin, Math.max(bottom - h - margin, this.y));
  }

  /** Keeps the middle of the view between the interface's bars on the map. */
  private keepMiddle(): void {
    const mid = (this.insetTop + this.viewH - this.insetBottom) / 2;
    this.x = Math.min(this.viewW / 2, Math.max(this.viewW / 2 - this.mapW * this.tile, this.x));
    this.y = Math.min(mid, Math.max(mid - this.mapH * this.tile, this.y));
  }

  /** Where tile (x, y) is on the screen. */
  tileRect(tx: number, ty: number): ScreenRect {
    const t = this.tile;
    return { left: this.x + tx * t, top: this.y + ty * t, right: this.x + (tx + 1) * t, bottom: this.y + (ty + 1) * t };
  }

  /** Scrolls just enough to keep a tile (plus a margin) in view. */
  ensureVisible(tx: number, ty: number, margin = 1): void {
    const t = this.tile;
    const left = (tx - margin) * t + this.x;
    const right = (tx + 1 + margin) * t + this.x;
    const top = (ty - margin) * t + this.y;
    const bottom = (ty + 1 + margin) * t + this.y;
    if (left < this.insetLeft) this.x += this.insetLeft - left;
    else if (right > this.viewW - this.insetRight) this.x -= right - (this.viewW - this.insetRight);
    if (top < this.insetTop) this.y += this.insetTop - top;
    else if (bottom > this.viewH - this.insetBottom) this.y -= bottom - (this.viewH - this.insetBottom);
    this.clamp();
  }
}
