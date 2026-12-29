// The engine as the page uses it: a small pool of Web Workers, each a WebAssembly instance of Mikiri.
//
// The engine itself is single-threaded, so the pool is where the app gets its parallelism: every Miai seat at a table
// lives in a worker of its own where the machine has the cores, and a review's hands are read side by side.

import { MODEL_FILES, type Engine, type EngineSession, type ModelKey, type ReviewHandRequest } from './engine.ts';
import type { BotScoring, ModelInfo, StepResult } from './mikiri.ts';
import type { WorkerCall, WorkerRequest, WorkerResponse } from './protocol.ts';
import type { Ev } from '../host/tiles.ts';
import type { HandReview } from '../host/review.ts';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onProgress?: (done: number, total: number) => void;
}

class EngineWorker {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private next = 1;
  /** Requests sent and not yet answered: what the pool balances by. */
  load = 0;
  /** Play sessions living here. */
  sessions = 0;
  /** The worker failed (its script could not load, or it ran out of memory): it answers nothing more. */
  dead = false;
  readonly ready: Promise<unknown>;

  constructor(models: Record<ModelKey, string>) {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'miai-engine' });
    this.worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      const message = event.data;
      const entry = this.pending.get(message.id);
      if (entry === undefined) return;
      if (message.kind === 'progress') {
        entry.onProgress?.(message.done, message.total);
        return;
      }
      this.pending.delete(message.id);
      this.load -= 1;
      if (message.kind === 'done') entry.resolve(message.result);
      else entry.reject(new Error(message.error));
    });
    const failed = (reason: string) => {
      this.dead = true;
      const error = new Error(`The engine worker failed: ${reason}`);
      for (const entry of this.pending.values()) entry.reject(error);
      this.pending.clear();
      this.load = 0;
      this.worker.terminate();
    };
    this.worker.addEventListener('error', event => failed(event.message || 'it could not start'));
    this.worker.addEventListener('messageerror', () => failed('a message could not be read'));
    this.ready = this.call({ kind: 'init', models });
    // A worker whose engine could not start is of no use: the pool opens another in its place when it is next asked.
    this.ready.catch(error => failed(error instanceof Error ? error.message : 'its engine could not start'));
  }

  call<T>(request: WorkerCall, onProgress?: (done: number, total: number) => void): Promise<T> {
    if (this.dead) return Promise.reject(new Error('The engine worker failed earlier.'));
    const id = this.next;
    this.next += 1;
    this.load += 1;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, onProgress });
      this.worker.postMessage({ ...request, id } as WorkerRequest);
    });
  }
}

/** An iPhone or iPad (an iPad's desktop-class Safari calls itself a Mac, with a touch screen). */
export function appleMobile(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** How many workers this machine gets: one per Miai seat where there are cores for them, fewer on small devices. */
export function poolSize(): number {
  if (appleMobile()) {
    // WebKit says neither how much memory the device has nor, reliably, how many cores (it reports a clamped
    // number). Every worker holds a model (about 130 MB), and a page that asks for too much is closed by the
    // system: one worker per Miai seat, and no more.
    return 3;
  }
  const cores = navigator.hardwareConcurrency || 2;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const byMemory = memory <= 2 ? 1 : memory <= 4 ? 2 : 4;
  return Math.max(1, Math.min(cores - 1, byMemory, 4));
}

export class EnginePool implements Engine {
  readonly parallel: number;
  private readonly models: Record<ModelKey, string>;
  private readonly workers: EngineWorker[] = [];
  private sessionCount = 0;

  constructor(options: { size?: number; base?: string } = {}) {
    this.parallel = options.size ?? poolSize();
    // The model packages stand beside the app's entry, in the folder the app is published in.
    const base = options.base ?? `${import.meta.env.BASE_URL}models/`;
    this.models = Object.fromEntries(Object.entries(MODEL_FILES).map(([key, file]) => [key, new URL(base + file, self.location.href).href])) as Record<ModelKey, string>;
  }

  /** The worker at a place of the pool; one that failed is replaced by a fresh one (its sessions are lost with it:
   *  their tables stop, and are rebuilt from their journals when their pages reload). */
  private worker(index: number): EngineWorker {
    while (this.workers.length <= index) this.workers.push(new EngineWorker(this.models));
    if (this.workers[index].dead) this.workers[index] = new EngineWorker(this.models);
    return this.workers[index];
  }

  /** The worker with the least to do, opening another while the pool has room. */
  private idlest(by: (worker: EngineWorker) => number): EngineWorker {
    let best: EngineWorker | null = null;
    for (let index = 0; index < this.parallel; index += 1) {
      if (index >= this.workers.length) return best !== null && by(best) === 0 ? best : this.worker(index);
      const worker = this.worker(index);
      if (best === null || by(worker) < by(best)) best = worker;
    }
    return best!;
  }

  scoring(bot: string): Promise<BotScoring | null> {
    return this.worker(0).call({ kind: 'scoring', bot });
  }

  modelInfo(model: ModelKey): Promise<ModelInfo> {
    return this.worker(0).call({ kind: 'model', model });
  }

  /** Load a model in every worker the machine will use, so that a table or review starts without waiting. */
  warm(model: ModelKey, workers = this.parallel): Promise<unknown> {
    return Promise.all(Array.from({ length: Math.min(workers, this.parallel) }, (_, index) => this.worker(index).call({ kind: 'model', model })));
  }

  openSession(options: { model: ModelKey; seat: number; east: boolean; bot: string }): EngineSession {
    const worker = this.idlest(each => each.sessions);
    worker.sessions += 1;
    this.sessionCount += 1;
    const session = `s${this.sessionCount}`;
    const opened = worker.call({ kind: 'open', session, ...options });
    opened.catch(() => undefined);
    let closed = false;
    return {
      feed: async (events: readonly Ev[]) => {
        await opened;
        return worker.call<StepResult>({ kind: 'feed', session, events: events as Ev[] });
      },
      close: () => {
        if (closed) return;
        closed = true;
        worker.sessions -= 1;
        void worker.call({ kind: 'close', session }).catch(() => undefined);
      },
    };
  }

  reviewHand(request: ReviewHandRequest, onFrames?: (done: number, total: number) => void): Promise<HandReview> {
    return this.idlest(each => each.load).call<HandReview>({ kind: 'review', request: { ...request, events: request.events as Ev[] } }, onFrames);
  }
}
