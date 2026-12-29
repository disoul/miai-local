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

/** The model packages are served beside the app, from `models/` at the repository root: in dev by the dev server, in a
 *  build as files of the output. */
function modelFiles(): Plugin {
  const directory = path.join(root, 'models');
  const files = ['riichi-4p-2613.safetensors', 'riichi-4p-H-2613.safetensors', 'MODEL-LICENSE.txt'];
  return {
    name: 'localweb-models',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.startsWith('/models/') ? req.url.slice('/models/'.length).split('?')[0] : null;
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
      for (const file of listed) {
        hash.update(file);
        // Model packages are named by their release: their name stands for their content.
        if (!file.startsWith('/models/')) hash.update(fs.readFileSync(path.join(out, file)));
      }
      const source = fs.readFileSync(path.join(here, 'sw.template.js'), 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 16))
        .replace('__CORE__', JSON.stringify(core))
        .replace('__EXTRA__', JSON.stringify(extra));
      fs.writeFileSync(path.join(out, 'sw.js'), source);
      // A static host without rewrite rules (GitHub Pages) answers a page route only if a file stands there: the
      // entry stands at the routes a visit can start on, and as the host's "not found" page for every other
      // address of the app (a table, a review, a game's log). Once the service worker is in, it answers them all.
      const entry = fs.readFileSync(path.join(out, 'index.html'));
      for (const route of ['play', 'library', 'settings']) {
        fs.mkdirSync(path.join(out, route), { recursive: true });
        fs.writeFileSync(path.join(out, route, 'index.html'), entry);
      }
      fs.writeFileSync(path.join(out, '404.html'), entry);
    },
  };
}

/** Serve the SPA entry for the viewer's page routes in dev, as the static server and the service worker do. */
function spaRoutes(): Plugin {
  const pages = /^\/(play|library|settings|e|about|p\/[A-Z0-9]{6}|r\/[0-9a-f]{20}(\/.*)?|log\/[0-9a-f]{20})\/?(\?.*)?$/;
  return {
    name: 'localweb-spa-routes',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url && pages.test(req.url)) req.url = '/index.html';
        next();
      });
    },
  };
}

export default defineConfig({
  root: here,
  publicDir: path.join(here, 'public'),
  plugins: [react(), pageMeta(), themeBeforePaint(), languageBeforePaint(), heldReloadBeforePaint(), spaRoutes(), modelFiles(), serviceWorker()],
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
