import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { heldReloadBeforePaint, languageBeforePaint, themeBeforePaint } from '../upstream/miai-riichi-viewer/miai/ui/vite-theme';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const viewer = path.resolve(root, 'upstream/miai-riichi-viewer');
const ui = path.join(viewer, 'miai/ui');
const frontend = path.join(viewer, 'miai/riichi/frontend/src');
const modules = path.join(here, 'node_modules');

/** The page and its in-browser host name one protocol, as the viewer's page and server do. */
export const PROTOCOL = 'miai-localweb-1';

/** Where the app is published on its origin: `/` for a site of its own (the default), or a folder for a site that
 *  shares its origin, as a GitHub project site does (`MIAI_BASE=/miai-local/`). */
const BASE = (() => {
  const folders = (process.env.MIAI_BASE ?? '/').split('/').filter(Boolean);
  return folders.length === 0 ? '/' : `/${folders.join('/')}/`;
})();
/** The same with no slash at its end: empty at a site's root. */
const FOLDER = BASE.replace(/\/$/, '');

/** The viewer is written as the site at the root of its origin: it reads `window.location` for its own addresses and
 *  names its files from `/`. In its sources (never in the checkout: only as they are built), `window.location`
 *  becomes the app's own view of the address, which leaves the folder out (src/base.ts). */
function appAddresses(): Plugin {
  const base = path.join(here, 'src/base.ts');
  // The one address the viewer hands out of the page, to the clipboard: that one is the browser's.
  const location = /(?<!clipboard\.writeText\()\b(?:window|globalThis)\.location\b/g;
  const media = /\bsrc="(\/media\/[^"]+)"/g;
  return {
    name: 'localweb-addresses',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!file.startsWith(viewer + path.sep) || !/\.tsx?$/.test(file)) return null;
      const placed = code.replace(location, '__appLocation').replace(media, 'src={__appFolder + "$1"}');
      if (placed === code) return null;
      return { code: `import { appLocation as __appLocation, FOLDER as __appFolder } from ${JSON.stringify(base)};\n${placed}`, map: null };
    },
    // The viewer's before-paint script compares the address a held table was kept under (the app's) with the
    // browser's: it is given the app's too.
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const asked = 'held.path === location.pathname';
        if (!html.includes(asked)) throw new Error('The viewer\'s held-reload script no longer reads location.pathname: see appAddresses in vite.config.ts.');
        return html.replace(asked, `held.path === (location.pathname.slice(${FOLDER.length}) || '/')`);
      },
    },
  };
}

function pageMeta(): Plugin {
  const revision = fs.readFileSync(path.join(viewer, 'viewer.revision'), 'ascii').trim();
  return {
    name: 'localweb-meta',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { name: 'miai-protocol', content: PROTOCOL }, injectTo: 'head' },
      { tag: 'meta', attrs: { name: 'miai-build', content: `riichi@${revision}+localweb` }, injectTo: 'head' },
    ],
  };
}

/** Places where the viewer's sources are built with a word of this app's put in, each named exactly: a viewer whose
 *  source no longer reads so fails the build instead of quietly losing the change. */
const PLACES: { file: string; from: string; to: string }[] = [
  // A finger's hold on the hand and on the call buttons (press, slide, let go), which the viewer keeps to its upright
  // phone layout: on every touch screen, however it is held (src/touch.ts).
  ...[
    ['const holds = props.portrait && live !== undefined;', 'const holds = (props.portrait || __appTouch) && live !== undefined;'],
    ['<div className="calls live" {...(props.portrait ? handlers : {})}>', '<div className="calls live" {...(props.portrait || __appTouch ? handlers : {})}>'],
    ['data-hold={props.portrait ? (disabled ? \'\' : key) : undefined}', 'data-hold={props.portrait || __appTouch ? (disabled ? \'\' : key) : undefined}'],
    ['onClick={props.portrait ? byKeyboard(onClick) : onClick}', 'onClick={props.portrait || __appTouch ? byKeyboard(onClick) : onClick}'],
  ].map(([from, to]) => ({ file: 'board/Board.tsx', from, to })),
];

function viewerPlaces(): Plugin {
  const touch = path.join(here, 'src/touch.ts');
  return {
    name: 'localweb-viewer-places',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      const places = PLACES.filter(place => file === path.join(frontend, place.file));
      if (places.length === 0) return null;
      let placed = code;
      for (const place of places) {
        if (placed.split(place.from).length !== 2) this.error(`${place.file} no longer reads "${place.from}" exactly once: see PLACES in vite.config.ts.`);
        placed = placed.replace(place.from, place.to);
      }
      return { code: `import { TOUCH as __appTouch } from ${JSON.stringify(touch)};\n${placed}`, map: null };
    },
  };
}

/** The model packages are served beside the app, from `models/` at the repository root: in dev by the dev server, in a
 *  build as files of the output. */
function modelFiles(): Plugin {
  const directory = path.join(root, 'models');
  const files = ['riichi-4p-2613.safetensors', 'riichi-4p-H-2613.safetensors', 'MODEL-LICENSE.txt'];
  return {
    name: 'localweb-models',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const from = `${BASE}models/`;
        const name = req.url?.startsWith(from) ? req.url.slice(from.length).split('?')[0] : null;
        if (name === null || !files.includes(name)) {
          next();
          return;
        }
        const file = path.join(directory, name);
        res.setHeader('Content-Type', name.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'application/octet-stream');
        res.setHeader('Content-Length', fs.statSync(file).size);
        fs.createReadStream(file).pipe(res);
      });
    },
    writeBundle(options) {
      const out = path.join(options.dir!, 'models');
      fs.mkdirSync(out, { recursive: true });
      for (const name of files) {
        const source = path.join(directory, name);
        if (!fs.existsSync(source)) throw new Error(`Missing ${source}: run scripts/fetch-models.sh first.`);
        fs.copyFileSync(source, path.join(out, name));
      }
    },
  };
}

/** Writes the service worker with the list of every file the build made, so the app is kept whole for offline use. */
function serviceWorker(): Plugin {
  let out = path.join(root, 'dist');
  return {
    name: 'localweb-service-worker',
    apply: 'build',
    configResolved(config) {
      out = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (directory: string) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
          const file = path.join(directory, entry.name);
          if (entry.isDirectory()) walk(file);
          else files.push('/' + path.relative(out, file).split(path.sep).join('/'));
        }
      };
      walk(out);
      const listed = files.filter(file => file !== '/sw.js').sort();
      const extra = listed.filter(file => file.startsWith('/models/') || /\/assets\/noto-sans-(jp|sc|tc)-.*\.woff2$/.test(file));
      const core = listed.filter(file => !extra.includes(file));
      const hash = crypto.createHash('sha256');
      hash.update(FOLDER);
      for (const file of listed) {
        hash.update(file);
        // Model packages are named by their release: their name stands for their content.
        if (!file.startsWith('/models/')) hash.update(fs.readFileSync(path.join(out, file)));
      }
      const source = fs.readFileSync(path.join(here, 'sw.template.js'), 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 16))
        .replace('__FOLDER__', FOLDER)
        .replace('__CORE__', JSON.stringify(core))
        .replace('__EXTRA__', JSON.stringify(extra));
      fs.writeFileSync(path.join(out, 'sw.js'), source);
      // A static host without rewrite rules (GitHub Pages) answers a page route only if a file stands there: the
      // entry stands at the routes a visit can start on (`/play` is answered by `play.html`), and as the host's
      // "not found" page for every other address of the app (a table, a review, a game's log). Once the service
      // worker is in, it answers them all.
      const entry = fs.readFileSync(path.join(out, 'index.html'));
      for (const route of ['play', 'library', 'settings', 'favorites']) fs.writeFileSync(path.join(out, `${route}.html`), entry);
      fs.writeFileSync(path.join(out, '404.html'), entry);
    },
  };
}

/** Serve the SPA entry for the viewer's page routes in dev, as the static server and the service worker do. */
function spaRoutes(): Plugin {
  const pages = /^\/(play|library|settings|favorites|e|about|p\/[A-Z0-9]{6}|r\/[0-9a-f]{20}(\/.*)?|log\/[0-9a-f]{20})\/?(\?.*)?$/;
  return {
    name: 'localweb-spa-routes',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url?.startsWith(BASE) && pages.test(req.url.slice(FOLDER.length))) req.url = `${BASE}index.html`;
        next();
      });
    },
  };
}

export default defineConfig({
  root: here,
  base: BASE,
  publicDir: path.join(here, 'public'),
  plugins: [appAddresses(), viewerPlaces(), react(), pageMeta(), themeBeforePaint(), languageBeforePaint(), heldReloadBeforePaint(), spaRoutes(), modelFiles(), serviceWorker()],
  define: { __APP_VERSION__: JSON.stringify(`${JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8')).version} · Mikiri 2613`) },
  resolve: {
    alias: [
      { find: /^@miai\/ui$/, replacement: path.join(ui, 'src/index.ts') },
      { find: /^@miai\/ui\/(.+\.css)$/, replacement: path.join(ui, '$1') },
      { find: /^@viewer\/contract$/, replacement: path.join(frontend, 'generated/contract.ts') },
      { find: /^@viewer\/(.+)$/, replacement: path.join(frontend, '$1') },
      { find: /^@fontsource-variable\/(.+)$/, replacement: path.join(modules, '@fontsource-variable/$1') },
      // The viewer's sources live outside this package: their bare imports resolve to this package's modules.
      ...['react', 'react-dom', 'recharts', 'react-markdown', 'remark-gfm'].map(name => ({
        find: new RegExp(`^${name}(/.*)?$`), replacement: path.join(modules, name) + '$1',
      })),
    ],
    dedupe: ['react', 'react-dom'],
  },
  server: {
    port: 5273,
    fs: { allow: [root] },
  },
  worker: { format: 'es' },
  build: {
    outDir: path.join(root, 'dist'),
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
});
