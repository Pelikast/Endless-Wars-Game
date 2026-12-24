import { readFileSync } from 'node:fs';
import { defineConfig, transformWithEsbuild, type Plugin } from 'vite';
import { changelogFile } from './src/changelog/index.js';
import { compareVersions } from './src/changelog/read.js';
import { LANGUAGES } from './src/i18n/index.js';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
/** The day this build was made (UTC), shown with the version in the Credits: it tells two builds apart. */
const built = new Date().toISOString().slice(0, 10);

/**
 * The battle notices' handlers (src/sw/push.ts), compiled on their own, and installed with the texts
 * of every language: the worker reads no settings and loads no other file.
 */
async function pushHandlers(): Promise<string> {
  const source = readFileSync(new URL('./src/sw/push.ts', import.meta.url), 'utf8');
  const { code } = await transformWithEsbuild(source, 'push.ts', { format: 'iife', globalName: 'awmPush', target: 'es2020' });
  const texts = Object.fromEntries(Object.entries(LANGUAGES).map(([lang, { messages }]) => [lang, messages.notify.push]));
  return `${code}awmPush.installPush(self, ${JSON.stringify(texts)});\n`;
}

/**
 * Writes the changes of every version beside the worker: a page running the version before reads
 * them there before it reloads (app/updates.ts). A release without its entry stops the build.
 */
function changelog(): Plugin {
  return {
    name: 'awm-changelog',
    apply: 'build',
    buildStart() {
      const newest = changelogFile().releases.map((r) => r.version).sort(compareVersions).at(-1);
      if (newest !== version) throw new Error(`src/changelog ends at ${newest}, package.json says ${version}`);
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'changelog.json', source: JSON.stringify(changelogFile()) });
    },
  };
}

/**
 * Writes the service worker with the list of every built file, so the game
 * works offline from the first visit, and the battle notices' handlers.
 */
function serviceWorker(): Plugin {
  return {
    name: 'awm-service-worker',
    apply: 'build',
    async generateBundle(_, bundle) {
      // A set: the changelog is also in the bundle when its plugin ran first, and `addAll` refuses a file listed twice.
      const files = [...new Set(['./', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './changelog.json', ...Object.keys(bundle).map((f) => `./${f}`)])];
      const version = Date.now().toString(36);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        // ignoreVary: files are cached without the Origin header module scripts are requested with.
        // The version before stays cached: a page opened with it still runs its code until it is
        // reloaded (app/updates.ts) and asks for its own lazily loaded files (the HD-2D board, the
        // extraction worker), which the server no longer has. Cache names sort by build time.
        source: `const CACHE = 'awm-${version}';
const FILES = ${JSON.stringify(files)};
const OPTS = { ignoreSearch: true, ignoreVary: true };
const own = (request) => caches.open(CACHE).then((c) => c.match(request, OPTS));
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).sort().slice(0, -1).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    own(e.request)
      .then((hit) => hit || caches.match(e.request, OPTS))
      .then((hit) => hit || fetch(e.request).catch(() => own('./'))),
  );
});
${await pushHandlers()}`,
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  // Relative paths: the build runs from any folder (GitHub Pages, a sub-path, a single file).
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version), __APP_BUILD__: JSON.stringify(built) },
  plugins: mode === 'single' ? [] : [changelog(), serviceWorker()],
  build: {
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    target: 'es2022',
    assetsInlineLimit: mode === 'single' ? 100_000_000 : 4096,
    rollupOptions: mode === 'single' ? { output: { inlineDynamicImports: true } } : {},
  },
  // Vitest 5 enforces the timeouts on synchronous tests and hooks too (vitest 2 never did): the
  // tests that replay whole missions or read a ROM run past 5 s. Only a real hang should fail.
  test: { environment: 'node', testTimeout: 120_000, hookTimeout: 120_000 },
}));
