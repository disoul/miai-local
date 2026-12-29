// A live table: one player against Miai on the real rules.
//
// The session owns the authoritative table, feeds each Miai seat the table's events, asks the seats to move, paces
// what the player sees, and waits for the player where the table needs them. Every display frame goes out through
// `publish`; every committed step is journalled so that a reloaded page rebuilds the same table.
//
// A port of the table half of Miai Riichi Viewer's `miai/riichi/tables.py` (TableGame, TableSession, Pace), without
// its database, broker and multi-process machinery.

import { Action, clone, rulesAction, type Ev } from './tiles.ts';
import { PLAYERS, SEATS, sortedWall, type GameLength } from './rules.ts';
import type { RulesModule } from './adapter.ts';
import { LiveTable, playTable } from './liveTable.ts';
import { privateEvent } from './review.ts';
import { firstDealer, handResults, tenhou6Log, type ResultEntry, type TenhouLog } from './tenhou6.ts';
import type { StepResult } from '../engine/mikiri.ts';

export const REPLACEMENT_CALLS: ReadonlySet<string> = new Set(['daiminkan', 'ankan', 'kakan', 'kita']);
const CALLS: ReadonlySet<string> = new Set(['chi', 'pon', ...REPLACEMENT_CALLS]);

/** How the table is paced, inference included in every wait:
 *
 *  - after any discard, a pause drawn from `discard` before the table goes on (the next draw, a call or a win), the
 *    same whether or not anyone could call it, so the pause never tells;
 *  - a Miai seat thinks at least `think` after its draw before it plays;
 *  - a chi or pon stays `call` before its caller thinks on; a kan stays `announce` before its replacement draw;
 *  - a riichi is announced with its discard, which holds the table `announce`; a win stays `announce` before its
 *    settlement.
 *
 *  Times are seconds. */
export interface Pace {
  discard: [number, number];
  think: number;
  call: number;
  announce: number;
}

export const DEFAULT_PACE: Pace = { discard: [0.4, 0.8], think: 0.8, call: 0.8, announce: 1.2 };
/** No waits at all: for tests and for rebuilding a table. */
export const NO_PACE: Pace = { discard: [0, 0], think: 0, call: 0, announce: 0 };

function paceWait(pace: Pace, events: readonly Ev[], thinking: boolean, discardPause: number): number {
  const kinds = new Set(events.map(event => event.type));
  if (kinds.has('dahai')) return discardPause;
  if (kinds.has('reach')) return 0;
  if ([...kinds].some(kind => REPLACEMENT_CALLS.has(kind))) return pace.announce + (thinking ? pace.think : 0);
  if ([...kinds].some(kind => CALLS.has(kind))) return pace.call + (thinking ? pace.think : 0);
  return thinking ? pace.think : 0;
}

/** A Miai seat at the table: it is given every step's events and asked for its move where the table waits for it. */
export interface BotSeat {
  /** The seat's private view of the table's next events, whole steps at a time. */
  feed(events: readonly Ev[]): void;
  /** What the engine answers at the decision the events fed so far leave the seat at. */
  decide(): Promise<StepResult>;
  close(): void;
}

/** The engine's answer as a rules action (the reference's `SimulationSeat.choose`). */
export function botAction(result: StepResult, declaring: boolean): number {
  if (!result.acted || result.reply === null) throw new Error('Miai has no decision for the active seat.');
  let reply = result.reply;
  if (declaring && result.top_k.length) {
    // A table can stand after a declaration, before its discard.
    const chosen = result.top_k.find(row => row.mjai !== null && row.mjai.type === 'reach_dahai');
    if (chosen !== undefined) reply = { ...chosen.mjai!, type: 'dahai' };
  }
  return rulesAction(reply);
}

/** What one table step made. */
export interface Played {
  events: Ev[];
  over: boolean;
  deciding: number[];
  /** The player's options at the decision the step leaves, and their rules actions. */
  options: Ev[];
  actions: number[];
  /** The wall the step dealt the next hand from; null when it dealt no hand. */
  wall: number[] | null;
  /** The discards a riichi would allow the player now, so the page can ask for one before declaring. */
  riichiDiscards: Ev[];
}

/** A journalled step: its actions, and the wall of the hand it dealt if it dealt one; or the player's Next hand. */
export type JournalRecord = { kind: 'step'; actions: Record<number, number>; wall?: number[] } | { kind: 'next' };

/** What a table is opened from, kept so the same table can be rebuilt. */
export interface TableHeader {
  code: string;
  token: string;
  created: number;
  length: GameLength;
  /** The player's seat. */
  seat: number;
  /** The first dealer. */
  dealer: number;
  /** The first hand's wall. */
  wall: number[];
  names: string[];
  /** Each seat's Miai mode, null at the player's seat. */
  styles: (string | null)[];
  /** The engine's bot id every Miai seat plays as. */
  bot: string;
  /** A table taken over from a review's frame: a single hand in the log's seats, dealt from `wall` at the hand's
   *  place in its game and played to the frame by `prefix` before the table goes on. */
  origin?: {
    review: string;
    scores: number[];
    round: number;
    honba: number;
    kyotaku: number;
    prefix: Record<number, number>[];
    /** Whether the game it comes from is East only. */
    east: boolean;
  };
}

/** Whether a table's seats play East only: a hand taken from a game keeps that game's length. */
export function tableEast(header: TableHeader): boolean {
  return header.origin?.east ?? header.length === 'east';
}

export interface LiveView {
  seat: number;
  names: string[];
  miai_seats: number[];
  east: boolean;
  single: boolean;
  events: Ev[];
  results: ResultEntry[];
  options: Ev[];
  riichi_discards: Ev[];
  turn: number;
  waiting: boolean;
  over: boolean;
  announcing: boolean;
  place_points: number[];
  points_per_pt: number | null;
}

export class PlayerError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'PlayerError';
    this.code = code;
  }
}

/** A finished game as its archive keeps it. */
export interface FinishedGame {
  /** The game's tenhou.net/6 log, the first dealer at seat 0. */
  log: TenhouLog;
  /** The game's complete MJAI events in the log's seats. */
  events: Ev[];
  /** The player's seat and Miai's seats, in the log's seats. */
  seat: number;
  miaiSeats: number[];
  names: string[];
  scores: number[];
  /** The player's place, from 1. */
  place: number;
}

export interface SessionOptions {
  rules: RulesModule;
  header: TableHeader;
  /** Opens the Miai seat at `seat`. */
  openBot: (seat: number) => BotSeat;
  /** Draws a uniformly shuffled complete wall. */
  shuffle: () => number[];
  pace?: Pace;
  /** A uniform draw in [0, 1), for the discard pause. */
  random?: () => number;
  sleep?: (seconds: number) => Promise<void>;
  /** Finish bonuses of the table's bot. */
  scoring?: { placePoints: number[]; pointsPerPt: number } | null;
  /** A display frame is ready: the player's view changed. */
  publish: () => void;
  /** A step was committed: append it to the table's journal. */
  journal: (record: JournalRecord) => void;
  /** The game ended: keep it before the frame that shows its end. */
  finished: (game: FinishedGame) => Promise<void> | void;
  /** The table cannot go on. */
  failed: (error: unknown) => void;
}

interface HumanMove {
  action: number;
  /** A riichi includes its declaration discard. */
  discard: Ev | null;
}

/** A uniformly shuffled complete wall, in the layout the table deals from. */
export function shuffledWall(random: () => number): number[] {
  const wall = sortedWall();
  for (let index = wall.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [wall[index], wall[other]] = [wall[other], wall[index]];
  }
  return wall;
}

/** One live game: the table, its Miai seats, and the player's decision when the table waits for one. */
export class TableSession {
  readonly header: TableHeader;
  readonly table: LiveTable;
  private readonly options: SessionOptions;
  private readonly pace: Pace;
  private readonly bots = new Map<number, BotSeat>();
  private readonly choices = new Map<number, number>();
  private steps = 0;
  private closed = false;

  events: Ev[] = [];
  private privateEvents: Ev[] = [];
  results: ResultEntry[] = [];
  over = false;
  private deciding: number[] = [];
  private offered: Ev[] = [];
  private offeredActions: number[] = [];
  private riichiDiscards: Ev[] = [];
  turn = 0;
  announcing = false;
  /** The next hand's deal, waiting for the player's Next hand. */
  private dealt: Played | null = null;
  private humanAction: HumanMove | null = null;
  private botActions: Record<number, number> | null = null;
  private playedAt = 0;
  private lastEvents: Ev[] = [];
  private discardPause = 0;
  private driving: Promise<void> | null = null;
  private driveAgain = false;
  finishedGame: FinishedGame | null = null;

  constructor(options: SessionOptions, records: readonly JournalRecord[] = []) {
    this.options = options;
    this.header = options.header;
    this.pace = options.pace ?? DEFAULT_PACE;
    const { header } = this;
    if (header.styles.length !== PLAYERS || header.styles[header.seat] !== null) throw new Error('A table seats one player and a Miai seat for each opponent.');
    const { origin } = header;
    this.table = origin === undefined
      ? LiveTable.dealt(options.rules, header.wall, { firstDealer: header.dealer, length: header.length })
      : LiveTable.fromWall(options.rules, header.wall, { scores: origin.scores, length: 'single', round: origin.round, honba: origin.honba, kyotaku: origin.kyotaku });
    const opening = this.table.opening(header.names);
    this.install(this.after(opening, false, null));
    // A table taken over from a review plays the hand's own steps to the frame first. A rebuilt table then plays the
    // journal's steps again. Neither is paced, and neither calls the model.
    const before: JournalRecord[] = (origin?.prefix ?? []).map(actions => ({ kind: 'step', actions }));
    for (const record of [...before, ...records]) {
      if (record.kind === 'next') {
        if (this.dealt !== null) this.goOn();
      } else {
        const played = this.advance(record.actions, () => {
          if (record.wall === undefined) throw new Error('The journal holds no wall for the hand this step deals.');
          return record.wall;
        });
        this.apply(played);
      }
    }
    if (!this.over) {
      // The seats are fed once: the game's opening and the hand the table stands in.
      for (const seat of SEATS) if (seat !== header.seat) this.bots.set(seat, options.openBot(seat));
      this.feed(this.currentHand());
    }
    this.playedAt = this.now();
  }

  private now(): number {
    return performance.now() / 1000;
  }

  private sleep(seconds: number): Promise<void> {
    if (seconds <= 0) return Promise.resolve();
    return (this.options.sleep ?? (wait => new Promise<void>(resolve => { setTimeout(resolve, wait * 1000); })))(seconds);
  }

  private sampleDiscard(): number {
    const [low, high] = this.pace.discard;
    return low + (high - low) * (this.options.random ?? Math.random)();
  }

  get seat(): number {
    return this.header.seat;
  }

  /** A hand has ended: the table waits for the player to go on. */
  get waiting(): boolean {
    return this.dealt !== null;
  }

  /** The game's opening and every event of the hand the table stands in (all of it, the next hand's deal included
   *  once the table has dealt it). */
  private currentHand(): Ev[] {
    const all = this.dealt === null ? this.events : [...this.events, ...this.dealt.events];
    let start = all.length - 1;
    while (start > 0 && all[start].type !== 'start_kyoku') start -= 1;
    return [all[0], ...all.slice(start)];
  }

  // ----- the rules -----

  private after(events: Ev[], over: boolean, wall: number[] | null): Played {
    const { table, seat } = this;
    const deciding = over ? [] : table.deciding();
    const mine = deciding.includes(seat);
    const options = mine ? table.options(seat) : [];
    return {
      events, over, deciding, options,
      actions: mine ? table.actionIds(seat) : [],
      wall,
      riichiDiscards: mine ? table.riichiDiscards(seat) : [],
    };
  }

  /** One step; one that ends a hand with the match going on deals the next hand from `wall()`. */
  private advance(actions: Readonly<Record<number, number>>, wall: () => number[]): Played {
    const played = playTable(this.table, actions);
    let events = played.events;
    let dealt: number[] | null = null;
    if (this.table.dealing) {
      dealt = wall();
      events = [...events, ...this.table.deal(dealt)];
    }
    this.steps += 1;
    this.choices.clear();
    return this.after(events, played.over, dealt);
  }

  private feed(events: readonly Ev[]): void {
    for (const [seat, bot] of this.bots) bot.feed(events.map(event => privateEvent(event, seat)));
  }

  /** A committed step of a live table: played, fed to the seats and journalled. */
  private play(actions: Readonly<Record<number, number>>, discard: Ev | null): Played {
    let played = this.advance(actions, this.options.shuffle);
    this.feed(played.events);
    this.options.journal({ kind: 'step', actions: { ...actions }, ...(played.wall === null ? {} : { wall: played.wall }) });
    if (discard === null) return played;
    // The rules still record two steps, as the seats and a rebuilt table do. The page does not wait between them.
    const discardActions = { [this.seat]: this.table.actionOf(this.seat, discard) };
    const discarded = this.advance(discardActions, this.options.shuffle);
    this.feed(discarded.events);
    this.options.journal({ kind: 'step', actions: discardActions, ...(discarded.wall === null ? {} : { wall: discarded.wall }) });
    played = { ...discarded, events: [...played.events, ...discarded.events] };
    return played;
  }

  /** Ask every deciding Miai seat for its move. */
  private async choose(): Promise<Record<number, number>> {
    const asked = this.table.deciding().filter(seat => this.bots.has(seat) && !this.choices.has(seat));
    const answers = await Promise.all(asked.map(async seat => {
      const declaring = this.table.declaring(seat);
      const result = await this.bots.get(seat)!.decide();
      let action = botAction(result, declaring);
      const legal = this.table.actionIds(seat);
      if (!legal.includes(action)) {
        // The engine and the table read the same rules; should they ever disagree, the seat passes or discards its
        // draw rather than stopping the table.
        const fallback = [Action.PASS, Action.TSUMOGIRI].find(each => legal.includes(each)) ?? legal[0];
        console.error(`Miai seat ${seat} answered rules action ${action}, which the table does not offer (${legal}); playing ${fallback}.`);
        action = fallback;
      }
      return [seat, action] as const;
    }));
    for (const [seat, action] of answers) this.choices.set(seat, action);
    return Object.fromEntries(this.choices);
  }

  // ----- the session -----

  /** Takes a step's events onto the table, and each finished hand's result. */
  private take(events: readonly Ev[]): void {
    this.events.push(...events);
    this.privateEvents.push(...events.map(event => privateEvent(event, this.seat)));
    if (events.some(event => event.type === 'end_kyoku' || event.type === 'end_game')) this.results = handResults(this.events);
  }

  /** Advance the decision turn and clear stale decision state before any frame of the next step. */
  private commitTurn(): void {
    this.turn += 1;
    this.deciding = [];
    this.offered = [];
    this.offeredActions = [];
    this.riichiDiscards = [];
    this.humanAction = null;
    this.botActions = null;
  }

  /** Install the final events and next decision of a committed step; at a hand's end, as far as the hand's
   *  `end_kyoku`, the next hand's deal waiting for Next hand. */
  private install(step: Played): void {
    let played = step;
    this.dealt = null;
    const end = played.events.findIndex(event => event.type === 'end_kyoku');
    if (end >= 0 && !played.over) {
      this.dealt = { ...played, events: played.events.slice(end + 1) };
      played = { events: played.events.slice(0, end + 1), over: false, deciding: [], options: [], actions: [], wall: null, riichiDiscards: [] };
    }
    this.take(played.events);
    this.over = played.over;
    this.deciding = played.deciding;
    this.offered = played.options;
    this.offeredActions = played.actions;
    this.riichiDiscards = played.riichiDiscards;
    this.playedAt = this.now();
    if (played.events.some(event => event.type === 'dahai')) {
      const declared = [...this.lastEvents, ...played.events].some(event => event.type === 'reach');
      this.discardPause = declared ? this.pace.announce : this.sampleDiscard();
    }
    this.lastEvents = played.events;
  }

  /** Takes a step's outcome into the session without pacing. */
  private apply(played: Played): void {
    if (this.waiting) this.goOn();
    this.commitTurn();
    this.install(played);
  }

  /** The player's Next hand: the next hand's deal goes on the table with its decision, a step of its own. */
  private goOn(): void {
    if (this.dealt === null) throw new PlayerError('move_illegal', 'The table is not waiting for the next hand.');
    const dealt = this.dealt;
    this.commitTurn();
    this.install(dealt);
  }

  view(): LiveView {
    const offered = this.humanAction === null && !this.waiting;
    const scoring = this.options.scoring ?? null;
    return {
      seat: this.seat,
      names: this.header.names,
      miai_seats: SEATS.filter(seat => this.header.styles[seat] !== null),
      east: tableEast(this.header),
      single: this.header.length === 'single',
      events: this.privateEvents,
      results: this.results,
      options: offered ? this.offered : [],
      riichi_discards: offered ? this.riichiDiscards : [],
      turn: this.turn,
      waiting: this.waiting,
      over: this.over,
      announcing: this.announcing,
      place_points: scoring === null || !scoring.placePoints.length ? [] : scoring.placePoints,
      points_per_pt: scoring === null || !scoring.placePoints.length ? null : scoring.pointsPerPt,
    };
  }

  /** The player's move for the decision `decisionKey` names: a pick of an option, a riichi with its discard, or
   *  Next hand. Refused with a `PlayerError` the page shows. The move is only taken here: the caller says so to the
   *  page and then calls `drive`, so that no frame of what the move leads to goes out before its acceptance. */
  submit(action: { pick?: number; riichi?: number; discard?: number; next?: boolean }, decisionKey: string): void {
    if (this.closed) throw new PlayerError('room_not_found', 'The table is closed.');
    if (decisionKey !== String(this.turn)) throw new PlayerError('move_stale', 'That move answers an earlier decision.');
    if (action.next) {
      this.goOn();
      this.options.journal({ kind: 'next' });
      return;
    }
    if (this.waiting) throw new PlayerError('table_waiting', 'The table waits for the next hand.');
    if (!this.deciding.includes(this.seat)) throw new PlayerError('not_your_turn', 'The table waits for another seat.');
    if (this.humanAction !== null) throw new PlayerError('move_stale', 'A move for this decision is already in.');
    if (action.riichi !== undefined) {
      const { riichi, discard } = action;
      if (!Number.isInteger(riichi) || riichi < 0 || riichi >= this.offered.length || this.offered[riichi].type !== 'reach'
          || discard === undefined || !Number.isInteger(discard) || discard < 0 || discard >= this.riichiDiscards.length) {
        throw new PlayerError('move_illegal', "That move is not one of the table's options.");
      }
      this.humanAction = { action: this.offeredActions[riichi], discard: this.riichiDiscards[discard] };
    } else {
      const pick = action.pick;
      if (pick === undefined || !Number.isInteger(pick) || pick < 0 || pick >= this.offeredActions.length || this.offered[pick].type === 'reach') {
        throw new PlayerError('move_illegal', "That move is not one of the table's options.");
      }
      this.humanAction = { action: this.offeredActions[pick], discard: null };
    }
  }

  /** Play on until the player is needed or the game ends. Safe to call at any time. */
  drive(): void {
    if (this.closed) return;
    if (this.driving !== null) {
      this.driveAgain = true;
      return;
    }
    this.driving = this.run().catch(error => {
      if (!this.closed) this.options.failed(error);
    }).finally(() => {
      this.driving = null;
      if (this.driveAgain && !this.closed) {
        this.driveAgain = false;
        this.drive();
      }
    });
  }

  private async run(): Promise<void> {
    if (this.over && this.finishedGame === null && !this.closed) {
      // A table rebuilt after its last step was journalled but before its game was kept (the page went away in the
      // pause before the end shows): the game is kept now, and the end shown.
      await this.finish();
      if (this.closed) return;
      this.options.publish();
      this.closeSeats();
      return;
    }
    while (!this.over && !this.waiting && !this.closed) {
      const bots = this.deciding.filter(seat => seat !== this.seat);
      if (this.botActions === null) this.botActions = await this.choose();
      if (this.closed) return;
      const actions: Record<number, number> = { ...this.botActions };
      let discard: Ev | null = null;
      let paced = true;
      if (this.deciding.includes(this.seat)) {
        if (this.humanAction === null && this.offeredActions.length === 1) {
          this.humanAction = { action: this.offeredActions[0], discard: null };
        } else if (this.humanAction === null) {
          return;
        } else {
          paced = false;
        }
        actions[this.seat] = this.humanAction.action;
        discard = this.humanAction.discard;
      }
      if (paced) {
        const thinking = bots.length > 0 || this.deciding.includes(this.seat);
        const wait = paceWait(this.pace, this.lastEvents, thinking, this.discardPause);
        await this.sleep(this.playedAt + wait - this.now());
        if (this.closed) return;
      }
      const played = this.play(actions, discard);
      await this.show(played);
    }
  }

  /** Put a step on the table frame by frame: the discard first, then what answers it. */
  private async show(step: Played): Promise<void> {
    let played = step;
    this.commitTurn();
    let events = played.events;
    const discard = events.findIndex(event => event.type === 'dahai');
    if (discard >= 0 && discard + 1 < events.length) {
      const declared = [...this.lastEvents, ...events.slice(0, discard + 1)].some(event => event.type === 'reach');
      this.discardPause = declared ? this.pace.announce : this.sampleDiscard();
      this.take(events.slice(0, discard + 1));
      this.options.publish();
      await this.sleep(this.discardPause);
      if (this.closed) return;
      played = { ...played, events: events.slice(discard + 1) };
      events = played.events;
    }
    let cut = -1;
    for (let at = 1; at < events.length; at += 1) {
      if (events[at].type === 'tsumo' && events.slice(0, at).some(event => REPLACEMENT_CALLS.has(event.type))) {
        cut = at;
        break;
      }
    }
    if (cut >= 0) {
      this.take(events.slice(0, cut));
      this.options.publish();
      await this.sleep(this.pace.announce);
      if (this.closed) return;
      played = { ...played, events: events.slice(cut) };
    }
    this.announcing = played.events.some(event => event.type === 'hora');
    this.install(played);
    if (played.over) await this.finish();
    if (this.closed) return;
    this.options.publish();
    if (this.announcing) {
      await this.sleep(this.pace.announce);
      if (this.closed) return;
      this.announcing = false;
      this.options.publish();
    }
    if (played.over) this.closeSeats();
  }

  /** The finished game as its archive keeps it: a tenhou.net/6 log, which seats the first dealer first, and the
   *  same game's events in those seats. */
  private async finish(): Promise<void> {
    const { header } = this;
    const log = tenhou6Log(this.events, header.names, tableEast(header));
    const first = firstDealer(this.events);
    const seated = (seat: number) => (((seat - first) % PLAYERS) + PLAYERS) % PLAYERS;
    const rotation = this.table.rotation;
    // The table's rotation seats its first dealer at native seat zero: the log's seats.
    if (rotation.firstDealer !== first) throw new Error("The table's first dealer and its events disagree.");
    const events = this.events.map(event => rotation.nativeEvent(clone(event)));
    const scores: number[] = events[events.length - 1].scores;
    const seat = seated(header.seat);
    const order = SEATS.slice().sort((a, b) => scores[b] - scores[a] || a - b);
    this.finishedGame = {
      log, events, seat,
      miaiSeats: SEATS.filter(each => header.styles[each] !== null).map(seated).sort((a, b) => a - b),
      names: log.name.slice(0, PLAYERS), scores, place: order.indexOf(seat) + 1,
    };
    await this.options.finished(this.finishedGame);
  }

  private closeSeats(): void {
    for (const bot of this.bots.values()) bot.close();
    this.bots.clear();
  }

  /** Where the table stands, for whoever looks into a table that seems stuck. */
  debug(): object {
    return {
      steps: this.steps, turn: this.turn, over: this.over, waiting: this.waiting, closed: this.closed, announcing: this.announcing,
      deciding: this.deciding, offered: this.offered.length, humanAction: this.humanAction, botActions: this.botActions,
      driving: this.driving !== null, driveAgain: this.driveAgain, events: this.events.length,
      last: this.events.slice(-4), dealt: this.dealt?.events.length ?? null,
    };
  }

  /** Whether the table is at rest: no step is being played or shown. */
  get idle(): boolean {
    return this.driving === null;
  }

  /** End the table: its seats close and nothing more is played. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeSeats();
    this.table.free();
  }
}
