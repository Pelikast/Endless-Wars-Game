/**
 * Small pixel images drawn in code for the console-style screens (window frames,
 * background, check marks), as data URLs scaled by whole numbers with
 * `image-rendering: pixelated`. All original; 15-bit colours.
 */
export const UI = {
  ink: '#181830',
  night: '#202848',
  nightLine: '#283058',
  plate: '#283860',
  plateHi: '#405080',
  steelHi: '#8898c8',
  steelLo: '#384070',
  steel: '#5868a0',
  brass: '#f8d048',
  brassLo: '#b06020',
  ok: '#88d048',
  okLo: '#306818',
} as const;

const cache = new Map<string, string>();

/** A canvas from rows of characters, each mapped to a colour ('.' or missing: transparent). */
export function pixelCanvas(rows: string[], key: Record<string, string>): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = rows[0]?.length ?? 0;
  c.height = rows.length;
  const ctx = c.getContext('2d')!;
  rows.forEach((r, y) =>
    [...r].forEach((ch, x) => {
      const col = key[ch];
      if (!col) return;
      ctx.fillStyle = col;
      ctx.fillRect(x, y, 1, 1);
    }),
  );
  return c;
}

/** The same as a data URL, made once per drawing. */
export function pixelUrl(rows: string[], key: Record<string, string>): string {
  const id = rows.join('/') + JSON.stringify(key);
  const hit = cache.get(id);
  if (hit) return hit;
  const url = pixelCanvas(rows, key).toDataURL();
  cache.set(id, url);
  return url;
}

/**
 * Window frame for a 9-slice border-image (24×24: 8-pixel corners and edges):
 * cut corners, dark outline, steel rim lit from the top left, inner groove, plate.
 */
function frameRows(): string[] {
  const n = 24;
  const rows: string[] = [];
  for (let y = 0; y < n; y++) {
    let r = '';
    for (let x = 0; x < n; x++) {
      const dx = Math.min(x, n - 1 - x);
      const dy = Math.min(y, n - 1 - y);
      const d = Math.min(dx, dy);
      const lit = (dy === d && y < n / 2) || (dx === d && x < n / 2 && !(dy === d && y >= n / 2));
      if (dx + dy <= 1) r += '.';
      else if (d === 0 || (dx === 1 && dy === 1)) r += 'k';
      else if (d === 1) r += lit ? 'h' : 'l';
      else if (d === 2) r += 'm';
      else if (d === 3) r += 'k';
      else r += 'p';
    }
    rows.push(r);
  }
  return rows;
}

export const frameUrl = (fill: string = UI.plate) => pixelUrl(frameRows(), { k: UI.ink, h: UI.steelHi, l: UI.steelLo, m: UI.steel, p: fill });

/** Night background: a map table with a dotted 16-pixel grid and small crosses. */
export function backgroundUrl(): string {
  const rows: string[] = [];
  for (let y = 0; y < 32; y++) {
    let r = '';
    for (let x = 0; x < 32; x++) {
      const grid = (x % 16 === 0 && y % 2 === 0) || (y % 16 === 0 && x % 2 === 0);
      // Small crosses in the middle of two squares.
      const cross = [[8, 24], [24, 8]].some(([cx, cy]) => (x === cx && Math.abs(y - cy!) <= 1) || (y === cy && Math.abs(x - cx!) <= 1));
      r += grid || cross ? 'g' : 'n';
    }
    rows.push(r);
  }
  return pixelUrl(rows, { n: UI.night, g: UI.nightLine });
}

const CHECK = ['........', '......oo', '.....oo.', 'o...oo..', 'oo.oo...', '.ooo....', '..o.....', '........'];

/** 10×10 check box, empty or ticked. */
export const checkUrl = (on: boolean) =>
  pixelUrl(
    ['kkkkkkkkkk', ...CHECK.map((r) => `k${on ? r.replace(/\./g, 'p') : 'pppppppp'}k`), 'kkkkkkkkkk'],
    { k: UI.ink, p: UI.plate, o: UI.ok },
  );

/** The menu cursor: a brass arrow pointing right, lit from the top (6×7), with a 1-pixel shadow. */
const CURSOR = ['kk.....', 'kbk....', 'kbbk...', 'kbbbk..', 'kddks..', 'kdks...', 'kks....', '.s.....'];

/** The cursor arrow pointing right, left (mirrored, for the option values), up or down (turned, for the hints). */
export function cursorUrl(dir: 'right' | 'left' | 'up' | 'down' = 'right'): string {
  const turn = (rows: string[]) => [...rows[0]!].map((_, x) => rows.map((r) => r[x]!).join(''));
  const rows = dir === 'left' ? CURSOR.map((r) => [...r].reverse().join('')) : dir === 'down' ? turn(CURSOR) : dir === 'up' ? turn(CURSOR).reverse() : CURSOR;
  return pixelUrl(rows, { k: UI.ink, b: UI.brass, d: UI.brassLo, s: UI.ink });
}
