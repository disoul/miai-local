// Where the app stands on its origin.
//
// The app is written as the site at the root of its origin, and so is the viewer it is built on: every address either
// of them names starts at `/` (`/play`, `/r/<review>`, `/api/...`). Published in a folder of a site instead (a GitHub
// project site: `https://<user>.github.io/<repository>/`), the browser's addresses carry that folder and the app's
// own do not. This module is the one place that knows both:
//
// - `appLocation` is `window.location` as the app means it, without the folder. The build puts it in place of
//   `window.location` in the viewer's sources (vite.config.ts), and this app's own pages read it by name.
// - what the app hands back to the browser is moved into the folder on its way: history entries, windows it opens,
//   the links it renders, and files it asks for by a path from the root.
//
// At the root of a site the folder is empty and all of this changes nothing.

/** The folder the app is published in, with no slash at its end: empty at the root of a site. */
export const FOLDER: string = import.meta.env.BASE_URL.replace(/\/+$/, '');

function inFolder(pathname: string): boolean {
  return pathname === FOLDER || pathname.startsWith(`${FOLDER}/`);
}

/** The app's path in a pathname of the browser's. */
export function appPath(pathname: string): string {
  return FOLDER !== '' && inFolder(pathname) ? pathname.slice(FOLDER.length) || '/' : pathname;
}

/** `window.location` as the app means it: every address without the folder. */
export const appLocation = {
  get pathname(): string { return appPath(window.location.pathname); },
  get search(): string { return window.location.search; },
  get hash(): string { return window.location.hash; },
  get host(): string { return window.location.host; },
  get hostname(): string { return window.location.hostname; },
  get port(): string { return window.location.port; },
  get protocol(): string { return window.location.protocol; },
  get origin(): string { return window.location.origin; },
  get href(): string { return window.location.origin + appPath(window.location.pathname) + window.location.search + window.location.hash; },
  assign(url: string | URL): void { window.location.assign(browserUrl(url)); },
  replace(url: string | URL): void { window.location.replace(browserUrl(url)); },
  reload(): void { window.location.reload(); },
  toString(): string { return this.href; },
};

/** An address the app names, as the browser must be given it: one of this site moves into the folder (unless it is
 *  there already: a file the build named), any other is left as it is. */
export function browserUrl(url: string | URL): string {
  if (FOLDER === '') return String(url);
  let named: URL;
  try {
    named = new URL(String(url), appLocation.href);
  } catch {
    return String(url);
  }
  if ((named.protocol !== 'http:' && named.protocol !== 'https:') || named.host !== window.location.host) return String(url);
  if (!inFolder(named.pathname)) named.pathname = FOLDER + named.pathname;
  return named.href;
}

if (FOLDER !== '' && typeof window !== 'undefined') {
  // Every entry the app puts in the tab's history.
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = window.history[method].bind(window.history);
    window.history[method] = (data: unknown, unused: string, url?: string | URL | null) => {
      original(data, unused, url === undefined || url === null || url === '' ? url : browserUrl(url));
    };
  }
  // Every link the pages render: a link names its address from the root, and is followed (or opened in a new tab, or
  // copied) only after the pointer or the keyboard has reached it.
  const place = (event: Event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    const href = link?.getAttribute('href');
    if (link && href && href.startsWith('/') && !href.startsWith('//') && !inFolder(href.split(/[?#]/)[0])) {
      link.setAttribute('href', FOLDER + href);
    }
  };
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'focusin', 'click', 'auxclick', 'contextmenu']) {
    document.addEventListener(type, place, true);
  }
}
