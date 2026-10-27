// Inlines the single-file build (vite build --mode single) into one HTML page: dist-single/awm.html.
import { readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../dist-single/', import.meta.url);
let html = readFileSync(new URL('index.html', dir), 'utf8');
html = html.replace(/<script type="module" crossorigin src="\.\/(assets\/[^"]+)"><\/script>/g, (_, f) => {
  const js = readFileSync(new URL(f, dir), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="module">${js}</script>`;
});
html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+)">/g, (_, f) => `<style>${readFileSync(new URL(f, dir), 'utf8')}</style>`);
// No manifest or icons in a single page.
html = html.replace(/\s*<link rel="(manifest|icon|apple-touch-icon)"[^>]*>/g, '');
writeFileSync(new URL('awm.html', dir), html);
console.log(`dist-single/awm.html: ${(html.length / 1024).toFixed(0)} KiB`);

// Same page without the document skeleton, for hosts that add their own (claude.ai artifacts).
const head = html.match(/<head>([\s\S]*)<\/head>/)[1].replace(/<meta (charset|name="viewport")[^>]*>/g, '');
const body = html.match(/<body>([\s\S]*)<\/body>/)[1];
writeFileSync(new URL('awm-embed.html', dir), `${head.trim()}\n${body.trim()}\n`);
