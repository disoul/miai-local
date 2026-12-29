// What the host asks of the inference engine, wherever it runs: in Web Workers in the browser (pool.ts), in-process
// in the tests (local.ts).

import type { BotScoring, ModelInfo, StepResult } from './mikiri.ts';
import type { Ev } from '../host/tiles.ts';
import type { HandReview } from '../host/review.ts';

/** The model packages the app ships: four-player Miai, and Miai H with weights of its own. */
export type ModelKey = '4' | '4H';

export const MODEL_FILES: Readonly<Record<ModelKey, string>> = {
  4: 'riichi-4p-2613.safetensors',
  '4H': 'riichi-4p-H-2613.safetensors',
};
/** The model release the packages belong to. */
export const MODEL_RELEASE = '2613';

/** Miai's modes as the page names them, and the engine's bot each plays as. */
export const BOT_IDS: Readonly<Record<string, string>> = { first: 'A', balanced: 'B', avoid_fourth: 'C', human: 'H' };
export const MODES: readonly string[] = ['first', 'balanced', 'avoid_fourth', 'human'];

export function modelOf(bot: string): ModelKey {
  return bot === 'H' ? '4H' : '4';
}

export interface EngineSession {
  /** Give the seat its next private events; answers with the engine's move at the point they leave the seat at. */
  feed(events: readonly Ev[]): Promise<StepResult>;
  close(): void;
}

export interface ReviewHandRequest {
  model: ModelKey;
  events: readonly Ev[];
  seat: number;
  east: boolean;
  bot: string;
  start: number;
  stop: number;
}

export interface Engine {
  /** The finish bonuses and pt scale of each bot. */
  scoring(bot: string): Promise<BotScoring | null>;
  modelInfo(model: ModelKey): Promise<ModelInfo>;
  openSession(options: { model: ModelKey; seat: number; east: boolean; bot: string }): EngineSession;
  reviewHand(request: ReviewHandRequest, onFrames?: (done: number, total: number) => void): Promise<HandReview>;
  /** How many hands the engine reviews at once. */
  readonly parallel: number;
}
