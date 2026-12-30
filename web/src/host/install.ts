// Puts the in-browser host where the viewer's pages look for their server and their desktop shell:
//
// - `fetch` to `/api/...` on this origin is answered by the host, never by the network;
// - `new WebSocket(.../ws/rooms/<code>)` opens a table's socket to the host;
// - `window.miaiDesktop` is the bridge the desktop app gives its windows (library, settings, model lists).
//
// It must load before any of the viewer's modules: they read `window.miaiDesktop` as they are evaluated.

import { browserUrl } from '../base.ts';
import initRules, { Table } from '../../../rules/dist/miai_rules.js';
import rulesWasmUrl from '../../../rules/dist/miai_rules_bg.wasm?url';
import { BOT_IDS, MODEL_FILES, MODEL_RELEASE, MODES } from '../engine/engine.ts';
import { readFile } from '../engine/files.ts';
import { EnginePool, appleMobile } from '../engine/pool.ts';
import type { RulesModule } from './adapter.ts';
import type { Favorites, Folder, Position, PositionShown } from './favorites.ts';
import { LocalHost, type SocketPort, type Unfinished } from './host.ts';
import { BrowserStore, MemoryStore, type Store } from './storage.ts';
import { DEFAULT_PACE, NO_PACE, type Pace } from './tableSession.ts';

declare const __APP_VERSION__: string;

const PROTOCOL = document.querySelector<HTMLMetaElement>('meta[name="miai-protocol"]')?.content ?? '';
const MODEL_BYTES = 51487700;

function openStore(): Store {
  try {
    if (typeof indexedDB !== 'undefined') return new BrowserStore();
  } catch {
    // A browser that gives the page no storage: the app still plays, and forgets when the tab closes.
  }
  console.warn('This browser gives the page no storage: games are kept only until the tab closes.');
  return new MemoryStore();
}

/** How fast the table plays: the viewer's own pace, a quicker one, or no waiting at all (`localStorage` key
 *  `miai.localweb.pace`: `normal`, `fast` or `instant`). */
export const PACE_KEY = 'miai.localweb.pace';
const PACES: Readonly<Record<string, Pace>> = {
  normal: DEFAULT_PACE,
  fast: { discard: [0.15, 0.3], think: 0.25, call: 0.4, announce: 0.7 },
  instant: NO_PACE,
};

export type PaceName = 'normal' | 'fast' | 'instant';

export function paceName(): PaceName {
  try {
    const kept = window.localStorage.getItem(PACE_KEY);
    return kept === 'fast' || kept === 'instant' ? kept : 'normal';
  } catch {
    return 'normal';
  }
}

/** Choose the pace of the tables opened from now on, and remember it. */
export async function choosePace(name: PaceName): Promise<void> {
  try {
    window.localStorage.setItem(PACE_KEY, name);
  } catch {
    // Kept for this page only.
  }
  (await hostReady).setPace(PACES[name]);
}

function chosenPace(): Pace {
  try {
    return PACES[window.localStorage.getItem(PACE_KEY) ?? 'normal'] ?? DEFAULT_PACE;
  } catch {
    return DEFAULT_PACE;
  }
}

/** A name held across this browser's tabs (Web Locks), where the browser has them: one tab plays a table. */
function tabLock(): ((name: string) => Promise<() => void>) | undefined {
  if (typeof navigator.locks?.request !== 'function') return undefined;
  return name => new Promise<() => void>(resolve => {
    void navigator.locks.request(name, () => new Promise<void>(release => resolve(release)));
  });
}

/** Whether any tab holds a name now (so a table another tab is playing is not offered as one that was left). */
function tabLocked(): ((name: string) => Promise<boolean>) | undefined {
  if (typeof navigator.locks?.query !== 'function') return undefined;
  return async name => ((await navigator.locks.query()).held ?? []).some(lock => lock.name === name);
}

function tabChannel(): { post(message: unknown): void; listen(handler: (message: unknown) => void): void } | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  const channel = new BroadcastChannel('miai-localweb');
  return {
    post: message => channel.postMessage(message),
    listen: handler => channel.addEventListener('message', event => handler(event.data)),
  };
}

const STOPPED_TEXT: Record<string, [string, string]> = {
  en: ['The table stopped: the AI engine could not answer. Reloading the page plays on from here.', 'Reload'],
  'zh-Hans': ['对局已暂停：AI 引擎没有应答。刷新页面可以从当前进度继续。', '刷新'],
  'zh-Hant': ['對局已暫停：AI 引擎沒有回應。重新整理頁面可以從目前進度繼續。', '重新整理'],
  ja: ['対局が止まりました。AI エンジンが応答しません。ページを再読み込みすると続きから再開できます。', '再読み込み'],
};

/** A table stopped on an error: say so over the page, with the way on (its journal rebuilds it on reload). */
function tableStopped(_code: string, error: unknown): void {
  if (document.querySelector('.localweb-stopped') !== null) return;
  const [text, reload] = STOPPED_TEXT[document.documentElement.lang] ?? STOPPED_TEXT.en;
  const notice = document.createElement('div');
  notice.className = 'localweb-stopped';
  notice.setAttribute('role', 'alert');
  const words = document.createElement('span');
  words.textContent = text;
  words.title = error instanceof Error ? error.message : String(error);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary-button';
  button.textContent = reload;
  button.addEventListener('click', () => window.location.reload());
  notice.append(words, button);
  document.body.append(notice);
}

const engine = new EnginePool();
const store = openStore();

async function startHost(): Promise<LocalHost> {
  await initRules({ module_or_path: await readFile(rulesWasmUrl) });
  const rules: RulesModule = {
    newTable: (gameMode, seed) => new Table(gameMode, seed),
    actionMjai: action => Table.action_mjai(action),
  };
  const host = new LocalHost({ rules, engine, store, protocol: PROTOCOL, version: __APP_VERSION__, pace: chosenPace(), lock: tabLock(), locked: tabLocked(), channel: tabChannel(), stopped: tableStopped });
  void host.sweep().catch(() => undefined);
  return host;
}

export const hostReady: Promise<LocalHost> = startHost();
hostReady.catch(error => console.error('The local host could not start.', error));

// ----- HTTP -----

const networkFetch = window.fetch.bind(window);

window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const request = typeof input === 'string' || input instanceof URL ? null : input;
  const url = new URL(request === null ? String(input) : request.url, window.location.href);
  if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
    // A file of the app asked for by its path from the root stands in the app's folder, where it has one.
    const placed = url.origin === window.location.origin ? browserUrl(url) : url.href;
    // One the browser keeps is read from its cache here, not handed over by the service worker: that handover can
    // break off as the app comes back from the background (engine/files.ts), and a table would open without its
    // sounds. A request that asks for the network itself goes to it.
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    const mode = init?.cache ?? request?.cache ?? 'default';
    if (url.origin === window.location.origin && method === 'GET' && (mode === 'default' || mode === 'force-cache') && typeof caches !== 'undefined') {
      const kept = await caches.match(placed).catch(() => undefined);
      if (kept !== undefined) return kept;
    }
    if (placed === url.href) return networkFetch(input, init);
    return networkFetch(request === null ? placed : new Request(placed, request), init);
  }
  const signal = init?.signal ?? request?.signal;
  signal?.throwIfAborted();
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  let body: unknown;
  const sent = init?.body ?? (request !== null && method !== 'GET' ? await request.clone().text() : undefined);
  if (typeof sent === 'string' && sent !== '') {
    try {
      body = JSON.parse(sent);
    } catch {
      body = undefined;
    }
  }
  const host = await hostReady;
  const answer = await host.handle(method, url.pathname, body);
  signal?.throwIfAborted();
  return new Response(JSON.stringify(answer.body), {
    status: answer.status,
    headers: { 'content-type': 'application/json', 'x-miai-protocol': PROTOCOL },
  });
};

// ----- the tables' sockets -----

const NetworkSocket = window.WebSocket;
const ROOM_SOCKET = /^\/ws\/rooms\/([A-Z0-9]{6})\/?$/;

/** A table's socket as the page sees one: the same events and states as a WebSocket, answered by the host. Messages
 *  are delivered a task later in both directions, as a real socket's are. */
class HostSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly url: string;
  readonly protocol = '';
  readonly extensions = '';
  binaryType: BinaryType = 'blob';
  bufferedAmount = 0;
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private end: { message(data: unknown): void; closed(): void } | null = null;

  constructor(url: string, code: string) {
    super();
    this.url = url;
    const port: SocketPort = {
      send: message => {
        const data = JSON.stringify(message);
        setTimeout(() => {
          if (this.readyState === HostSocket.OPEN) this.emit(new MessageEvent('message', { data }));
        }, 0);
      },
      close: () => this.close(1000),
    };
    hostReady.then(host => {
      if (this.readyState !== HostSocket.CONNECTING) return;
      this.end = host.connect(code, port);
      this.readyState = HostSocket.OPEN;
      this.emit(new Event('open'));
    }, () => {
      this.emit(new Event('error'));
      this.close(1011);
    });
  }

  private emit(event: Event): void {
    const handler = (this as unknown as Record<string, ((event: Event) => void) | null>)[`on${event.type}`];
    try {
      handler?.call(this, event);
    } finally {
      this.dispatchEvent(event);
    }
  }

  send(data: string): void {
    if (this.readyState !== HostSocket.OPEN) throw new DOMException('The socket is not open.', 'InvalidStateError');
    const end = this.end;
    const message = JSON.parse(data) as unknown;
    setTimeout(() => {
      if (this.readyState === HostSocket.OPEN) end?.message(message);
    }, 0);
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState === HostSocket.CLOSED || this.readyState === HostSocket.CLOSING) return;
    this.readyState = HostSocket.CLOSING;
    this.end?.closed();
    this.end = null;
    setTimeout(() => {
      this.readyState = HostSocket.CLOSED;
      this.emit(new CloseEvent('close', { code, reason, wasClean: true }));
    }, 0);
  }
}

function LocalWebSocket(this: unknown, url: string | URL, protocols?: string | string[]): WebSocket {
  const target = new URL(String(url), window.location.href);
  const room = target.host === window.location.host ? ROOM_SOCKET.exec(target.pathname) : null;
  if (room !== null) return new HostSocket(target.href, room[1]) as unknown as WebSocket;
  return new NetworkSocket(url, protocols);
}
Object.assign(LocalWebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
LocalWebSocket.prototype = NetworkSocket.prototype;
window.WebSocket = LocalWebSocket as unknown as typeof WebSocket;

// ----- the Navigation API, where the browser has none -----

// The viewer's window toolbar is written for the desktop app's Chromium and reads `window.navigation` (whether there
// is an entry to go back or forward to, and when the current entry changes). A browser without that API gets the
// little of it the toolbar uses, from the History API: Back is offered once the app has moved, Forward never.
if (!('navigation' in window)) {
  const target = new EventTarget();
  let moved = false;
  const changed = () => target.dispatchEvent(new Event('currententrychange'));
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method].bind(history);
    history[method] = (...args: Parameters<History['pushState']>) => {
      original(...args);
      if (method === 'pushState') moved = true;
      changed();
    };
  }
  window.addEventListener('popstate', changed);
  Object.defineProperties(target, {
    canGoBack: { get: () => moved && history.length > 1 },
    canGoForward: { get: () => false },
  });
  Object.defineProperty(window, 'navigation', { value: target, configurable: true });
}

// ----- one window on a phone -----

/** Whether the page runs as an installed app in a window of its own (a Home Screen app on iOS). */
export function standalone(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
    || window.matchMedia('(display-mode: standalone)').matches;
}

// The viewer opens a game's log and a hand played on from a review in a new tab. A Home Screen app on a phone has
// one window, and what it opens outside it lands in a browser with a storage of its own, where the app's library
// is not. There, the app's own addresses open in place, as its other links do, and Back returns.
const openWindow = window.open.bind(window);
window.open = (url?: string | URL, target?: string, features?: string): Window | null => {
  if (url === undefined || url === '') return openWindow(url, target, features);
  // The viewer names the app's addresses from the root: the browser is given them where the app stands.
  const placed = browserUrl(url);
  if (standalone() && window.matchMedia('(pointer: coarse)').matches) {
    const to = new URL(placed, window.location.href);
    if (to.origin === window.location.origin) {
      window.history.pushState({}, '', to.pathname + to.search + to.hash);
      window.dispatchEvent(new PopStateEvent('popstate'));
      return null;
    }
  }
  return openWindow(placed, target, features);
};

// ----- the desktop bridge -----

/** Hand a value to the player as a JSON file: a download, or on an iPhone or iPad the share sheet (Save to Files),
 *  which is what a Home Screen app has in place of downloads. */
async function download(name: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value);
  if (appleMobile() && typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
    for (const type of ['application/json', 'text/plain']) {
      const file = new File([text], name, { type });
      if (!navigator.canShare({ files: [file] })) continue;
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return; // the player closed the sheet
        break; // not allowed here (the tap is too long ago): the plain download below
      }
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Ask the player for files; null when they choose none. */
function chooseFiles(accept: string): Promise<File[] | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = accept;
    input.style.display = 'none';
    let settled = false;
    const settle = (files: File[] | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => {
      const files = Array.from(input.files ?? []);
      settle(files.length ? files : null);
    });
    input.addEventListener('cancel', () => settle(null));
    // A browser without the cancel event: the window gets its focus back when the dialog closes, and a choice, if
    // one was made, arrives just after.
    window.addEventListener('focus', () => { setTimeout(() => settle(input.files?.length ? Array.from(input.files) : null), 1500); }, { once: true });
    document.body.append(input);
    input.click();
  });
}

const comparisons = {
  3: [],
  4: MODES.map(mode => ({ label: `Miai ${BOT_IDS[mode]}`, mode, slot: { protocol: 'integrated' as const }, roles: ['play', 'review'] })),
};
const COMPARISON_REVISION = `localweb-${MODEL_RELEASE}`;
const NO_UPDATES = { automatic: false, status: 'unavailable' as const, version: '', percent: 0 };

/** What the desktop app's shell gives its windows (the viewer's `DesktopBridge`), from the browser's own means. */
const bridge = {
  languages: navigator.languages,
  // The browser draws the window: no caption buttons of our own.
  caption: { native: true as const, show: () => undefined },
  autoUpdate: async () => NO_UPDATES,
  checkUpdates: async () => NO_UPDATES,
  downloadUpdate: async () => NO_UPDATES,
  onUpdates: () => () => undefined,
  tenhouSounds: () => Promise.reject(new Error('Sound packs are read from the network, which this offline app never uses.')),
  openRead: async () => ({ id: 'local', close: () => undefined }),
  library: async () => (await hostReady).library(),
  importGames: async () => {
    const files = await chooseFiles('.json,application/json');
    if (files === null) return null;
    const read = await Promise.all(files.map(async file => ({ name: file.name, text: await file.text() })));
    return (await hostReady).importGames(read);
  },
  gameLog: async (id: string) => (await hostReady).gameLog(id),
  saveComparisons: async () => undefined,
  probe: async () => null,
  cancelProbe: () => undefined,
  models: async () => ({ comparisons, comparisonRevision: COMPARISON_REVISION }),
  settings: async () => {
    const usage = await store.usage();
    return {
      comparisons, comparisonRevision: COMPARISON_REVISION,
      version: __APP_VERSION__, modelVersion: MODEL_RELEASE,
      usage: {
        models: MODEL_BYTES * Object.keys(MODEL_FILES).length, library: usage.library, profile: usage.tables,
        logs: 'unavailable' as const, cache: usage.reviews,
      },
    };
  },
  // A browser has no folder to open: the whole library is handed over as one file instead.
  openData: async () => {
    try {
      const host = await hostReady;
      await download(`miai-library-${new Date().toISOString().slice(0, 10)}.json`, await host.exportLibrary());
      return '';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  },
  // What can be made again is the cache: the reviews.
  clearCache: async () => {
    await store.clearReviews();
    return (await store.usage()).reviews;
  },
};

(window as unknown as { miaiDesktop: typeof bridge }).miaiDesktop = bridge;

/** For the app's own pages and for whoever opens the console. */
/** The seat this browser keeps at a table, where the viewer's table page reads it (its `liveSessions`). */
const SEAT_KEY = 'riichi:';

/** The table left unfinished most lately, if there is one to go back to. */
async function unfinished(): Promise<Unfinished | null> {
  return (await hostReady).unfinished();
}

/** The address of a table left unfinished, with this browser's seat at it put back where the table's page looks. */
function resume(table: Unfinished): string {
  window.localStorage.setItem(SEAT_KEY + table.code, JSON.stringify({ seat: String(table.seat), token: table.token }));
  return `/p/${table.code}`;
}

/** Give a table up: it is closed, and its seat forgotten. */
async function abandon(table: Unfinished): Promise<void> {
  await (await hostReady).abandon(table.code);
  window.localStorage.removeItem(SEAT_KEY + table.code);
}

/** The player's saved positions (host/favorites.ts), for the pages that keep, list and show them. */
const favorites = {
  list: async (): Promise<Favorites> => (await hostReady).favorites(),
  createFolder: async (name: string): Promise<Folder> => (await hostReady).createFolder(name),
  renameFolder: async (id: string, name: string): Promise<void> => (await hostReady).renameFolder(id, name),
  deleteFolder: async (id: string): Promise<void> => (await hostReady).deleteFolder(id),
  save: async (asked: { folder: string; name: string; review: string; step: number; shown: PositionShown }): Promise<Position> => (await hostReady).savePosition(asked),
  rename: async (id: string, name: string): Promise<void> => (await hostReady).renamePosition(id, name),
  move: async (id: string, folder: string): Promise<void> => (await hostReady).movePosition(id, folder),
  remove: async (id: string): Promise<void> => (await hostReady).deletePosition(id),
  /** The address a position opens at: its review's room, at its step, named as the position it is. */
  open: async (id: string): Promise<string> => {
    const { review, step } = await (await hostReady).openPosition(id);
    return `/r/${review}?at=${step}&pos=${id}`;
  },
};

export const localweb = { hostReady, engine, store, download, chooseFiles, unfinished, resume, abandon, favorites };
(window as unknown as { miaiLocalweb: typeof localweb }).miaiLocalweb = localweb;
