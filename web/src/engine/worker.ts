// One Web Worker of the engine pool: a WebAssembly instance of Mikiri with the model packages it has been asked
// for, its play sessions, and the hands it reviews. All inference happens here, off the page's thread.

/// <reference lib="webworker" />
import factory from '../../../engine/dist/mikiri.mjs';
import wasmUrl from '../../../engine/dist/mikiri.wasm?url';
import { readFile } from './files.ts';
import { LocalEngine, trimmed } from './local.ts';
import { Mikiri, type MikiriSession, type MikiriWasm } from './mikiri.ts';
import type { ModelKey } from './engine.ts';
import type { WorkerRequest, WorkerResponse } from './protocol.ts';

declare const self: DedicatedWorkerGlobalScope;

let engine: Promise<LocalEngine> | null = null;
const sessions = new Map<string, Promise<MikiriSession>>();

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

async function start(models: Record<ModelKey, string>): Promise<LocalEngine> {
  // The module is read and compiled here, and handed to the engine's loader: a file that cannot be read is an error
  // this worker can report, and the next worker can get over.
  const module = await WebAssembly.compile(await readFile(wasmUrl));
  const wasm = await new Promise<MikiriWasm>((resolve, reject) => {
    (factory as (options: object) => Promise<MikiriWasm>)({
      instantiateWasm(imports: WebAssembly.Imports, receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
        WebAssembly.instantiate(module, imports).then(instance => receive(instance, module), reject);
        return {};
      },
    }).then(resolve, reject);
  });
  return new LocalEngine(new Mikiri(wasm), async key => new Uint8Array(await readFile(models[key])));
}

async function handle(request: WorkerRequest): Promise<unknown> {
  if (request.kind === 'init') {
    engine = start(request.models);
    await engine;
    return null;
  }
  // A worker whose engine could not start answers every later request with that failure: the pool replaces it.
  if (engine === null) throw new Error('The engine worker was not initialised.');
  const local = await engine;
  switch (request.kind) {
    case 'scoring':
      return local.scoring(request.bot);
    case 'model':
      return local.modelInfo(request.model);
    case 'open': {
      const session = local.nativeSession(request);
      sessions.set(request.session, session);
      await session;
      return null;
    }
    case 'feed': {
      const session = sessions.get(request.session);
      if (session === undefined) throw new Error('No such play session.');
      return trimmed((await session).feed(request.events, false));
    }
    case 'close': {
      const session = sessions.get(request.session);
      sessions.delete(request.session);
      if (session !== undefined) (await session).close();
      return null;
    }
    case 'review':
      return local.reviewHand(request.request, (done, total) => post({ id: request.id, kind: 'progress', done, total }));
  }
}

// One request at a time, in arrival order: a session's feeds stay ordered, and a model loads once.
let queue: Promise<void> = Promise.resolve();
self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  queue = queue.then(async () => {
    try {
      post({ id: request.id, kind: 'done', result: await handle(request) });
    } catch (error) {
      post({ id: request.id, kind: 'failed', error: error instanceof Error ? error.message : String(error) });
    }
  });
});
