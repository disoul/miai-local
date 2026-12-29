#!/usr/bin/env node
// A static server for the built app: `node scripts/serve.mjs [--port 8642] [--host 127.0.0.1] [--dir dist]`.
// It only hands out files. Every game, AI move and review is computed in the browser, and after the first
// visit the service worker serves the whole app without this server or any network.
//
// It answers as GitHub Pages does, so that what works here works there: the app stands in the folder it was built
// for (`MIAI_BASE`; read from the build, or `--base /folder/`) and nothing is found outside it; `/play` is answered
// by `play.html`; and an address with no file gets `404.html` with the status 404 (the app's entry, which reads
// the address and shows its page).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : fallback;
};
const root = path.resolve(option('dir', path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')));
const port = Number(option('port', process.env.PORT ?? 8642));
const host = option('host', '127.0.0.1');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
  '.safetensors': 'application/octet-stream', '.wgsl': 'text/plain; charset=utf-8',
};

if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error(`No built app at ${root}. Run "npm run build" first.`);
  process.exit(1);
}
// The folder the build was made for is in every address its entry names.
const built = /(?:src|href)="(\/(?:[^"]*\/)?)assets\//.exec(fs.readFileSync(path.join(root, 'index.html'), 'utf8'))?.[1] ?? '/';
const folders = option('base', built).split('/').filter(Boolean);
const folder = folders.length === 0 ? '' : `/${folders.join('/')}`;

http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
  if (folder !== '' && (pathname === '/' || pathname === folder)) {
    res.writeHead(302, { location: `${folder}/` }).end();
    return;
  }
  const inside = folder === '' ? pathname : pathname.startsWith(`${folder}/`) ? pathname.slice(folder.length) : null;
  const send = (status, file, stat) => {
    const hashed = /\/assets\/.+-[A-Za-z0-9_-]{8}\./.test(file);
    res.writeHead(status, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file).pipe(res);
  };
  if (inside !== null) {
    const file = path.normalize(path.join(root, inside));
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    // A file; a folder's index; or a page by its name without `.html`.
    for (const candidate of [file, path.join(file, 'index.html'), `${file.replace(/[\\/]+$/, '')}.html`]) {
      const stat = fs.statSync(candidate, { throwIfNoEntry: false });
      if (stat?.isFile()) {
        send(200, candidate, stat);
        return;
      }
    }
    const missing = path.join(root, '404.html');
    const stat = fs.statSync(missing, { throwIfNoEntry: false });
    if (stat?.isFile() && !path.extname(pathname)) {
      send(404, missing, stat);
      return;
    }
  }
  res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
}).listen(port, host, () => {
  console.log(`Miai Local Web: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}${folder}/  (serving ${root})`);
});
