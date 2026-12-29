// Messages between the page and an engine worker.

import type { ModelKey, ReviewHandRequest } from './engine.ts';
import type { Ev } from '../host/tiles.ts';

export type WorkerRequest = { id: number } & (
  | { kind: 'init'; models: Record<ModelKey, string> }
  | { kind: 'scoring'; bot: string }
  | { kind: 'model'; model: ModelKey }
  | { kind: 'open'; session: string; model: ModelKey; seat: number; east: boolean; bot: string }
  | { kind: 'feed'; session: string; events: Ev[] }
  | { kind: 'close'; session: string }
  | { kind: 'review'; request: ReviewHandRequest }
);

/** A request without its id, as the pool builds it. */
export type WorkerCall = WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

export type WorkerResponse =
  | { id: number; kind: 'done'; result: unknown }
  | { id: number; kind: 'failed'; error: string }
  | { id: number; kind: 'progress'; done: number; total: number };
