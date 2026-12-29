// One seat's decisions and observation-by-observation held-tile tables in a recorded game.
//
// The seat's projector reads each hand as the seat saw it. The policy and outcome decoder read each hand's
// observation stream from an empty temporal cache, in consecutive pieces. A decision's played option is read from
// the events that follow it. A claim the seat may have wanted but a higher claim overrode is unknown: the record
// does not say.
//
// A port of Miai Riichi Viewer's `riichi_runtime/game/review.py`, `mikiri_model.MikiriModel.review_rows`,
// `miai/riichi/reviews.review_payload` and `review_store.shown`.

import type { Mikiri, MikiriModel, MikiriProjector, ModelOutput, ProjectedFrame } from '../engine/mikiri.ts';
import { AHEAD_CALLS, Action, TILE_NAMES, clone, rulesAction, sameEvent, tableReaction, tileId, type Ev } from './tiles.ts';
import { PLAYERS } from './rules.ts';

export const BETWEEN: ReadonlySet<string> = new Set(['dora', 'reach_accepted']);
const PRIORITY: Readonly<Record<string, number>> = { hora: 3, pon: 2, daiminkan: 2, chi: 1 };
const RIICHI_STAKE = 1000;
export const BAD_MOVE = 0.01;

export class ReviewError extends Error {
  readonly reason: string;
  constructor(message: string, reason: string) {
    super(message);
    this.name = 'ReviewError';
    this.reason = reason;
  }
}

/** `event` as `seat` receives it: its own id, its own deal and draws; hand-end reveals are public. */
export function privateEvent(event: Ev, seat: number): Ev {
  if (event.type === 'start_game') return { ...event, id: seat };
  if (event.type === 'start_kyoku') {
    return { ...event, tehais: (event.tehais as string[][]).map((hand, owner) => (owner === seat ? hand : hand.map(() => '?'))) };
  }
  if (event.type === 'tsumo' && event.actor !== seat) return { ...event, pai: '?' };
  return event;
}

export interface Option {
  /** The rules action. */
  action: number;
  /** The MJAI event it is. */
  event: Ev;
  probability: number;
  /** 32 outcome probabilities in model output order; empty without the outcome decoder. */
  classes: number[];
  /** Expected final reward in model units. */
  reward: number | null;
}

export interface HeldTile {
  pai: string;
  /** Real opponents in turn order; six ron point tiers each. */
  seats: number[][];
}

/** A decision. Every option is a move of its own: discarding the drawn tile and discarding a copy of it from the
 *  hand are two. `matched` and `bad` are null for a decision not judged: one option, or an unknown play. Where a
 *  riichi, a chi or a pon is the likeliest option, `speculativeDiscards` are the discards it leads to. */
export interface Reviewed {
  at: number;
  options: Option[];
  played: number | null;
  matched: boolean | null;
  bad: boolean | null;
  reason: string | null;
  speculativeDiscards: Option[];
}

export interface HandReview {
  start: number;
  stop: number;
  /** Why the hand could not be rebuilt, or null. */
  problem: string | null;
  decisions: Reviewed[];
  tiles: { at: number; tiles: HeldTile[] }[];
  /** How many observations the model read. */
  frames: number;
}

interface PreparedAhead {
  frame: ProjectedFrame;
  actions: number[];
  vocabulary: number[];
  events: Ev[];
  /** The leading action's own vocabulary id at the decision. */
  lead: number;
}

interface PreparedDecision {
  at: number;
  step: number | null;
  actions: number[];
  vocabulary: number[];
  events: Ev[];
  unjudgedReason: string | null;
  ahead: PreparedAhead[];
}

interface PreparedHand {
  rows: ProjectedFrame[];
  decisions: PreparedDecision[];
  /** (event index, held tiles, observation step) */
  frames: [number, number[], number][];
}

/** One claim window can pay several winners. Match the viewer's own win wherever it appears, keeping the first
 *  claim for a seat that passed. */
export function answerAt(events: readonly Ev[], at: number, seat: number): number | null {
  let first: number | null = null;
  for (let index = at + 1; index < events.length; index += 1) {
    const event = events[index];
    if (BETWEEN.has(event.type)) continue;
    if (first === null) first = index;
    if (event.type !== 'hora') break;
    if (event.actor === seat) return index;
  }
  return first;
}

/** A frame's legal actions as (rules action, vocabulary id, table event), in rules-action order. */
function portable(frame: ProjectedFrame): { actions: number[]; vocabulary: number[]; events: Ev[] } {
  const rows = frame.actions.map(([index, event]) => ({
    action: event.type === 'reach_dahai' ? Action.RIICHI : rulesAction(event), index, event: tableReaction(event),
  }));
  rows.sort((a, b) => a.action - b.action || a.index - b.index);
  return { actions: rows.map(row => row.action), vocabulary: rows.map(row => row.index), events: rows.map(row => row.event) };
}

/** Prepare a private hand once. Markers never replace the preceding observation. */
class HandReader {
  private readonly open: () => MikiriProjector;
  private readonly events: readonly Ev[];
  private readonly seat: number;
  private readonly projector: MikiriProjector;
  private readonly rows: ProjectedFrame[] = [];
  private readonly frames: [number, number[], number][] = [];
  private readonly decisions: PreparedDecision[] = [];
  private lost: string | null = null;

  constructor(open: () => MikiriProjector, events: readonly Ev[], seat: number) {
    this.open = open;
    this.events = events;
    this.seat = seat;
    this.projector = open();
  }

  private unavailable(at: number): void {
    this.decisions.push({ at, step: null, actions: [], vocabulary: [], events: [], unjudgedReason: this.lost ?? 'outside_our_rules', ahead: [] });
  }

  private decision(at: number, frame: ProjectedFrame): void {
    const answer = answerAt(this.events, at, this.seat);
    const { actions, vocabulary, events } = portable(frame);
    const reads: PreparedAhead[] = [];
    actions.forEach((action, index) => {
      if (!AHEAD_CALLS.has(action) || (answer !== null && sameEvent(events[index], this.events[answer]))) return;
      const opened = this.projector.probe(events[index]);
      if (opened === null) throw new ReviewError('A call opened no observation.', 'hand_not_rebuilt');
      reads.push({ frame: opened, ...portable(opened), lead: vocabulary[index] });
    });
    this.decisions.push({ at, step: this.rows.length - 1, actions, vocabulary, events, unjudgedReason: null, ahead: reads });
  }

  private declaration(at: number): void {
    const previous = this.decisions.length ? this.decisions[this.decisions.length - 1] : null;
    if (previous !== null && previous.step !== null && previous.actions.includes(Action.RIICHI)) {
      const rows: { action: number; index: number; event: Ev }[] = [];
      previous.events.forEach((event, index) => {
        if (event.type === 'reach_dahai') {
          const discard = { ...event, type: 'dahai' };
          rows.push({ action: rulesAction(discard), index: previous.vocabulary[index], event: discard });
        }
      });
      rows.sort((a, b) => a.action - b.action || a.index - b.index);
      // The declaration has its own decision index but shares the draw's held tiles, predictions and temporal position.
      this.frames.push([at, this.rows[previous.step].held, previous.step]);
      this.decisions.push({
        at, step: previous.step, actions: rows.map(row => row.action), vocabulary: rows.map(row => row.index),
        events: rows.map(row => row.event), unjudgedReason: null, ahead: [],
      });
    } else {
      this.lost = this.lost ?? 'outside_our_rules';
      this.unavailable(at);
    }
  }

  /** The draw with riichi among its choices where the record declares it and only our table's limits rule it out
   *  (a riichi from under the stake, or with fewer live tiles than a turn needs). The riichis are those of the same
   *  hand at the start of a deal; the other choices and what the model reads stay as recorded. */
  private declarable(start: number, at: number, frame: ProjectedFrame | null): ProjectedFrame | null {
    const answer = answerAt(this.events, at, this.seat);
    if (frame === null || answer === null || this.events[answer].type !== 'reach'
        || frame.actions.some(([, event]) => event.type === 'reach_dahai')) return frame;
    const projector = this.open();
    let opened: ProjectedFrame | null = null;
    try {
      for (const event of this.redealt(start, at)) opened = projector.apply(privateEvent(event, this.seat));
    } finally {
      projector.close();
    }
    if (opened === null) return frame;
    const riichis = opened.actions.filter(([, event]) => event.type === 'reach_dahai');
    const mask = frame.mask.slice();
    for (const [index] of riichis) mask[index] = 1;
    return { ...frame, mask, actions: [...frame.actions, ...riichis].sort((a, b) => a[0] - b[0]) };
  }

  /** The seat's closed hand at its draw `at`, dealt to it as the dealer. Its concealed kans come first, each
   *  completed by one draw, and the recorded draw comes last. */
  private redealt(start: number, at: number): Ev[] {
    const opening = this.events[start];
    const held: string[] = [...opening.tehais[this.seat]];
    const kans: Ev[] = [];
    const markers: Ev[] = [];
    for (const event of this.events.slice(start + 1, at)) {
      if (event.type === 'dora') markers.push(event);
      if (event.actor !== this.seat) continue;
      if (event.type === 'tsumo') held.push(event.pai);
      else if (event.type === 'dahai' || event.type === 'kita') held.splice(held.indexOf(event.pai), 1);
      else if (event.type === 'ankan') {
        kans.push(event);
        for (const tile of event.consumed as string[]) held.splice(held.indexOf(tile), 1);
      }
    }
    const hands: string[][] = (opening.tehais as string[][]).map(() => new Array<string>(13).fill('?'));
    hands[this.seat] = [...held, ...kans.flatMap(kan => (kan.consumed as string[]).slice(0, 3))];
    const stream: Ev[] = [{
      ...opening, oya: this.seat, kyoku: this.seat + 1, tehais: hands,
      scores: (opening.scores as number[]).map(score => Math.max(score, RIICHI_STAKE)),
    }];
    kans.slice(0, markers.length).forEach((kan, index) => {
      stream.push({ type: 'tsumo', actor: this.seat, pai: kan.consumed[3] }, kan, markers[index]);
    });
    stream.push(this.events[at]);
    return stream;
  }

  private feed(start: number, at: number): void {
    const event = this.events[at];
    const kind = event.type;
    const own = event.actor === this.seat;
    if (event.dora_marker === '?' || (own && kind === 'tsumo' && event.pai === '?')
        || (kind === 'start_kyoku' && (event.tehais[this.seat] as string[]).includes('?'))) {
      this.lost = 'missing_information';
    }
    if (this.lost !== null) {
      if (own && ['tsumo', 'pon', 'chi', 'reach'].includes(kind)) this.unavailable(at);
      return;
    }
    if (own && ['chi', 'pon', 'daiminkan', 'hora', 'kita', 'dahai', 'reach', 'ankan', 'kakan'].includes(kind)) {
      const last = this.decisions.length ? this.decisions[this.decisions.length - 1] : null;
      if (last === null || answerAt(this.events, last.at, this.seat) !== at) this.unavailable(at - 1);
    }
    let frame: ProjectedFrame | null;
    try {
      frame = this.projector.apply(privateEvent(event, this.seat));
    } catch (error) {
      throw new ReviewError(error instanceof Error ? error.message : String(error), 'hand_not_rebuilt');
    }
    if (own && kind === 'tsumo') frame = this.declarable(start, at, frame);
    if (own && kind === 'reach') this.declaration(at);
    if (frame === null) return;
    this.rows.push(frame);
    if (frame.held.length) this.frames.push([at, frame.held, this.rows.length - 1]);
    if (frame.actions.length) this.decision(at, frame);
  }

  read(start: number, stop: number): PreparedHand {
    try {
      for (let at = start; at < stop; at += 1) this.feed(start, at);
    } finally {
      this.projector.close();
    }
    return { rows: this.rows, decisions: this.decisions, frames: this.frames };
  }
}

const f32 = Math.fround;

/** Round half to even, as Python's `round` does. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value);
  const rest = value - floor;
  if (rest > 0.5) return floor + 1;
  if (rest < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Build review options. They follow descending policy logits even when their probabilities round to the same value;
 *  equal logits retain native action order. The probabilities are single precision, as the reference computes them. */
function buildOptions(actions: readonly number[], events: readonly Ev[], logits: readonly number[],
                      classes: readonly (readonly number[])[] | null, value: number | null, temperature: number | null): Option[] {
  if (logits.some(logit => !Number.isFinite(logit))) throw new Error('The policy produced a non-finite legal logit.');
  const top = Math.max(...logits);
  const weights = logits.map(logit => f32(Math.exp(f32(logit - top))));
  let total = 0;
  for (const weight of weights) total = f32(total + weight);
  const order = logits.map((_, index) => index).sort((a, b) => logits[b] - logits[a] || a - b);
  let rewards: number[] | null = null;
  if (value !== null && temperature !== null) {
    if (!Number.isFinite(value) || !Number.isFinite(temperature)) throw new Error('The outcome decoder produced non-finite predictions.');
    const shifted = logits.map(logit => logit - top);
    const norm = Math.log(shifted.reduce((sum, logit) => sum + Math.exp(logit), 0));
    const logp = shifted.map(logit => logit - norm);
    const entropy = logp.reduce((sum, each) => sum + Math.exp(each) * each, 0);
    rewards = logp.map(each => value + temperature * (each - entropy));
  }
  return order.map(index => ({
    action: actions[index], event: clone(events[index]), probability: f32(weights[index] / total),
    classes: classes === null ? [] : [...classes[index]], reward: rewards === null ? null : rewards[index],
  }));
}

/** Marginalize atomic declarations, preserving each discard's original outcome and reward. */
function declarationOptions(atomic: readonly Option[], weights: readonly number[]): { options: Option[]; discards: Option[] } {
  const declarations = atomic.filter(item => item.event.type === 'reach_dahai');
  const discards = declarations.slice(0, weights.length).map((option, index) => {
    const event = { ...option.event, type: 'dahai' };
    return { ...option, action: rulesAction(event), event, probability: weights[index] };
  });
  let outcomes: number[] = [];
  let reward: number | null = null;
  if (declarations[0].classes.length) {
    outcomes = declarations[0].classes.map((_, column) => weights.reduce((sum, weight, row) => sum + weight * declarations[row].classes[column], 0));
  }
  if (weights.length && declarations[0].reward !== null) {
    reward = weights.reduce((sum, weight, row) => sum + weight * declarations[row].reward!, 0);
  }
  const reach: Option = {
    action: Action.RIICHI, event: { type: 'reach', actor: declarations[0].event.actor },
    probability: declarations.reduce((sum, option) => sum + option.probability, 0), classes: outcomes, reward,
  };
  const options = [...atomic.filter(item => item.action !== Action.RIICHI), reach];
  // A stable sort: equal probabilities keep their order.
  const ranked = options.map((item, index) => ({ item, index })).sort((a, b) => b.item.probability - a.item.probability || a.index - b.index);
  return { options: ranked.map(each => each.item), discards };
}

function decisionOptions(decision: PreparedDecision, logits: readonly number[], classes: readonly (readonly number[])[] | null,
                         value: number | null, temperature: number | null): { options: Option[]; discards: Option[] } {
  const atomic = buildOptions(decision.actions, decision.events, logits, classes, value, temperature);
  const scores = logits.filter((_, index) => decision.actions[index] === Action.RIICHI).sort((a, b) => b - a);
  if (!scores.length) return { options: atomic, discards: [] };
  const weights = scores.map(score => Math.exp(score - scores[0]));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return declarationOptions(atomic, weights.map(weight => weight / total));
}

function played(at: number, options: readonly Option[], events: readonly Ev[], seat: number): { played: number | null; reason: string | null } {
  const index = answerAt(events, at, seat);
  if (index === null) return { played: null, reason: null }; // the stream stops at its decision
  let answer = events[index];
  const passing = options.findIndex(option => option.action === Action.PASS);
  const matching = () => options.findIndex(option => sameEvent(option.event, answer));
  if (passing < 0) {
    // The seat's own turn: the next event is its move. A nine-terminals declaration is recorded as a hand result;
    // the draw identifies the declarer.
    if (events[at].type === 'tsumo' && answer.type === 'ryukyoku' && answer.reason === 'kyuushu') answer = { actor: events[at].actor, ...answer };
    const found = matching();
    return found >= 0 ? { played: found, reason: null } : { played: null, reason: 'outside_our_rules' };
  }
  if (answer.actor === seat && answer.type in PRIORITY) {
    const found = matching();
    return found >= 0 ? { played: found, reason: null } : { played: null, reason: 'outside_our_rules' };
  }
  if (answer.type === 'ryukyoku' && answer.reason === 'three_rons') return { played: null, reason: null };
  const observed = PRIORITY[answer.type] ?? 0;
  const claims = options.filter(option => option.event.type in PRIORITY).map(option => PRIORITY[option.event.type]);
  return { played: claims.every(claim => claim >= observed) ? passing : null, reason: null };
}

function reviewedDecision(at: number, options: Option[], unjudged: string | null, events: readonly Ev[], seat: number, speculativeDiscards: Option[]): Reviewed {
  const read = played(at, options, events, seat);
  const reason = unjudged ?? read.reason;
  let matched: boolean | null = null;
  let bad: boolean | null = null;
  if (reason === null && read.played !== null && options.length >= 2) {
    const made = options[read.played].probability;
    matched = made === Math.max(...options.map(option => option.probability));
    bad = made < BAD_MOVE;
  }
  return { at, options, played: read.played, matched, bad, reason, speculativeDiscards };
}

/** What the model read at one observation, cut down to what a review uses of it. */
interface StepReading {
  logits: number[];
  classes: number[][] | null;
  value: number | null;
  temperature: number | null;
}

function readStep(model: MikiriModel, out: ModelOutput, frame: number, vocabulary: readonly number[]): StepReading {
  const { info } = model;
  const logits = vocabulary.map(id => out.logits[frame * info.actions + id]);
  if (out.classes === null || out.valueProbs === null || out.temperature === null) return { logits, classes: null, value: null, temperature: null };
  const stride = info.actions * info.endingClasses;
  const classes = vocabulary.map(id => Array.from(out.classes!.subarray(frame * stride + id * info.endingClasses, frame * stride + (id + 1) * info.endingClasses)));
  let value = 0;
  const step = (info.valueMax - info.valueMin) / (info.valueBins - 1);
  for (let bin = 0; bin < info.valueBins; bin += 1) {
    const support = bin === info.valueBins - 1 ? info.valueMax : info.valueMin + bin * step;
    value += out.valueProbs[frame * info.valueBins + bin] * support;
  }
  return { logits, classes, value, temperature: out.temperature[frame] };
}

function heldTiles(model: MikiriModel, out: ModelOutput, frame: number, held: readonly number[]): HeldTile[] {
  const { info } = model;
  const perTile = info.opponents * info.tileDangerClasses;
  const base = frame * info.physicalTiles * perTile;
  return held.map(tile => ({
    pai: TILE_NAMES[tile],
    // The first class is no deal-in; the six after it are the ron point tiers.
    seats: Array.from({ length: info.opponents }, (_, opponent) => {
      const at = base + tile * perTile + opponent * info.tileDangerClasses;
      const values = Array.from(out.tiles!.subarray(at + 1, at + info.tileDangerClasses));
      if (values.some(value => !Number.isFinite(value))) throw new Error('The outcome decoder produced non-finite probabilities.');
      return values;
    }),
  }));
}

/** How many observations one inference call reads at most: bounds the output buffers and paces progress. */
const CHUNK = 8;

/** Review the hand `events[start:stop]` (from its `start_kyoku`) from `seat`'s side with one model. */
export function reviewHand(lib: Mikiri, model: MikiriModel, events: readonly Ev[], options: {
  seat: number; east: boolean; bot: string; start: number; stop: number; onFrames?: (done: number, total: number) => void;
}): HandReview {
  const { seat, east, bot, start, stop } = options;
  const withOutcome = model.info.hasOutcome;
  const open = () => lib.newProjector({ players: PLAYERS, seat, eastOnly: east, bot });
  let hand: PreparedHand;
  try {
    hand = new HandReader(open, events, seat).read(start, stop);
  } catch (error) {
    if (error instanceof ReviewError) return { start, stop, problem: error.message, decisions: [], tiles: [], frames: 0 };
    throw error;
  }
  const { rows } = hand;
  const cellCount = model.info.keys * model.info.slots;
  const actionCount = model.info.actions;

  // What each observation is read for: the decisions made at it, and the held-tile frames that share it.
  const decisionsAt = new Map<number, PreparedDecision>();
  for (const decision of hand.decisions) {
    if (decision.step !== null && events[decision.at].type !== 'reach') decisionsAt.set(decision.step, decision);
  }
  const heldAt = new Map<number, number[]>();
  for (const [, held, step] of hand.frames) heldAt.set(step, held);

  const readings = new Map<number, StepReading>();
  const tilesAt = new Map<number, HeldTile[]>();
  /** The read-ahead taken at a step: its leading vocabulary id and what the model read of the opened observation. */
  const taken = new Map<number, { ahead: PreparedAhead; reading: StepReading }>();

  if (rows.length) {
    const ring = model.newRing();
    try {
      const aheadSteps = new Set(hand.decisions.filter(decision => decision.ahead.length && decision.step !== null).map(decision => decision.step!));
      let at = 0;
      while (at < rows.length) {
        // A piece ends at the next read-ahead decision, the hand's last observation or the chunk bound.
        let last = Math.min(rows.length - 1, at + CHUNK - 1);
        for (let step = at; step <= last; step += 1) {
          if (aheadSteps.has(step)) {
            last = step;
            break;
          }
        }
        const frames = last - at + 1;
        const cells = new Int16Array(frames * cellCount);
        const masks = new Uint8Array(frames * actionCount);
        for (let frame = 0; frame < frames; frame += 1) {
          cells.set(rows[at + frame].cells, frame * cellCount);
          masks.set(rows[at + frame].mask, frame * actionCount);
        }
        const out = model.advance(ring, cells, masks, frames, withOutcome);
        for (let frame = 0; frame < frames; frame += 1) {
          const step = at + frame;
          const decision = decisionsAt.get(step);
          if (decision !== undefined) readings.set(step, readStep(model, out, frame, decision.vocabulary));
          const held = heldAt.get(step);
          if (held !== undefined && withOutcome) tilesAt.set(step, heldTiles(model, out, frame, held));
        }
        if (aheadSteps.has(last)) {
          const decision = decisionsAt.get(last)!;
          // The likeliest legal action where a row is read ahead of it; equal logits keep native order.
          const logits = readings.get(last)!.logits;
          let best = 0;
          for (let index = 1; index < logits.length; index += 1) if (logits[index] > logits[best]) best = index;
          const ahead = decision.ahead.find(read => read.lead === decision.vocabulary[best]);
          if (ahead !== undefined) {
            const probe = model.probe(ring, ahead.frame.cells, ahead.frame.mask, 1, withOutcome);
            taken.set(last, { ahead, reading: readStep(model, probe, 0, ahead.vocabulary) });
          }
        }
        at = last + 1;
        options.onFrames?.(at, rows.length);
      }
    } finally {
      ring.close();
    }
  }

  const choices = new Map<number, Option[]>();
  const conditional = new Map<number, Option[]>();
  for (const decision of hand.decisions) {
    if (decision.step === null) continue;
    if (events[decision.at].type === 'reach') {
      choices.set(decision.at, conditional.get(decision.step) ?? []);
      continue;
    }
    const reading = readings.get(decision.step)!;
    const made = decisionOptions(decision, reading.logits, reading.classes, reading.value, reading.temperature);
    choices.set(decision.at, made.options);
    if (made.discards.length) conditional.set(decision.step, made.discards);
  }
  const decisions: Reviewed[] = [];
  for (const decision of hand.decisions) {
    if (decision.step === null) {
      decisions.push({ at: decision.at, options: [], played: null, matched: null, bad: null, reason: decision.unjudgedReason ?? 'missing_information', speculativeDiscards: [] });
      continue;
    }
    const own = choices.get(decision.at)!;
    const discards = own.length && own[0].action === Action.RIICHI ? conditional.get(decision.step) ?? [] : [];
    let item = reviewedDecision(decision.at, own, decision.unjudgedReason, events, seat, discards);
    const read = events[decision.at].type === 'reach' ? undefined : taken.get(decision.step);
    if (read !== undefined) {
      const { ahead, reading } = read;
      item = { ...item, speculativeDiscards: buildOptions(ahead.actions, ahead.events, reading.logits, reading.classes, reading.value, reading.temperature) };
    } else if (item.reason === null && item.played === 0 && AHEAD_CALLS.has(item.options[0].action)) {
      // The record took the likeliest chi or pon: the decision it opened is the stream's own, at its event.
      const answer = answerAt(events, decision.at, seat);
      const opened = answer === null ? undefined : choices.get(answer);
      if (opened !== undefined) item = { ...item, speculativeDiscards: opened };
    }
    decisions.push(item);
  }
  const tiles = withOutcome ? hand.frames.map(([at, , step]) => ({ at, tiles: tilesAt.get(step) ?? [] })) : [];
  return { start, stop, problem: null, decisions, tiles, frames: rows.length };
}

/** Where each hand of a game's events starts and stops. */
export function handSpans(events: readonly Ev[]): [number, number][] {
  const starts: number[] = [];
  events.forEach((event, at) => { if (event.type === 'start_kyoku') starts.push(at); });
  return starts.map((start, index) => [start, index + 1 < starts.length ? starts[index + 1] : events.length]);
}

// ----- the stored review and what the page reads of it -----

export const FORMAT = 4;
const SHOWN_CLASSES = 18;
const SHOWN_STEP = 50;
const SHOWN_DIGITS = 5;

export interface StoredOption {
  event: Ev;
  p: number;
  classes: number[];
  reward: number | null;
}

export interface StoredDecision {
  at: number;
  played: number | null;
  matched: boolean | null;
  bad: boolean | null;
  options: StoredOption[];
  speculative_discards: StoredOption[];
}

export interface StoredReview {
  format: 4;
  bot_name: string;
  place_points: number[];
  points_per_pt: number | null;
  names: string[];
  seat: number;
  miai_seats: number[];
  mode: string;
  east: boolean;
  events: Ev[];
  results: unknown[];
  decisions: StoredDecision[];
  tiles: { at: number; tiles: HeldTile[] }[];
  summary: { decisions: number; matched: number; bad: number; agreement?: number };
  [key: string]: unknown;
}

/** Probabilities in fixed wire units. */
function quantized(values: readonly number[], length: number): number[] {
  if (values.length !== length || values.some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error(`Expected ${length} finite probabilities in [0, 1].`);
  }
  return values.map(value => roundHalfEven(value * 10000));
}

/** The first decision a review cannot judge, as the refusal the viewer gives for it; null when all are judged. */
export function reviewRefusal(hands: readonly HandReview[]): { code: string; message: string } | null {
  const refusals: Record<string, { code: string; message: string }> = {
    outside_our_rules: { code: 'log_outside_our_rules', message: 'The recorded moves do not follow the rules used for reviews.' },
    missing_information: { code: 'log_missing_information', message: 'The log is missing information needed to review this seat.' },
    hand_not_rebuilt: { code: 'log_hand_not_rebuilt', message: 'A hand in the log could not be reconstructed.' },
    ambiguous_record: { code: 'log_ambiguous_record', message: 'The log does not say which discard a call took.' },
  };
  for (const hand of hands) {
    if (hand.problem !== null) return refusals.hand_not_rebuilt;
    for (const decision of hand.decisions) {
      if (decision.reason !== null) return refusals[decision.reason] ?? refusals.outside_our_rules;
    }
  }
  return null;
}

/** What is kept of a review: the game as events, each hand's result, every decision of the seat, and the totals.
 *  Each decision is judged once, at the model's own precision, and stored as judged with its totals and with the
 *  probabilities it was judged on. */
export function reviewPayload(game: { names: readonly string[]; east: boolean; events: readonly Ev[]; results: readonly unknown[] },
                              seat: number, mode: string, hands: readonly HandReview[],
                              context: { botName: string; scoring: { placePoints: number[]; pointsPerPt: number; ptPerUnit: number } | null; miaiSeats: readonly number[] }): StoredReview {
  const { scoring } = context;
  const written = (option: Option): StoredOption => ({
    event: option.event, p: option.probability,
    classes: option.classes.length ? quantized(option.classes, 32) : [],
    reward: scoring === null || option.reward === null ? null : roundHalfEven(100 * (option.reward * scoring.ptPerUnit)),
  });
  const decisions = hands.flatMap(hand => hand.decisions);
  const judged = decisions.filter(item => item.matched !== null);
  return {
    format: FORMAT, bot_name: context.botName,
    place_points: scoring === null || !scoring.placePoints.length ? [] : [...scoring.placePoints],
    points_per_pt: scoring === null || !scoring.placePoints.length ? null : scoring.pointsPerPt,
    names: [...game.names], seat, miai_seats: [...context.miaiSeats], mode, east: game.east,
    events: [...game.events], results: [...game.results],
    decisions: decisions.map(item => ({
      at: item.at, played: item.played, matched: item.matched, bad: item.bad,
      options: item.options.map(written), speculative_discards: item.speculativeDiscards.map(written),
    })),
    tiles: hands.flatMap(hand => hand.tiles.map(frame => ({
      at: frame.at, tiles: frame.tiles.map(tile => ({ pai: tile.pai, seats: tile.seats.map(values => quantized(values, 6)) })),
    }))),
    summary: { decisions: judged.length, matched: judged.filter(item => item.matched).length, bad: judged.filter(item => item.bad).length },
  };
}

const coarse = (value: number): number => roundHalfEven(value / SHOWN_STEP) * SHOWN_STEP;

/** A stored review's agreement: its judged decisions' closeness, from the probabilities they were judged on. */
export function agreement(decisions: readonly StoredDecision[]): number {
  let total = 0;
  for (const decision of decisions) {
    if (decision.matched === null || decision.played === null) continue;
    const probabilities = decision.options.map(option => option.p);
    total += probabilities[decision.played] / Math.max(...probabilities);
  }
  return Number(total.toFixed(4));
}

/** What the page reads of a stored review: the chances and classes it draws, at the precision it draws them. */
export function shownReview(payload: StoredReview): StoredReview {
  const drawn = (option: StoredOption): StoredOption => ({
    event: option.event, p: Number(option.p.toFixed(SHOWN_DIGITS)),
    classes: option.classes.slice(0, SHOWN_CLASSES).map(coarse), reward: option.reward,
  });
  return {
    ...payload,
    summary: { ...payload.summary, agreement: agreement(payload.decisions) },
    decisions: payload.decisions.map(decision => ({
      ...decision, options: decision.options.map(drawn), speculative_discards: decision.speculative_discards.map(drawn),
    })),
    tiles: payload.tiles.map(frame => ({
      ...frame, tiles: frame.tiles.map(tile => ({ ...tile, seats: tile.seats.map(seat => seat.map(coarse)) })),
    })),
  };
}

/** Names the 37-kind id a held tile has; exported for tests. */
export const heldTileId = tileId;
