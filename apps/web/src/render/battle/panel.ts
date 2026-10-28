import type { BattleHud } from '@awm/rom';
import { putRgb } from './pictures.js';
import { H } from './screen.js';
import type { BattleSideSpec } from './spec.js';

/** HP globe steps (`Battle_PutSideHpBar`: (HP + 2) / 3 + 1; 34 and more is full). */
export const globeFill = (hp: number) => Math.floor((hp + 2) / 3) + 1;
/** The panel's HP figure: tens rounded up, 0 when destroyed. */
export const hpFigure = (hp: number) => (hp === 0 ? 0 : Math.floor((hp - 1) / 10) + 1);

/**
 * Paints one side's half of the panel layer (128x192) on `c` (`Battle_BuildSideTilemaps`):
 * the HP globe for `fill`, the HP figure, the terrain stars (one per 10 of defence,
 * `Battle_PutSideCells`); at the top for a ground unit, at the bottom for an air unit.
 */
export function paintPanel(c: HTMLCanvasElement, hud: BattleHud, i: 0 | 1, fill: number, figure: number, air: boolean, spec: BattleSideSpec): void {
  const left = i === 0;
  const map = new Uint16Array(32 * 24);
  const pal = left ? 8 : 9;
  const block = (x: number, y: number, at: number, add: number) => {
    const b = hud.blocks;
    const w = b[at]!;
    let src = at + 2;
    for (let row = b[at + 1]!; row >= 0; row--) {
      for (let col = 0; col <= w; col++, src += 2) map[x + col + (y + row) * 32] = ((b[src]! | (b[src + 1]! << 8)) + add) & 0xffff;
    }
  };
  const rect = (x: number, y: number, w: number, tile: number) => {
    for (let col = x; col < x + w; col++) map[col + y * 32] = tile++ | (pal << 12);
  };
  // Battle_PutMeterRow: each row of the globe is full, empty, or a step between.
  const meter = (y: number, tile: number, full: number, end: number, split: number) => {
    if (fill < end) tile += fill <= split ? (full - 1) * 4 : (end - fill) * 4;
    rect(left ? 5 : 23, y, 4, tile);
  };
  const row = air ? 18 : 0;
  block(left ? 5 : 23, row, i * 50, pal << 12);
  const tile = left ? 0x20 : 0xa8;
  meter(row + 1, tile, 8, 34, 26);
  meter(row + 2, tile + 32, 9, 26, 17);
  meter(row + 3, tile + 68, 9, 17, 8);
  meter(row + 4, tile + 104, 8, 8, 0);
  block(left ? 9 : 17, row + 1, 0x64 + figure * 50, pal << 12);
  const cells = air ? 17 : 6;
  rect(left ? 0 : 28, cells, 4, 25);
  for (let k = 0; k < Math.floor((spec.defense ?? 0) / 10); k++) rect(left ? k + 4 : 27 - k, cells, 1, 29);
  const palette = hud.palettes[spec.army] ?? hud.palettes[0]!;
  c.width = 128;
  c.height = H;
  const img = new ImageData(128, H);
  for (let ty = 0; ty < 24; ty++) {
    for (let tx = 0; tx < 16; tx++) {
      const e = map[tx + i * 16 + ty * 32]!;
      const t = e & 0x3ff;
      if (!e || t >= 304) continue;
      for (let p = 0; p < 64; p++) {
        const px = e & 0x400 ? 7 - (p & 7) : p & 7;
        const py = e & 0x800 ? 7 - (p >> 3) : p >> 3;
        const v = ((hud.tiles[t * 32 + py * 4 + (px >> 1)] ?? 0) >> ((px & 1) * 4)) & 15;
        if (!v) continue;
        putRgb(img.data, ((ty * 8 + (p >> 3)) * 128 + tx * 8 + (p & 7)) * 4, palette[v] ?? 0);
      }
    }
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
}
