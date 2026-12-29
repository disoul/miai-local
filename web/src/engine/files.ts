// Reading the app's own large files whole: the WebAssembly modules and the model packages.
//
// A page of the built app is served by its service worker, which answers these files from the browser's cache. That
// handover is one hop more than a kept file needs, and it is the hop that fails: a browser that is putting the worker
// to sleep or starting it again (WebKit does both freely, and always when a Home Screen app comes back from the
// background) can break a response off in the middle, and the page sees a file that "failed to load" though every
// byte of it is on the device. So the copy in the cache is read directly where there is one, and the network (the
// service worker, or a dev server) is asked only for a file the cache does not hold: more than once, if it must be.

const ATTEMPTS = 4;

/** The copy the browser keeps of a file, or null where it keeps none (or cannot be asked). */
async function kept(url: string): Promise<ArrayBuffer | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const response = await caches.match(url);
    return response === undefined || !response.ok ? null : await response.arrayBuffer();
  } catch {
    return null;
  }
}

/** The bytes of one of the app's files, by its address. */
export async function readFile(url: string): Promise<ArrayBuffer> {
  let failure: unknown = new Error(`${url} could not be read.`);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (attempt > 0) await new Promise(resolve => { setTimeout(resolve, 250 * 2 ** (attempt - 1)); });
    const copy = await kept(url);
    if (copy !== null) return copy;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url} could not be read (HTTP ${response.status}).`);
      return await response.arrayBuffer();
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}
