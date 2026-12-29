// Miai Local Web as a desktop app.
//
// The app is the same static build the browser version serves (dist/), shown in a window of its own. Nothing
// listens on a port and nothing is asked of the network: every request of the page is answered here, in the main
// process, from the files packaged with the app. The page's origin is http://miai.localhost, a name that never
// leaves the machine and that browsers treat as a secure context, so storage, workers and WebAssembly behave as on
// any site. Games and reviews live in the app's own profile (Electron's userData), like a browser's site data.
'use strict';

const { app, BrowserWindow, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const HOST = 'miai.localhost';
const ORIGIN = `http://${HOST}`;
// Packaged, the build sits beside this file; run from the repository, it is the repository's dist/.
const ROOT = [path.join(__dirname, 'dist'), path.join(__dirname, '..', 'dist')].find(dir => fs.existsSync(path.join(dir, 'index.html')));
const PRELOAD = path.join(__dirname, 'preload.cjs');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
};

function refuse(status, text) {
  return new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

/** One request of the page, answered from the packaged files. */
function answer(request) {
  const url = new URL(request.url);
  if (url.host !== HOST) return refuse(502, 'Miai Local Web runs offline: it asks the network for nothing.');
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(405, 'Method not allowed');
  let file;
  try {
    file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
  } catch {
    return refuse(400, 'Bad request');
  }
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return refuse(403, 'Forbidden');
  let stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat && stat.isDirectory()) {
    file = path.join(file, 'index.html');
    stat = fs.statSync(file, { throwIfNoEntry: false });
  }
  // A page route of the single-page app: the entry answers, and the app reads the address.
  if (!stat && !path.extname(url.pathname) && !url.pathname.startsWith('/api/')) {
    file = path.join(ROOT, 'index.html');
    stat = fs.statSync(file);
  }
  if (!stat) return refuse(404, 'Not found');
  const headers = {
    'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'content-length': String(stat.size),
    'cache-control': 'no-store',
  };
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers });
}

function windowOptions() {
  return {
    width: 1320,
    height: 900,
    minWidth: 380,
    minHeight: 560,
    backgroundColor: '#ebe7e1',
    autoHideMenuBar: true,
    title: 'Miai Riichi',
    icon: path.join(ROOT, 'media', 'riichi', 'icon-512.png'),
    webPreferences: { preload: PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  };
}

function openWindow(route) {
  const window = new BrowserWindow({ ...windowOptions(), show: false });
  window.once('ready-to-show', () => window.show());
  void window.loadURL(ORIGIN + route);
  return window;
}

if (ROOT === undefined) {
  console.error('Miai Local Web: the built app (dist/) is missing. Run "npm run build" first.');
  app.exit(1);
} else if (!app.requestSingleInstanceLock()) {
  // One profile, one process: a second start shows the first one's window.
  app.quit();
} else {
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) openWindow('/play');
    else {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });

  app.on('web-contents-created', (_event, contents) => {
    // The app's own pages may open in a window of their own (a game's log, a hand played on from a review). Any
    // other address is the wider web: it opens in the system's browser, never here.
    contents.setWindowOpenHandler(({ url }) => {
      if (new URL(url).origin === ORIGIN) return { action: 'allow', overrideBrowserWindowOptions: windowOptions() };
      if (/^https?:/.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event, url) => {
      if (new URL(url).origin === ORIGIN) return;
      event.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  void app.whenReady().then(() => {
    protocol.handle('http', answer);
    protocol.handle('https', () => refuse(502, 'Miai Local Web runs offline: it asks the network for nothing.'));
    // The page needs no permission of the system but the clipboard (copying a game's log).
    session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) => allow(permission.startsWith('clipboard')));
    openWindow('/play');
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) openWindow('/play');
    });
  });
}
