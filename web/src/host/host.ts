// The app's own "server", inside the page.
//
// Miai Riichi Viewer's pages talk to a server over HTTP and one WebSocket per table. Here the same requests are
// answered by this object, in the browser: it opens and plays tables, keeps finished games in the library, and
// reviews them with the engine's workers. Nothing leaves the device.
//
// The routes and messages are the viewer's contract (`miai/riichi/contract.json`); what answers them replaces
// `miai/riichi/tables.py`'s TableService, `server/room_routes.py`, `analysis_routes.py` and the review workers.

import type { RulesModule } from './adapter.ts';
import { branchPoint } from './branch.ts';
import { digest20, gameId, randomCode, randomToken, secureRandom } from './digest.ts';
import { BOT_IDS, MODES, MODEL_RELEASE, modelOf, type Engine } from '../engine/engine.ts';
import { FAVORITES_KEY, nextName, type Favorites, type Folder, type Position, type PositionShown } from './favorites.ts';
import { FORMAT, handSpans, reviewPayload, reviewRefusal, shownReview, type HandReview } from './review.ts';
import { PLAYERS, SEATS, type GameLength } from './rules.ts';
import { privateEvent } from './review.ts';
import { gameEast, type GameEntry, type GameRecord, type GameReplay, type ReviewRecord, type RoomRecord, type Store } from './storage.ts';
import {
  DEFAULT_PACE, PlayerError, TableSession, botAction, shuffledWall, tableEast,
  type BotSeat, type FinishedGame, type JournalRecord, type LiveView, type Pace, type TableHeader,
} from './tableSession.ts';
import { handResults, tenhou6Log, type TenhouLog } from './tenhou6.ts';
import { playTable } from './liveTable.ts';
import type { Ev } from './tiles.ts';
import type { StepResult } from '../engine/mikiri.ts';

export const NAME_LENGTH = 16;
/** A kept game's title names where it was played. */
export const TABLE_TITLE = 'Miai Local Table';
const ROOM_MODE = '1h-3b';

/** How long a folder's or a saved position's name may be. */
const FAVORITE_NAME_LENGTH = 40;

/** How many times a review the engine gave out under is made again before its page is told. */
const REVIEW_RETRIES = 1;

/** Why a request is refused, as the viewer's pages read it. */
const STATUS: Readonly<Record<string, number>> = {
  room_not_found: 404, review_not_found: 404, hand_not_found: 404, log_not_found: 404,
  invalid_token: 403, not_authorized: 403,
  invalid_request: 422, review_mode_mismatch: 422, link_unrecognized: 422, log_unreadable: 422, log_unsupported: 422,
  game_not_finished: 409, branch_unavailable: 409, round_not_finished: 409,
  service_unavailable: 503, internal_error: 500,
};

export interface HostResponse {
  status: number;
  body: unknown;
}

/** One page's end of a table's socket. */
export interface SocketPort {
  send(message: object): void;
  close(): void;
}

interface MoveRefusal {
  type: 'error';
  code: string;
  message: string;
  params: Record<string, never>;
  decision_key: string;
  submission: string;
}

interface Room {
  record: RoomRecord;
  /** The live table; null once its game is over (the kept view answers then). */
  session: TableSession | null;
  sockets: Set<SocketPort>;
  revision: number;
  decisionKey: string | null;
  submission: string;
  accepted: boolean;
  refusal: MoveRefusal | null;
  /** Storage writes of this room, one after another. */
  writes: Promise<unknown>;
  /** A step could not be journalled: nothing more is written, so that what storage holds stays a table that was. */
  broken: boolean;
  /** The timer that puts the table away once no page is on it. */
  unload: ReturnType<typeof setTimeout> | null;
}

interface ReviewJob {
  record: ReviewRecord;
  started: number;
  estimate: number;
  done: Promise<void>;
}

/** What a simulation's review says of where it came from. */
interface StoredBranch {
  review: string;
  at: number;
  belief: string;
  sources: string[];
}

/** What a table's game was dealt and played with, hand by hand, in the log's seats: its walls and its journal. */
function replayOf(header: TableHeader, journal: readonly JournalRecord[]): GameReplay {
  // A table taken over from a review already sits in the log's seats; any other seats its first dealer at zero.
  const seated = (seat: number) => (header.origin === undefined ? (((seat - header.dealer) % PLAYERS) + PLAYERS) % PLAYERS : seat);
  const hands: GameReplay['hands'] = [{ wall: header.wall, steps: [...(header.origin?.prefix ?? [])] }];
  for (const record of journal) {
    if (record.kind !== 'step') continue;
    hands[hands.length - 1].steps.push(Object.fromEntries(Object.entries(record.actions).map(([seat, action]) => [seated(Number(seat)), action])));
    if (record.wall !== undefined) hands.push({ wall: record.wall, steps: [] });
  }
  return { hands };
}

/** A Miai seat over an engine session: every step's events go to the engine as they happen, so that by the time the
 *  table asks, the seat has usually already thought. */
class EngineBot implements BotSeat {
  private readonly session: ReturnType<Engine['openSession']>;
  private last: Promise<StepResult | null> = Promise.resolve(null);

  constructor(session: ReturnType<Engine['openSession']>) {
    this.session = session;
  }

  feed(events: readonly Ev[]): void {
    const before = this.last;
    this.last = before.then(() => this.session.feed(events));
    this.last.catch(() => undefined);
  }

  async decide(): Promise<StepResult> {
    const result = await this.last;
    if (result === null) throw new Error('A Miai seat was asked before it saw the table.');
    return result;
  }

  close(): void {
    this.session.close();
  }
}

/** A table left in the middle of its game. */
export interface Unfinished {
  code: string;
  token: string;
  seat: number;
  length: GameLength;
  /** The engine's bot id its Miai seats play as (`C`). */
  bot: string;
  /** Hands of it already played to their end. */
  hands: number;
  /** When it last moved, in seconds since the epoch. */
  updated: number;
  /** A single hand taken over from a review. */
  branch: boolean;
}

export interface HostOptions {
  rules: RulesModule;
  engine: Engine;
  store: Store;
  /** The contract identity the page and this host share. */
  protocol: string;
  version: string;
  pace?: Pace;
  random?: () => number;
  /** Seconds since the epoch. */
  clock?: () => number;
  sleep?: (seconds: number) => Promise<void>;
  /** Hold a name across every tab of this browser until the returned release is called: one tab plays a table. */
  lock?: (name: string) => Promise<() => void>;
  /** Whether any tab of this browser holds a name now. */
  locked?: (name: string) => Promise<boolean>;
  /** A table of this tab stopped on an error (its engine could not load or answer): tell the player. */
  stopped?: (code: string, error: unknown) => void;
  /** Word between this browser's tabs. */
  channel?: { post(message: unknown): void; listen(handler: (message: unknown) => void): void };
}

export class LocalHost {
  readonly options: HostOptions;
  private readonly rules: RulesModule;
  private readonly engine: Engine;
  private readonly store: Store;
  private readonly random: () => number;
  private readonly rooms = new Map<string, Promise<Room | null>>();
  /** The tables this tab has in memory, once loaded. */
  private readonly playing = new Map<string, Room>();
  /** How many of this tab's sockets ask for each table. */
  private readonly wanted = new Map<string, number>();
  /** What clears the hands a review kept on its way, once the review itself is kept. */
  private readonly forget = new Map<string, () => Promise<void>>();
  /** Tables this tab is putting away: their last writes are still on their way to storage. */
  private readonly closing = new Map<string, Promise<void>>();
  private readonly jobs = new Map<string, ReviewJob>();
  /** The last change to the saved positions, which the next one waits for. */
  private favoritesWrites: Promise<unknown> = Promise.resolve();
  /** Reviews this page could not finish for a reason of its own (an engine worker the system took away, storage that
   *  gave out, the page itself on its way out). Nothing of that is written down: the review stays unfinished in
   *  storage, and the next page makes it again from the hands already read. */
  private readonly failed = new Map<string, string>();
  /** The tables this tab plays, each held against the browser's other tabs. */
  private readonly held = new Map<string, () => void>();
  /** Page problems the app reported, newest last: kept in memory for whoever looks. */
  readonly problems: unknown[] = [];

  constructor(options: HostOptions) {
    this.options = options;
    this.rules = options.rules;
    this.engine = options.engine;
    this.store = options.store;
    this.random = options.random ?? secureRandom;
    options.channel?.listen(message => {
      const said = message as { type?: string; code?: string } | null;
      if (said?.type === 'room-closed' && typeof said.code === 'string') void this.dropped(said.code);
    });
  }

  /** Take a table for this tab. Another tab that plays it keeps it until it lets go: two tabs never play one table. */
  private async hold(code: string): Promise<void> {
    if (this.held.has(code) || this.options.lock === undefined) return;
    this.held.set(code, await this.options.lock(`miai-localweb-room-${code}`));
  }

  private letGo(code: string): void {
    this.held.get(code)?.();
    this.held.delete(code);
  }

  /** Another tab closed a table this tab plays. */
  private async dropped(code: string): Promise<void> {
    const loading = this.rooms.get(code);
    if (loading === undefined) return;
    this.rooms.delete(code);
    this.playing.delete(code);
    const room = await loading.catch(() => null);
    if (room === null) return;
    room.session?.close();
    room.session = null;
    for (const socket of room.sockets) socket.send({ type: 'error', code: 'room_not_found', message: `Table ${code} was closed.`, params: {} });
    room.sockets.clear();
    this.letGo(code);
  }

  private now(): number {
    return (this.options.clock ?? (() => Date.now() / 1000))();
  }

  // ----- HTTP -----

  /** Answer one request of the viewer's contract. */
  async handle(method: string, path: string, body: unknown): Promise<HostResponse> {
    try {
      return { status: 200, body: await this.route(method, path, body) };
    } catch (error) {
      if (error instanceof PlayerError) {
        return { status: STATUS[error.code] ?? 400, body: { detail: { code: error.code, message: error.message, params: {} } } };
      }
      console.error(`The local host failed at ${method} ${path}.`, error);
      return { status: 500, body: { detail: { code: 'internal_error', message: 'The request failed. Try again.', params: {} } } };
    }
  }

  private async route(method: string, path: string, body: unknown): Promise<unknown> {
    const request = (body ?? {}) as Record<string, any>;
    const parts = path.replace(/\/+$/, '').split('/').slice(2); // after /api
    const at = `${method} /${parts.map((part, index) => (index === 1 && ['rooms', 'reviews', 'review-logs', 'games'].includes(parts[0]) ? ':id' : part)).join('/')}`;
    const id = parts[1] ?? '';
    switch (at) {
      case 'GET /human-check':
        return { site_key: null, majsoul_links: false, tenhou_dispatch: false, health: false };
      case 'POST /page-problems':
        this.problems.push(request);
        if (this.problems.length > 50) this.problems.shift();
        return { recorded: true };
      case 'POST /rooms':
        return this.openTable(request);
      case 'POST /local/rooms':
        return this.openTable(request.request ?? {});
      case 'GET /rooms/:id': {
        const record = await this.record(id);
        if (record === null) throw new PlayerError('room_not_found', `Table ${id} not found.`);
        return { ready: true, room: this.meta(record) };
      }
      case 'POST /rooms/:id/leave':
        return this.leave(id, String(request.player_token ?? ''));
      case 'POST /rooms/:id/log': {
        const record = await this.seated(id, request);
        if (record.gameId === undefined) throw new PlayerError('game_not_finished', 'The game is not finished yet.');
        return { id: record.gameId };
      }
      case 'POST /rooms/:id/review': {
        const { gameId: game, review } = await this.seated(id, request);
        if (game === undefined || review === undefined) throw new PlayerError('game_not_finished', 'The game is not finished yet.');
        return this.askReview(game, review.seat, review.mode);
      }
      case 'POST /reviews':
        return this.reviewLog(request.log, request.seat, request.mode);
      case 'POST /local/reviews': {
        const asked = request.request ?? {};
        return this.reviewLog(asked.log, asked.seat, asked.mode);
      }
      case 'GET /reviews/:id':
        return this.reviewStatus(id);
      case 'GET /reviews/:id/model': {
        const review = await this.store.getReview(id);
        if (review === null) throw new PlayerError('review_not_found', 'No such review.');
        return { legacy: review.release !== MODEL_RELEASE };
      }
      case 'GET /review-logs/:id': {
        const review = await this.store.getReview(id);
        const game = review === null ? null : await this.store.getGame(review.gameId);
        if (review === null || game === null) throw new PlayerError('review_not_found', 'No such review.');
        return { log: game.log, seat: review.seat, mode: review.mode };
      }
      case 'POST /logs':
        throw new PlayerError('log_fetch_failed', 'This app works offline: it does not read game links. Paste a game log instead.');
      case 'POST /reviews/:id/simulate':
        return this.simulate(id, request.at, request.belief);
      case 'POST /reviews/:id/take-over':
        return this.takeOver(id, request.at);
      case 'POST /edits/check':
      case 'POST /edits/review':
      case 'POST /local/edits/review':
        throw new PlayerError('service_unavailable', 'This offline app does not analyse edited positions.');
      default:
        throw new PlayerError('invalid_request', `No such route: ${method} ${path}.`);
    }
  }

  // ----- tables -----

  private meta(record: RoomRecord): object {
    const { header } = record;
    const seats: Record<string, { kind: string; display_name: string }> = {};
    header.names.forEach((name, seat) => { seats[String(seat)] = { kind: seat === header.seat ? 'human' : 'bot', display_name: name }; });
    return { code: record.code, mode: ROOM_MODE, east: tableEast(header), single: header.length === 'single', seats };
  }

  private async openTable(request: Record<string, any>): Promise<object> {
    const { mode, east, single, style } = request;
    if (mode !== ROOM_MODE) throw new PlayerError('invalid_request', 'This app seats four players.');
    if (!MODES.includes(style)) throw new PlayerError('review_mode_mismatch', 'Choose a mode for a four-player game.');
    const name = String(request.display_name ?? '').trim().slice(0, NAME_LENGTH);
    if (!name) throw new PlayerError('invalid_request', 'A player needs a name at the table.');
    const length: GameLength = single ? 'single' : east ? 'east' : 'south';
    const bot = BOT_IDS[style];
    const seat = Math.floor(this.random() * PLAYERS);
    return this.createRoom({
      length, seat, dealer: Math.floor(this.random() * PLAYERS), wall: shuffledWall(this.random),
      names: SEATS.map(each => (each === seat ? name : `Miai ${bot}`)),
      styles: SEATS.map(each => (each === seat ? null : style)), bot,
    });
  }

  /** Open a table from what it is dealt with, and start it. A table that is `left` is only written down: the page
   *  that asked is about to be replaced by the table's own, and the table is dealt there, where its seats will live,
   *  as any table found in storage is. */
  private async createRoom(table: Omit<TableHeader, 'code' | 'token' | 'created'>, left = false): Promise<object> {
    let code = randomCode(this.random);
    while (await this.store.getRoom(code) !== null) code = randomCode(this.random);
    if (!left) await this.hold(code);
    const header: TableHeader = { code, token: randomToken(this.random), created: this.now(), ...table };
    const scoring = await this.engine.scoring(header.bot);
    const record: RoomRecord = {
      code, header, state: 'active', created: header.created, updated: header.created,
      scoring: scoring === null ? null : { placePoints: scoring.placePoints, pointsPerPt: scoring.pointsPerPt },
    };
    await this.store.putRoom(record);
    if (!left) {
      const room = this.start(record, []);
      this.rooms.set(code, Promise.resolve(room));
      this.playing.set(code, room);
      room.session!.drive();
    }
    return { room_id: code, your_seat: header.seat, your_token: header.token };
  }

  /** The player takes a review's seat over at a single-hand table, from the frame where `at` of the game's events
   *  have happened: the hand is dealt again from its own wall and played to there by its own steps. */
  private async takeOver(reviewId: string, at: unknown): Promise<object> {
    const { review, game } = await this.reviewedGame(reviewId);
    const names = SEATS.map(each => (each === review.seat ? game.names[each].slice(0, NAME_LENGTH) : `Miai ${review.bot}`));
    const point = branchPoint(this.rules, game, Number(at), names);
    point.table.free();
    return this.createRoom({
      length: 'single', seat: review.seat, dealer: 0, wall: point.wall, names,
      styles: SEATS.map(each => (each === review.seat ? null : review.mode)), bot: review.bot,
      origin: { review: reviewId, scores: point.scores, round: point.round, honba: point.honba, kyotaku: point.kyotaku, prefix: point.prefix, east: gameEast(game) },
    }, true);
  }

  /** A finished review and the game it is of. */
  private async reviewedGame(id: string): Promise<{ review: ReviewRecord; game: GameRecord }> {
    const review = await this.store.getReview(id);
    if (review === null) throw new PlayerError('review_not_found', 'No such review.');
    const game = await this.store.getGame(review.gameId);
    if (game === null) throw new PlayerError('branch_unavailable', 'The game of this review is no longer kept.');
    return { review, game };
  }

  /** The room's runtime, with its table dealt (and replayed from `journal` for a table found in storage). */
  private start(record: RoomRecord, journal: readonly JournalRecord[]): Room {
    const room: Room = {
      record, session: null, sockets: new Set(), revision: 0, decisionKey: null, submission: '', accepted: false, refusal: null,
      writes: Promise.resolve(), broken: false, unload: null,
    };
    // A table whose step cannot be written stops: playing on would leave a journal with a hole, which no page could
    // ever rebuild. What was written before stays a whole table, and a reloaded page plays on from it.
    const append = (entry: JournalRecord) => {
      room.writes = room.writes.then(async () => {
        if (room.broken) return;
        try {
          await this.store.appendJournal(record.code, entry);
          if (entry.kind === 'next') await this.store.putRoom({ ...room.record, updated: this.now() });
        } catch (error) {
          room.broken = true;
          console.error(`Table ${record.code} could not be saved.`, error);
          room.session?.close();
          this.options.stopped?.(record.code, error);
        }
      });
    };
    // Keeping the finished game is the one write whose failure the table must hear of: it is tried again when the
    // table is next rebuilt.
    const kept = (game: FinishedGame) => {
      const done = room.writes.then(() => {
        if (room.broken) throw new Error('The table could not be saved.');
        return this.keep(room, game);
      });
      room.writes = done.catch(() => undefined);
      return done;
    };
    const { header } = record;
    room.session = new TableSession({
      rules: this.rules, header, pace: this.options.pace ?? DEFAULT_PACE, random: this.random, sleep: this.options.sleep,
      scoring: record.scoring,
      openBot: seat => new EngineBot(this.engine.openSession({ model: modelOf(header.bot), seat, east: tableEast(header), bot: header.bot })),
      shuffle: () => shuffledWall(this.random),
      publish: () => this.publish(room),
      journal: append,
      finished: kept,
      failed: error => {
        // Every committed step is in the journal: a reloaded page rebuilds the table and plays on from there.
        console.error(`Table ${record.code} stopped.`, error);
        this.options.stopped?.(record.code, error);
      },
    }, journal);
    return room;
  }

  /** A room by its code: from memory, or rebuilt from storage (a page opened again on a table left mid-game). */
  private room(code: string): Promise<Room | null> {
    let loading = this.rooms.get(code);
    if (loading === undefined) {
      loading = (async () => {
        // A table this tab has just put away is read again only once all of it is written.
        await this.closing.get(code);
        let record = await this.store.getRoom(code);
        if (record !== null && record.state === 'active') {
          // A table in play belongs to one tab: wait for the tab that has it, then read what it left.
          await this.hold(code);
          record = await this.store.getRoom(code);
          if (record !== null && record.state === 'active' && !this.wanted.get(code)) {
            // Every page that asked for it has gone meanwhile: the table is left for whoever opens it next.
            this.letGo(code);
            this.rooms.delete(code);
            return null;
          }
        }
        if (record === null || record.state === 'over') this.letGo(code);
        if (record === null) return null;
        if (record.state === 'over') {
          return {
            record, session: null, sockets: new Set<SocketPort>(), revision: 0, decisionKey: null, submission: '', accepted: false,
            refusal: null, writes: Promise.resolve(), broken: false, unload: null,
          };
        }
        const room = this.start(record, await this.store.journal(code));
        room.record = { ...record, updated: this.now() };
        void this.store.putRoom(room.record).catch(() => undefined);
        room.session!.drive();
        return room;
      })();
      this.rooms.set(code, loading);
      loading.then(room => {
        if (room === null) this.rooms.delete(code);
        else if (this.rooms.get(code) === loading) this.playing.set(code, room);
      }, error => {
        console.error(`Table ${code} could not be rebuilt.`, error);
        this.rooms.delete(code);
        this.letGo(code);
      });
    }
    return loading;
  }

  /** What is known of a table without taking it for this tab: as this tab plays it, or as storage has it (another
   *  tab may be playing it, or nobody). */
  private async record(code: string): Promise<RoomRecord | null> {
    return this.playing.get(code)?.record ?? this.store.getRoom(code);
  }

  /** A table's record, for the page that holds its seat. */
  private async seated(code: string, request: Record<string, any>): Promise<RoomRecord> {
    const record = await this.record(code);
    if (record === null) throw new PlayerError('room_not_found', `Table ${code} not found.`);
    if (request.player_token !== record.header.token) throw new PlayerError('invalid_token', 'Invalid player token.');
    return record;
  }

  /** Keep a table's finished game in the library and name it in the room, before the frame that shows its end. */
  private async keep(room: Room, game: FinishedGame): Promise<void> {
    const { header } = room.record;
    const id = gameId(game.log);
    const now = this.now();
    const stamp = new Date(now * 1000).toISOString().replace('T', ' ').slice(0, 16);
    const style = header.styles.find(each => each !== null)!;
    await this.store.addGame({
      id, savedAt: Math.round(now * 1000), names: game.names, scores: game.scores, length: header.length, source: 'table',
      ...(header.origin === undefined ? {} : { east: header.origin.east }),
      table: { seat: game.seat, place: game.place, miaiSeats: game.miaiSeats, mode: style, bot: header.bot },
      log: { title: [TABLE_TITLE, stamp], ...game.log }, events: game.events,
      replay: replayOf(header, await this.store.journal(header.code)),
    });
    room.record = { ...room.record, state: 'over', updated: now, gameId: id, review: { seat: game.seat, mode: style } };
  }

  private view(room: Room): LiveView | null {
    return room.session !== null ? room.session.view() : room.record.view ?? null;
  }

  /** Send the player's view to every page at the table: a new decision gets a new submission id, an accepted move
   *  closes it until the table moves on, a refused one keeps the decision open under a new id. */
  private publish(room: Room): void {
    const view = this.view(room);
    if (view === null) return;
    const key = String(view.turn);
    if (key !== room.decisionKey) {
      room.decisionKey = key;
      room.submission = randomToken(this.random);
      room.accepted = false;
      room.refusal = null;
    }
    room.revision += 1;
    const { record } = room;
    const message = {
      type: 'state', ready: true, your_seat: String(record.header.seat), revision: room.revision,
      submission: room.accepted ? '' : room.submission, refusal: room.refusal, room: this.meta(record), view, match: {},
    };
    for (const socket of room.sockets) socket.send(message);
    if (view.over && !view.announcing && room.session !== null && room.session.over && record.state === 'over') {
      // The game's last frame: the table's seats are closed, and the kept view answers from now on.
      const session = room.session;
      room.session = null;
      room.record = { ...record, view: structuredClone(view) };
      void room.writes.then(() => this.store.putRoom(room.record)).then(() => {
        session.close();
        this.letGo(record.code);
      });
    }
  }

  /** A page's socket to a table: it says hello with its seat's token, then sends the player's moves. */
  connect(code: string, socket: SocketPort): { message(data: unknown): void; closed(): void } {
    let room: Room | null = null;
    let greeted = false;
    let gone = false;
    this.wanted.set(code, (this.wanted.get(code) ?? 0) + 1);
    const refuse = (errorCode: string, message: string) => socket.send({ type: 'error', code: errorCode, message, params: {} });
    const receive = async (message: Record<string, any>): Promise<void> => {
      if (message.type === 'ping') {
        socket.send({ type: 'pong' });
        return;
      }
      if (message.type === 'hello') {
        if (message.protocol !== this.options.protocol) {
          socket.send({ type: 'error', code: 'page_outdated', message: 'Reload this page to continue.', params: {}, protocol: this.options.protocol });
          return;
        }
        let found: Room | null;
        try {
          found = await this.room(code);
        } catch {
          if (!gone) refuse('room_not_found', `Table ${code} could not be opened again.`);
          return;
        }
        if (gone) return; // the page left while the table was being opened
        if (found === null) {
          refuse('room_not_found', `Table ${code} not found.`);
          return;
        }
        if (message.player_token !== found.record.header.token) {
          refuse('invalid_token', 'Invalid player token.');
          return;
        }
        room = found;
        greeted = true;
        if (room.unload !== null) clearTimeout(room.unload);
        room.unload = null;
        room.sockets.add(socket);
        this.publish(room);
        return;
      }
      if (!greeted || room === null) {
        refuse('invalid_request', 'The first message is not a hello.');
        return;
      }
      if (message.type === 'action') this.move(room, message);
    };
    return {
      message: (data: unknown) => {
        receive(data as Record<string, any>).catch(error => console.error(`Table ${code} could not read a message.`, error));
      },
      closed: () => {
        if (gone) return;
        gone = true;
        this.wanted.set(code, Math.max(0, (this.wanted.get(code) ?? 1) - 1));
        if (room === null) return;
        room.sockets.delete(socket);
        if (room.sockets.size === 0) this.putAway(room);
      },
    };
  }

  /** A table in play with no page on it is put away after a moment: its seats and its hold on the table are given
   *  up, and whichever page opens it next (in this tab or another) rebuilds it from its journal. */
  private putAway(room: Room, after = 8000): void {
    if (room.unload !== null) clearTimeout(room.unload);
    room.unload = setTimeout(() => {
      room.unload = null;
      const { code } = room.record;
      if (room.sockets.size > 0 || room.session === null || this.playing.get(code) !== room) return;
      if (!room.session.idle) {
        // Miai is in the middle of a step: look again once it has played.
        this.putAway(room, 2000);
        return;
      }
      const session = room.session;
      room.session = null;
      this.rooms.delete(code);
      this.playing.delete(code);
      session.close();
      const written = room.writes.then(() => {
        this.letGo(code);
        if (this.closing.get(code) === written) this.closing.delete(code);
      });
      this.closing.set(code, written);
    }, after);
  }

  private move(room: Room, message: Record<string, any>): void {
    const key = String(message.decision_key);
    const submission = String(message.submission ?? '');
    const refused = (code: string, text: string) => {
      room.refusal = { type: 'error', code, message: text, params: {}, decision_key: key, submission };
      if (key === room.decisionKey) room.submission = randomToken(this.random);
      room.accepted = false;
      this.publish(room);
    };
    if (room.session === null || room.broken) {
      refused(room.broken ? 'move_failed' : 'hand_over', room.broken ? 'The table stopped.' : 'The game is over.');
      return;
    }
    if (!submission || submission !== room.submission || room.accepted || key !== room.decisionKey) {
      refused('move_stale', 'That move answers an earlier decision.');
      return;
    }
    try {
      room.session.submit(message.action ?? {}, key);
    } catch (error) {
      if (error instanceof PlayerError) refused(error.code, error.message);
      else {
        console.error(`Table ${room.record.code} could not take a move.`, error);
        refused('move_failed', 'The table could not take that move.');
      }
      return;
    }
    // The acceptance goes out first, then the table plays on: a frame of the next decision must not be taken for
    // this one's.
    room.accepted = true;
    room.refusal = null;
    this.publish(room);
    room.session.drive();
  }

  private async leave(code: string, token: string): Promise<object> {
    const record = await this.store.getRoom(code);
    if (record === null) return { state: 'closed' };
    if (token !== record.header.token) throw new PlayerError('invalid_token', 'Invalid player token.');
    // Only a table this tab has in memory: one it still waits for (another tab plays it) is closed by that tab.
    const room = this.playing.get(code) ?? null;
    if ((room?.record ?? record).state === 'over') return { state: 'over' };
    // Whichever tab plays the table stops playing it: this one here, another by word between the tabs.
    if (room !== null) {
      room.session?.close();
      room.session = null;
      for (const socket of room.sockets) socket.send({ type: 'error', code: 'room_not_found', message: `Table ${code} was closed.`, params: {} });
      room.sockets.clear();
      await room.writes;
    }
    this.rooms.delete(code);
    this.playing.delete(code);
    await this.store.deleteRoom(code);
    this.letGo(code);
    this.options.channel?.post({ type: 'room-closed', code });
    return { state: 'closed' };
  }

  /** The table this browser left unfinished most lately, for a page that offers the way back to it: what it was
   *  opened as, how many of its hands are played, and when it last moved. A table another tab is playing right now
   *  was not left, and is not offered. */
  async unfinished(): Promise<Unfinished | null> {
    const open = (await this.store.listRooms()).filter(record => record.state === 'active').sort((a, b) => b.updated - a.updated);
    for (const record of open) {
      const name = `miai-localweb-room-${record.code}`;
      if (!this.held.has(record.code) && await this.options.locked?.(name).catch(() => false)) continue;
      const { header } = record;
      const hands = (await this.store.journal(record.code)).filter(entry => entry.kind === 'next').length;
      return { code: record.code, token: header.token, seat: header.seat, length: header.length, bot: header.bot, hands, updated: record.updated, branch: header.origin !== undefined };
    }
    return null;
  }

  /** Close a table its player gives up, as the page's own leave does. */
  async abandon(code: string): Promise<void> {
    const record = await this.store.getRoom(code);
    if (record !== null) await this.leave(code, record.header.token);
  }

  /** Forget tables left long ago: an unfinished one cannot be gone back to for ever, a finished one's game is in
   *  the library. */
  async sweep(maxAgeSeconds = 14 * 86400): Promise<void> {
    const cutoff = this.now() - maxAgeSeconds;
    for (const record of await this.store.listRooms()) {
      if (record.updated < cutoff && !this.rooms.has(record.code)) await this.store.deleteRoom(record.code);
    }
  }

  // ----- reviews -----

  private async reviewLog(log: unknown, seat: unknown, mode: unknown): Promise<object> {
    if (typeof log !== 'object' || log === null || !Array.isArray((log as TenhouLog).log)) throw new PlayerError('log_unreadable', 'Not a game log.');
    const id = gameId(log as TenhouLog);
    if (await this.store.getGame(id) === null) {
      // The pasted text of a game this app exported carries its events: it goes into the library first.
      const taken = await this.importGames([{ name: 'pasted', text: JSON.stringify(log) }]);
      if (taken.added + taken.duplicates === 0) {
        throw new PlayerError('log_unsupported', 'Only games kept in this library can be reviewed here. Import a game exported from this app.');
      }
    }
    return this.askReview(id, seat, mode);
  }

  /** Ask for the review of a kept game from one seat by one of Miai's modes: the same request is the same review,
   *  made once and kept. */
  async askReview(game: string, seat: unknown, mode: unknown): Promise<object> {
    if (typeof mode !== 'string' || !MODES.includes(mode)) throw new PlayerError('review_mode_mismatch', 'Choose a mode for a four-player game.');
    if (typeof seat !== 'number' || !SEATS.includes(seat)) throw new PlayerError('invalid_request', 'Choose a seat in this game.');
    const id = digest20({ game, seat, mode, release: MODEL_RELEASE, format: FORMAT });
    const running = this.jobs.get(id);
    if (running !== undefined) return this.progress(running);
    const stored = await this.store.getReview(id);
    if (stored !== null && stored.status === 'done' && stored.payload !== undefined) return { id, status: 'done' };
    const record = await this.store.getGame(game);
    if (record === null) throw new PlayerError('log_not_found', 'The game is not in the library.');
    return this.progress(this.startReview(id, record, seat, mode));
  }

  /** Make a review in the background: of a kept game, or (`simulation`) of the hand Miai first plays out from a
   *  frame of another review. */
  private startReview(id: string, source: GameRecord | { simulation: NonNullable<ReviewRecord['simulation']>; of: GameRecord },
                      seat: number, mode: string): ReviewJob {
    const bot = BOT_IDS[mode];
    const simulation = 'simulation' in source ? source.simulation : undefined;
    const record: ReviewRecord = {
      id, gameId: 'simulation' in source ? '' : source.id, seat, mode, bot, release: MODEL_RELEASE, status: 'running', created: this.now(),
      ...(simulation === undefined ? {} : { simulation }),
    };
    const job: ReviewJob = { record, started: performance.now(), estimate: 0, done: Promise.resolve() };
    this.jobs.set(id, job);
    this.failed.delete(id);
    const make = async () => {
      const pace = await this.store.getValue<number>('review.pace') ?? 0.09;
      let game: GameRecord;
      let branch: StoredBranch | undefined;
      if ('simulation' in source) {
        // Playing the hand out reads it at all four seats, its review at one more.
        job.estimate = Math.max(8, 1.2 * pace * 150 * (1 + PLAYERS / Math.max(1, Math.min(this.engine.parallel, PLAYERS))));
        const played = await this.simulated(source.of, source.simulation, bot);
        game = played.game;
        branch = played.branch;
        record.gameId = game.id;
        await this.store.putReview(record);
      } else {
        game = source;
      }
      const spans = handSpans(game.events);
      // Nearly every event of a hand is one observation for the model.
      const frames = spans.reduce((sum, [start, stop]) => sum + (stop - start), 0);
      if (branch === undefined) job.estimate = Math.max(3, 1.1 * pace * frames / Math.max(1, Math.min(this.engine.parallel, spans.length)));
      const hands = await this.reviewHands(id, game, seat, bot, spans);
      const refusal = reviewRefusal(hands);
      if (refusal !== null) throw new PlayerError(refusal.code, refusal.message);
      const scoring = await this.engine.scoring(bot);
      const payload = reviewPayload({ names: game.names, east: gameEast(game), events: game.events, results: handResults(game.events) },
        seat, mode, hands, { botName: `Miai ${bot}`, scoring, miaiSeats: branch !== undefined ? [...SEATS] : game.table?.miaiSeats ?? [] });
      if (branch !== undefined) payload.branch = branch;
      const seconds = (performance.now() - job.started) / 1000;
      const read = hands.reduce((sum, hand) => sum + hand.frames, 0);
      if (read > 0 && branch === undefined) await this.store.setValue('review.pace', seconds * Math.max(1, Math.min(this.engine.parallel, spans.length)) / read);
      await this.store.putReview({ ...record, status: 'done', finished: this.now(), seconds, payload });
      await this.forget.get(id)?.().catch(() => undefined);
    };
    const sleep = this.options.sleep ?? ((seconds: number) => new Promise<void>(resolve => { setTimeout(resolve, seconds * 1000); }));
    job.done = (async () => {
      try {
        await this.store.putReview(record);
        // The engine may give out under a review (a worker the system took the memory of, a file that would not
        // load as the app came back from the background): the pool has a fresh worker for the next request, and the
        // hands already read are kept, so the review is made once more before the page is told it failed.
        for (let attempt = 0; ; attempt += 1) {
          try {
            await make();
            break;
          } catch (error) {
            if (error instanceof PlayerError || attempt >= REVIEW_RETRIES) throw error;
            console.warn(`Review ${id} stopped and is made again.`, error);
            await sleep(1);
          }
        }
      } catch (error) {
        if (error instanceof PlayerError) {
          // A refusal is the review's answer (a hand that cannot be read): asked again, it would be the same.
          await this.store.putReview({ ...record, status: 'failed', finished: this.now(), error: error.code }).catch(() => undefined);
        } else {
          console.error(`Review ${id} failed.`, error);
          this.failed.set(id, 'review_failed');
        }
      } finally {
        this.forget.delete(id);
        this.jobs.delete(id);
      }
    })();
    return job;
  }

  /** Read a game's hands side by side, as many at once as the engine has workers, and join them in record order.
   *  Each hand is kept as it is read: a review whose page went away in the middle (a phone puts a page in the
   *  background away without asking) goes on from the hands it had, when its page comes back. */
  private async reviewHands(id: string, game: GameRecord, seat: number, bot: string, spans: [number, number][]): Promise<HandReview[]> {
    const key = (index: number) => `review.hand.${id}.${game.id}.${index}`;
    const hands = new Array<HandReview>(spans.length);
    let next = 0;
    const worker = async () => {
      while (next < spans.length) {
        const index = next;
        next += 1;
        const [start, stop] = spans[index];
        const kept = await this.store.getValue<HandReview>(key(index)).catch(() => null);
        if (kept !== null && kept.start === start && kept.stop === stop) {
          hands[index] = kept;
          continue;
        }
        hands[index] = await this.engine.reviewHand({ model: modelOf(bot), events: game.events, seat, east: gameEast(game), bot, start, stop });
        await this.store.setValue(key(index), hands[index]).catch(() => undefined);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(this.engine.parallel, spans.length)) }, worker));
    // The whole review is about to be kept: its hands need not be kept apart any longer.
    this.forget.set(id, () => Promise.all(spans.map((_, index) => this.store.setValue(key(index), null))).then(() => undefined));
    return hands;
  }

  /** Miai plays a review's hand out at every seat from the frame where `at` of the game's events have happened; the
   *  review of that hand, from the same seat by the same mode, goes on the desk. */
  private async simulate(reviewId: string, at: unknown, belief: unknown): Promise<object> {
    const { review, game } = await this.reviewedGame(reviewId);
    const simulation = { review: reviewId, at: Number(at), belief: String(belief) };
    // Refuse a frame that cannot be played on before a review is promised for it.
    branchPoint(this.rules, game, simulation.at, game.names).table.free();
    const id = digest20({ simulate: reviewId, at: simulation.at, release: MODEL_RELEASE, format: FORMAT });
    const running = this.jobs.get(id);
    if (running !== undefined) return this.progress(running);
    const stored = await this.store.getReview(id);
    if (stored !== null && stored.status === 'done' && stored.payload !== undefined) return { id, status: 'done' };
    // Only promised here: the page that asked is replaced by the review's own, and a hand begun under a page on its
    // way out would be lost with it. The page that follows the review finds it unfinished and makes it.
    if (stored === null || stored.status !== 'running') {
      await this.store.putReview({
        id, gameId: '', seat: review.seat, mode: review.mode, bot: BOT_IDS[review.mode], release: MODEL_RELEASE, status: 'running',
        created: this.now(), simulation,
      });
    }
    this.failed.delete(id);
    return { id, status: 'running', ahead: 0, elapsed: 0, estimate: 30 };
  }

  /** The hand as Miai plays it out from the frame, kept as a game of its own (never listed in the library). */
  private async simulated(game: GameRecord, simulation: NonNullable<ReviewRecord['simulation']>, bot: string): Promise<{ game: GameRecord; branch: StoredBranch }> {
    const names = SEATS.map(() => `Miai ${bot}`);
    const east = gameEast(game);
    const point = branchPoint(this.rules, game, simulation.at, names);
    const { table, history } = point;
    const seats = SEATS.map(seat => new EngineBot(this.engine.openSession({ model: modelOf(bot), seat, east, bot })));
    const steps: Record<number, number>[] = [];
    const played = [...history];
    try {
      seats.forEach((seat, index) => seat.feed(history.map(event => privateEvent(event, index))));
      for (let over = false; !over;) {
        const deciding = table.deciding();
        const answers = await Promise.all(deciding.map(async seat => botAction(await seats[seat].decide(), table.declaring(seat))));
        for (const [index, seat] of deciding.entries()) {
          if (!table.actionIds(seat).includes(answers[index])) throw new Error(`Miai seat ${seat} answered rules action ${answers[index]}, which the table does not offer.`);
        }
        const actions = Object.fromEntries(deciding.map((seat, index) => [seat, answers[index]]));
        const step = playTable(table, actions);
        over = step.over;
        steps.push(actions);
        played.push(...step.events);
        seats.forEach((seat, index) => seat.feed(step.events.map(event => privateEvent(event, index))));
      }
    } finally {
      for (const seat of seats) seat.close();
      table.free();
    }
    const log = tenhou6Log(played, names, east);
    const record: GameRecord = {
      id: gameId(log), savedAt: Math.round(this.now() * 1000), names, scores: played[played.length - 1].scores, length: 'single', east,
      source: 'simulation', log, events: played, replay: { hands: [{ wall: point.wall, steps: [...point.prefix, ...steps] }] },
    };
    await this.store.addGame(record);
    const after = played.slice(history.length).filter(event => event.type === 'tsumo' || event.type === 'dora');
    return {
      game: record,
      // Every draw and indicator after the frame is the game's own: the hand is played on from its real wall.
      branch: { review: simulation.review, at: history.length, belief: simulation.belief, sources: after.map(() => 'recorded') },
    };
  }

  private progress(job: ReviewJob): object {
    return { id: job.record.id, status: 'running', ahead: 0, elapsed: (performance.now() - job.started) / 1000, estimate: job.estimate || 30 };
  }

  private async reviewStatus(id: string): Promise<object> {
    const running = this.jobs.get(id);
    if (running !== undefined) return this.progress(running);
    const review = await this.store.getReview(id);
    if (review === null) throw new PlayerError('review_not_found', 'No such review.');
    if (review.status === 'done' && review.payload !== undefined) return { id, reviewer: 'miai', status: 'done', review: shownReview(review.payload) };
    const failed = this.failed.get(id);
    if (failed !== undefined) return { id, status: 'failed', error: failed };
    if (review.status === 'failed' && review.error !== undefined && review.error !== 'review_failed') return { id, status: 'failed', error: review.error };
    // Its page was closed while it ran, or could not finish it: the same review is made again.
    if (review.simulation !== undefined) {
      const source = await this.store.getReview(review.simulation.review);
      const of = source === null ? null : await this.store.getGame(source.gameId);
      if (of === null) return { id, status: 'failed', error: 'branch_unavailable' };
      return this.progress(this.startReview(id, { simulation: review.simulation, of }, review.seat, review.mode));
    }
    const game = await this.store.getGame(review.gameId);
    if (game === null) return { id, status: 'failed', error: 'log_not_found' };
    return this.progress(this.startReview(id, game, review.seat, review.mode));
  }

  /** Where every table and review of this tab stands. */
  async debug(): Promise<object> {
    const rooms: Record<string, object> = {};
    for (const [code, loading] of this.rooms) {
      const room = await Promise.race([loading.catch(() => null), new Promise<undefined>(resolve => { setTimeout(() => resolve(undefined), 200); })]);
      rooms[code] = room === undefined ? { loading: true } : room === null ? { gone: true } : {
        state: room.record.state, sockets: room.sockets.size, revision: room.revision, decisionKey: room.decisionKey,
        submission: room.submission !== '', accepted: room.accepted, refusal: room.refusal, session: room.session?.debug() ?? null,
      };
    }
    return { rooms, reviews: [...this.jobs.keys()], held: [...this.held.keys()], problems: this.problems.length };
  }

  /** Wait for a review to finish: for tests and scripts. */
  async reviewed(id: string): Promise<ReviewRecord | null> {
    await this.jobs.get(id)?.done;
    return this.store.getReview(id);
  }

  // ----- the library -----

  /** The pace of tables opened from now on. */
  setPace(pace: Pace): void {
    this.options.pace = pace;
  }

  /** The library's games, newest first: what was played or imported, not the hands Miai played out for a review,
   *  nor a game its player took out and a saved position still needs. */
  async library(): Promise<GameEntry[]> {
    return (await this.store.listGames()).filter(game => game.source !== 'simulation' && !game.hidden);
  }

  game(id: string): Promise<GameRecord | null> {
    return this.store.getGame(id);
  }

  /** Remove a game from the library, with the reviews made of it. A game some saved position is of only leaves the
   *  library's list: the position is read from it, and it goes when the last such position does. */
  async deleteGame(id: string): Promise<void> {
    if ((await this.favorites()).positions.some(position => position.game === id)) {
      await this.store.setGameHidden(id, true);
      return;
    }
    await this.forgetGame(id);
  }

  private async forgetGame(id: string): Promise<void> {
    for (const review of await this.store.listReviews()) {
      if (review.gameId === id) await this.store.deleteReview(review.id);
    }
    await this.store.deleteGame(id);
  }

  // ----- saved positions -----

  /** The player's folders and the positions kept in them, each in the order they were made. */
  async favorites(): Promise<Favorites> {
    const kept = await this.store.getValue<Favorites>(FAVORITES_KEY);
    return { folders: kept?.folders ?? [], positions: kept?.positions ?? [] };
  }

  /** One change at a time: read what is kept, change it, write it back. */
  private changeFavorites<T>(change: (favorites: Favorites) => T | Promise<T>): Promise<T> {
    const changed = this.favoritesWrites.then(async () => {
      const favorites = await this.favorites();
      const result = await change(favorites);
      await this.store.setValue(FAVORITES_KEY, favorites);
      return result;
    });
    this.favoritesWrites = changed.catch(() => undefined);
    return changed;
  }

  private newId(): string {
    return randomToken(this.random).slice(0, 16);
  }

  async createFolder(name: string): Promise<Folder> {
    const named = name.trim().slice(0, FAVORITE_NAME_LENGTH);
    if (!named) throw new PlayerError('invalid_request', 'A folder needs a name.');
    return this.changeFavorites(favorites => {
      const folder: Folder = { id: this.newId(), name: named, created: this.now() };
      favorites.folders.push(folder);
      return folder;
    });
  }

  async renameFolder(id: string, name: string): Promise<void> {
    const named = name.trim().slice(0, FAVORITE_NAME_LENGTH);
    if (!named) throw new PlayerError('invalid_request', 'A folder needs a name.');
    await this.changeFavorites(favorites => {
      const folder = favorites.folders.find(each => each.id === id);
      if (folder !== undefined) folder.name = named;
    });
  }

  /** Remove a folder with every position in it. */
  async deleteFolder(id: string): Promise<void> {
    const games = await this.changeFavorites(favorites => {
      const gone = favorites.positions.filter(position => position.folder === id);
      favorites.positions = favorites.positions.filter(position => position.folder !== id);
      favorites.folders = favorites.folders.filter(folder => folder.id !== id);
      return gone.map(position => position.game);
    });
    await this.releaseGames(games);
  }

  /** Keep the frame a review stands at: in a folder, under the name given or the folder's next number. */
  async savePosition(asked: { folder: string; name: string; review: string; step: number; shown: PositionShown }): Promise<Position> {
    const review = await this.store.getReview(asked.review);
    if (review === null) throw new PlayerError('review_not_found', 'No such review.');
    if (review.simulation !== undefined || await this.store.getGame(review.gameId) === null) {
      throw new PlayerError('branch_unavailable', 'Only a frame of a game in the library can be kept.');
    }
    if (!Number.isInteger(asked.step) || asked.step < 0) throw new PlayerError('invalid_request', 'No such frame.');
    return this.changeFavorites(favorites => {
      if (!favorites.folders.some(folder => folder.id === asked.folder)) throw new PlayerError('invalid_request', 'No such folder.');
      const position: Position = {
        id: this.newId(), folder: asked.folder, name: asked.name.trim().slice(0, FAVORITE_NAME_LENGTH) || nextName(favorites.positions, asked.folder),
        created: this.now(), game: review.gameId, seat: review.seat, mode: review.mode, review: review.id, step: asked.step, shown: asked.shown,
      };
      favorites.positions.push(position);
      return position;
    });
  }

  async renamePosition(id: string, name: string): Promise<void> {
    const named = name.trim().slice(0, FAVORITE_NAME_LENGTH);
    if (!named) throw new PlayerError('invalid_request', 'A position needs a name.');
    await this.changeFavorites(favorites => {
      const position = favorites.positions.find(each => each.id === id);
      if (position !== undefined) position.name = named;
    });
  }

  async movePosition(id: string, folder: string): Promise<void> {
    await this.changeFavorites(favorites => {
      if (!favorites.folders.some(each => each.id === folder)) throw new PlayerError('invalid_request', 'No such folder.');
      const position = favorites.positions.find(each => each.id === id);
      if (position !== undefined) position.folder = folder;
    });
  }

  async deletePosition(id: string): Promise<void> {
    const games = await this.changeFavorites(favorites => {
      const gone = favorites.positions.filter(position => position.id === id);
      favorites.positions = favorites.positions.filter(position => position.id !== id);
      return gone.map(position => position.game);
    });
    await this.releaseGames(games);
  }

  /** A game that was taken out of the library and kept only for positions goes with the last of them. */
  private async releaseGames(games: readonly string[]): Promise<void> {
    if (games.length === 0) return;
    const needed = new Set((await this.favorites()).positions.map(position => position.game));
    const hidden = new Set((await this.store.listGames()).filter(game => game.hidden).map(game => game.id));
    for (const id of new Set(games)) {
      if (!needed.has(id) && hidden.has(id)) await this.forgetGame(id);
    }
  }

  /** The review a position is read from and its step there. The review is asked for again from the position's game
   *  where it is no longer kept (reviews can be cleared, and a later model release makes them anew), so the page that
   *  opens it may find it still being made. */
  async openPosition(id: string): Promise<{ review: string; step: number }> {
    const position = (await this.favorites()).positions.find(each => each.id === id);
    if (position === undefined) throw new PlayerError('review_not_found', 'No such position.');
    const asked = await this.askReview(position.game, position.seat, position.mode) as { id: string };
    if (asked.id !== position.review) {
      await this.changeFavorites(favorites => {
        const kept = favorites.positions.find(each => each.id === id);
        if (kept !== undefined) kept.review = asked.id;
      });
    }
    return { review: asked.id, step: position.step };
  }

  /** How much the browser holds. */
  async counts(): Promise<{ games: number; reviews: number; tables: number }> {
    const [games, reviews, rooms] = await Promise.all([this.library(), this.store.listReviews(), this.store.listRooms()]);
    return { games: games.length, reviews: reviews.filter(review => review.status === 'done').length, tables: rooms.filter(room => room.state === 'active').length };
  }

  async gameLog(id: string): Promise<TenhouLog> {
    const game = await this.store.getGame(id);
    if (game === null) throw new Error('The game is not in the library.');
    return game.log;
  }

  /** A game as a file of its own: its tenhou.net/6 log, with the events this app reviews it from beside it. */
  async exportGame(id: string): Promise<object> {
    const game = await this.store.getGame(id);
    if (game === null) throw new Error('The game is not in the library.');
    const { log, events, replay, ...entry } = game;
    return { ...log, miai_localweb: { version: 1, entry, events, ...(replay === undefined ? {} : { replay }) } };
  }

  /** Keep games read from files this app exported. */
  async importGames(files: { name: string; text: string }[]): Promise<{ added: number; duplicates: number; failed: string[] }> {
    let added = 0;
    let duplicates = 0;
    const failed: string[] = [];
    for (const file of files) {
      try {
        const parsed = JSON.parse(file.text.replace(/^﻿/, '')) as unknown;
        const games = (Array.isArray(parsed) ? parsed : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { games?: unknown }).games)
          ? (parsed as { games: unknown[] }).games : [parsed]) as Record<string, any>[];
        if (!games.length) throw new Error('No game.');
        for (const read of games) {
          const { miai_localweb: kept, ...log } = read;
          if (typeof kept !== 'object' || kept === null || !Array.isArray(kept.events) || !Array.isArray(log.log)) throw new Error('Not a game exported from this app.');
          const id = gameId(log);
          const entry = (kept.entry ?? {}) as Partial<GameEntry>;
          const events = kept.events as Ev[];
          const end = events[events.length - 1];
          const record: GameRecord = {
            id, savedAt: typeof entry.savedAt === 'number' ? entry.savedAt : Math.round(this.now() * 1000),
            names: (log.name as string[]).slice(0, PLAYERS), scores: end?.type === 'end_game' ? end.scores : null,
            length: entry.length ?? (log.rule?.disp?.includes('東') ? 'east' : 'south'), source: entry.source === 'table' ? 'table' : 'import',
            ...(typeof entry.east === 'boolean' ? { east: entry.east } : {}),
            ...(entry.table === undefined ? {} : { table: entry.table }), log: log as TenhouLog, events,
            ...(typeof kept.replay === 'object' && kept.replay !== null && Array.isArray(kept.replay.hands) ? { replay: kept.replay as GameReplay } : {}),
          };
          if (await this.store.addGame(record)) added += 1;
          else if ((await this.store.listGames()).some(game => game.id === id && game.hidden)) {
            // Taken out of the library and kept for a saved position: it is back in the list.
            await this.store.setGameHidden(id, false);
            added += 1;
          } else duplicates += 1;
        }
      } catch {
        failed.push(file.name);
      }
    }
    return { added, duplicates, failed };
  }

  /** Every game of the library in one file, for safekeeping or another device. */
  async exportLibrary(): Promise<object> {
    const games = [];
    for (const entry of await this.library()) games.push(await this.exportGame(entry.id));
    return { app: 'miai-localweb', version: 1, exported: new Date(this.now() * 1000).toISOString(), games };
  }
}
