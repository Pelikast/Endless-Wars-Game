/** A rectangle on the screen, in CSS pixels from the board's top-left corner. */
export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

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
  /** Screen space covered by the interface at the top and bottom. */
  insetTop = 0;
  insetBottom = 0;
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

  get minTileDev(): number {
    return this.snap(16 * this.dpr, 1);
  }

  get maxTileDev(): number {
    return this.snap(160 * this.dpr, -1);
  }

  resize(w: number, h: number, dpr: number): void {
    const cx = (this.viewW / 2 - this.x) / this.tile;
    const cy = (this.viewH / 2 - this.y) / this.tile;
    const css = this.tile;
    this.dpr = dpr;
    this.tileDev = Math.min(this.maxTileDev, Math.max(this.minTileDev, css * dpr));
    this.viewW = w;
    this.viewH = h;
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

  /** Largest tile size (device px) that shows the whole map, within sane bounds. */
  get fitTileDev(): number {
    const css = Math.min(this.viewW / this.mapW, this.availH / this.mapH, 72);
    return Math.max(this.minTileDev, this.snap(css * this.dpr, -1));
  }

  /** Zooms out to `fitTileDev` and centres the map. */
  fit(): void {
    const availH = this.availH;
    this.tileDev = this.fitTileDev;
    this.x = (this.viewW - this.mapW * this.tile) / 2;
    this.y = this.insetTop + (availH - this.mapH * this.tile) / 2;
    this.clamp();
  }

  /** Zooms by `factor`, keeping the board point under (sx, sy) in place. */
  zoomAt(factor: number, sx: number, sy: number): void {
    const wx = (sx - this.x) / this.tile;
    const wy = (sy - this.y) / this.tile;
    const dev = Math.min(this.maxTileDev, Math.max(this.minTileDev, this.tileDev * factor));
    if (dev === this.tileDev) return;
    this.tileDev = dev;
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
    if (w + 2 * margin <= this.viewW) this.x = (this.viewW - w) / 2;
    else this.x = Math.min(margin, Math.max(this.viewW - w - margin, this.x));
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
    if (left < 0) this.x -= left;
    else if (right > this.viewW) this.x -= right - this.viewW;
    if (top < this.insetTop) this.y += this.insetTop - top;
    else if (bottom > this.viewH - this.insetBottom) this.y -= bottom - (this.viewH - this.insetBottom);
    this.clamp();
  }
}
