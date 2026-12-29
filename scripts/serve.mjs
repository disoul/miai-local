#!/usr/bin/env node
// A static server for the built app: `node scripts/serve.mjs [--port 8642] [--host 127.0.0.1] [--dir dist]`.
// It only hands out files. Every game, AI move and review is computed in the browser, and after the first
// visit the service worker serves the whole app without this server or any network.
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

http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) {
    res.writeHead(403).end();
    return;
  }
  let stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat?.isDirectory()) {
    file = path.join(file, 'index.html');
    stat = fs.statSync(file, { throwIfNoEntry: false });
  }
  // A page route of the single-page app: the entry answers, and the app reads the address.
  const page = !stat && !path.extname(url.pathname) && !url.pathname.startsWith('/api/');
  if (page) {
    file = path.join(root, 'index.html');
    stat = fs.statSync(file);
  }
  if (!stat) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
    return;
  }
  const hashed = /\/assets\/.+-[A-Za-z0-9_-]{8}\./.test(file);
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'content-length': stat.size,
    'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') res.end();
  else fs.createReadStream(file).pipe(res);
}).listen(port, host, () => {
  console.log(`Miai Local Web: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/  (serving ${root})`);
});
