import { battleFrameBounds, paintBattleFrame, type BattleKit } from '@awm/rom';
import type { BattlePicture, BattlePiece, PieceKind } from './view.js';

/** The battle screen's pictures: each sprite frame painted once per palette, and the pieces that show them, reused frame to frame. */
export class BattlePictures {
  private readonly frames = new Map<string, BattlePicture>();

  constructor(private readonly kit: BattleKit) {}

  /** Frame `frame` of sprite `spriteId` in palette `pal` (`palKey` names it). */
  frame(spriteId: number, frame: number, pal: Uint16Array, palKey: string): BattlePicture {
    const key = `${spriteId}:${frame}:${palKey}`;
    let hit = this.frames.get(key);
    if (!hit) {
      const cells = this.kit.sprites[spriteId]?.frames[frame] ?? [];
      const [l, t, r, b] = battleFrameBounds(cells);
      const c = document.createElement('canvas');
      c.width = Math.max(1, r - l);
      c.height = Math.max(1, b - t);
      const img = new ImageData(c.width, c.height);
      paintBattleFrame(this.kit, spriteId, frame, pal, img.data, c.width, -l, -t);
      c.getContext('2d')!.putImageData(img, 0, 0);
      hit = { c, ox: -l, oy: -t };
      this.frames.set(key, hit);
    }
    return hit;
  }
}

/** True when frame `frame` of sprite `spriteId` shows nothing (a pause: the scripts wait on empty cell lists). */
export function isBlank(kit: BattleKit, spriteId: number, frame: number): boolean {
  return !kit.sprites[spriteId]?.frames[frame]?.length;
}

/** Reuses (or makes) piece `n` of `out` for this frame. */
export function put(out: BattlePiece[], n: number, kind: PieceKind, key: object, picture: BattlePicture, d: number, y: number, z: number, scale: number, ox: number, oy: number, alpha: number): void {
  const p = (out[n] ??= { kind, key, picture, d, y, z, scale, ox, oy, alpha });
  p.kind = kind;
  p.key = key;
  p.picture = picture;
  p.d = d;
  p.y = y;
  p.z = z;
  p.scale = scale;
  p.ox = ox;
  p.oy = oy;
  p.alpha = alpha;
}
