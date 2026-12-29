// Keeps the whole app in the browser for offline use, and says so in a corner of the home page.
//
// The service worker (sw.template.js) installs what a page needs to start; this module asks it to fetch the rest (the
// model packages and font subsets) and shows how far that is, then that the app is ready to run with no network.

import { appLocation } from './base';

type State =
  | { kind: 'packaged' }
  | { kind: 'unsupported' }
  | { kind: 'filling'; done: number; total: number }
  | { kind: 'ready' }
  | { kind: 'failed' };

const TEXT: Record<string, { filling: (percent: number) => string; ready: string; failed: string; unsupported: string }> = {
  en: {
    filling: percent => `Saving for offline use… ${percent}%`, ready: 'Ready to use offline',
    failed: 'Offline copy incomplete: open this page once more while online',
    unsupported: 'Offline use needs https or localhost',
  },
  'zh-Hans': {
    filling: percent => `正在保存离线数据… ${percent}%`, ready: '已可离线使用',
    failed: '离线数据不完整：请在联网时再打开一次本页', unsupported: '离线使用需要通过 https 或 localhost 访问',
  },
  'zh-Hant': {
    filling: percent => `正在儲存離線資料… ${percent}%`, ready: '已可離線使用',
    failed: '離線資料不完整：請在連線時再開啟一次本頁', unsupported: '離線使用需要透過 https 或 localhost 存取',
  },
  ja: {
    filling: percent => `オフライン用に保存中… ${percent}%`, ready: 'オフラインで使えます',
    failed: 'オフライン用データが不完全です。オンラインでもう一度開いてください', unsupported: 'オフライン利用には https か localhost が必要です',
  },
};

let state: State | null = null;
let badge: HTMLDivElement | null = null;

function render(): void {
  // Inside the packaged desktop app there is nothing to say: the files are the app's own.
  if (state === null || state.kind === 'packaged') return;
  if (badge === null) {
    badge = document.createElement('div');
    badge.className = 'localweb-offline';
    badge.setAttribute('role', 'status');
    document.body.append(badge);
  }
  const text = TEXT[document.documentElement.lang] ?? TEXT.en;
  badge.dataset.kind = state.kind;
  badge.textContent = state.kind === 'filling' ? text.filling(Math.floor(100 * state.done / Math.max(1, state.total)))
    : state.kind === 'ready' ? text.ready : state.kind === 'failed' ? text.failed : text.unsupported;
  // Only the home page has room for it: a table or a review fills the window.
  const home = appLocation.pathname === '/' || appLocation.pathname === '/play';
  badge.hidden = !home;
}

const listeners = new Set<() => void>();

function show(next: State): void {
  state = next;
  render();
  for (const listener of listeners) listener();
}

/** Where keeping the app for offline use stands: for a page that says so in its own words. */
export function offlineKind(): State['kind'] | 'unknown' {
  return state?.kind ?? 'unknown';
}

export interface OfflineStatus {
  version: string;
  total: number;
  kept: number;
  missing: string[];
}

/** Ask the service worker how much of the app it holds; null where there is none to ask. */
export async function offlineStatus(timeout = 8000): Promise<OfflineStatus | null> {
  if (packaged() || !('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  const worker = registration?.active;
  if (!worker) return null;
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), timeout);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      resolve(event.data as OfflineStatus);
    };
    worker.postMessage({ type: 'offline-status' }, [channel.port2]);
  });
}

export function onOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether the page runs inside the packaged desktop app (desktop/preload.cjs says so). */
export function packaged(): boolean {
  return (window as Window & { miaiLocalwebShell?: { kind?: string } }).miaiLocalwebShell?.kind === 'desktop';
}

export function startOffline(): void {
  if (packaged()) {
    // Its files are packaged with it: no copy to keep, no worker to keep it.
    show({ kind: 'packaged' });
    return;
  }
  new MutationObserver(render).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method].bind(history);
    history[method] = (...args: Parameters<History['pushState']>) => {
      original(...args);
      render();
    };
  }
  window.addEventListener('popstate', render);
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    show({ kind: 'unsupported' });
    return;
  }
  navigator.serviceWorker.addEventListener('message', event => {
    const message = event.data as { type?: string; done?: number; total?: number } | null;
    if (message?.type === 'offline-progress') show({ kind: 'filling', done: message.done ?? 0, total: message.total ?? 1 });
    else if (message?.type === 'offline-ready') show({ kind: 'ready' });
    else if (message?.type === 'offline-failed') show({ kind: 'failed' });
  });
  // A newer build took over this page (the worker of an earlier visit was in control when it opened): its files
  // are the cache's now, so the page starts again on them, unless a table is being played on it.
  const controlled = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (controlled && !appLocation.pathname.startsWith('/p/')) window.location.reload();
  });
  // The worker stands beside the entry and keeps what is in the app's folder: the whole site, at a site's root.
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).then(async () => {
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage({ type: 'offline-fill' });
    // Storage the browser will not clear on its own, where it grants it: the library lives there.
    void navigator.storage?.persist?.().catch(() => false);
  }, error => {
    console.warn('The service worker could not be registered: the app will need its server each time.', error);
    show({ kind: 'failed' });
  });
}
