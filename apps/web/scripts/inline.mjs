// Inlines the single-file build (vite build --mode single) into one HTML page: dist-single/awm.html.
import { readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../dist-single/', import.meta.url);
let html = readFileSync(new URL('index.html', dir), 'utf8');
// Every tag loading a built file must be inlined, or the page would point at a file it does not have.
const tags = html.match(/<(script|link)\b[^>]*(src|href)="\.\/assets\/[^>]*>/g) ?? [];
let inlined = 0;
html = html.replace(/<script type="module" crossorigin src="\.\/(assets\/[^"]+)"><\/script>/g, (_, f) => {
  inlined++;
  const js = readFileSync(new URL(f, dir), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="module">${js}</script>`;
});
html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+)">/g, (_, f) => {
  inlined++;
  return `<style>${readFileSync(new URL(f, dir), 'utf8')}</style>`;
});
if (inlined !== tags.length) throw new Error(`inline.mjs: ${tags.length - inlined} not inlined among ${tags.join(' ')}`);
// No manifest or icons in a single page.
html = html.replace(/\s*<link rel="(manifest|icon|apple-touch-icon)"[^>]*>/g, '');
writeFileSync(new URL('awm.html', dir), html);
console.log(`dist-single/awm.html: ${(html.length / 1024).toFixed(0)} KiB`);

// Same page without the document skeleton, for hosts that add their own (claude.ai artifacts).
const part = (tag) => {
  const m = html.match(new RegExp(`<${tag}>([\\s\\S]*)</${tag}>`));
  if (!m) throw new Error(`inline.mjs: no <${tag}> in the page`);
  return m[1];
};
const head = part('head').replace(/<meta (charset|name="viewport")[^>]*>/g, '');
const body = part('body');
writeFileSync(new URL('awm-embed.html', dir), `${head.trim()}\n${body.trim()}\n`);
