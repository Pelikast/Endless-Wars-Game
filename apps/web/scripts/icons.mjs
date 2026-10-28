// Writes the PWA icons and the favicon from the emblem drawn in src/brand/logo.ts:
// node --experimental-strip-types scripts/icons.mjs
import { writeFileSync } from 'node:fs';
import { buildEmblem, LOGO_PALETTE, spriteRgba } from '../src/brand/logo.ts';
import { png } from './png.mjs';

const big = buildEmblem(32);
for (const size of [192, 512]) {
  const scale = size / 32;
  writeFileSync(new URL(`../public/icon-${size}.png`, import.meta.url), png(size, size, spriteRgba(big, scale)));
}
// Favicon: the 16 px emblem, one rect per run of same-colour pixels (crisp at any size).
const small = buildEmblem(16);
let rects = '';
for (let y = 0; y < 16; y++)
  for (let x = 0; x < 16; ) {
    const c = small.px[y * 16 + x];
    let end = x + 1;
    while (end < 16 && small.px[y * 16 + end] === c) end++;
    if (c) rects += `<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${LOGO_PALETTE[c]}"/>`;
    x = end;
  }
writeFileSync(
  new URL('../public/icon.svg', import.meta.url),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${rects}</svg>\n`,
);
