// The engine in the caller's own thread: what one Web Worker of the pool runs, and what the tests run directly.

import type { Engine, EngineSession, ModelKey, ReviewHandRequest } from './engine.ts';
import type { BotScoring, Mikiri, MikiriModel, MikiriSession, ModelInfo, StepResult } from './mikiri.ts';
import type { Ev } from '../host/tiles.ts';
import { PLAYERS } from '../host/rules.ts';
import { reviewHand, type HandReview } from '../host/review.ts';

/** A play session keeps only what the table reads of an answer: the reply, and a declaration's discards. */
export function trimmed(result: StepResult): StepResult {
  return {
    acted: result.acted, frames_consumed: result.frames_consumed, chosen_action: result.chosen_action, reply: result.reply,
    top_k: result.top_k.filter(row => row.mjai !== null && row.mjai.type === 'reach_dahai').slice(0, 1),
  };
}

export class LocalEngine implements Engine {
  readonly parallel = 1;
  private readonly lib: Mikiri;
  private readonly load: (model: ModelKey) => Uint8Array | Promise<Uint8Array>;
  private readonly models = new Map<ModelKey, Promise<MikiriModel>>();

  constructor(lib: Mikiri, load: (model: ModelKey) => Uint8Array | Promise<Uint8Array>) {
    this.lib = lib;
    this.load = load;
  }

  model(key: ModelKey): Promise<MikiriModel> {
    let model = this.models.get(key);
    if (model === undefined) {
      model = Promise.resolve(this.load(key)).then(bytes => this.lib.loadModel(bytes));
      this.models.set(key, model);
      model.catch(() => this.models.delete(key));
    }
    return model;
  }

  async scoring(bot: string): Promise<BotScoring | null> {
    return this.lib.scoring(PLAYERS, bot);
  }

  async modelInfo(model: ModelKey): Promise<ModelInfo> {
    return (await this.model(model)).info;
  }

  /** The native session behind a play session, for the worker to keep by id. */
  async nativeSession(options: { model: ModelKey; seat: number; east: boolean; bot: string }): Promise<MikiriSession> {
    const model = await this.model(options.model);
    // Every legal action is ranked, so a declaration's discards are always among the candidates.
    return model.newSession({ seat: options.seat, eastOnly: options.east, bot: options.bot, topK: model.info.actions });
  }

  openSession(options: { model: ModelKey; seat: number; east: boolean; bot: string }): EngineSession {
    const native = this.nativeSession(options);
    let chain: Promise<unknown> = native;
    return {
      feed: (events: readonly Ev[]) => {
        const answer = chain.then(async () => trimmed((await native).feed(events as Ev[], false)));
        chain = answer.catch(() => undefined);
        return answer;
      },
      close: () => { void chain.then(async () => (await native).close(), () => undefined); },
    };
  }

  async reviewHand(request: ReviewHandRequest, onFrames?: (done: number, total: number) => void): Promise<HandReview> {
    const model = await this.model(request.model);
    return reviewHand(this.lib, model, request.events, {
      seat: request.seat, east: request.east, bot: request.bot, start: request.start, stop: request.stop, onFrames,
    });
  }
}
