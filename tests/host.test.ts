// The in-browser host, end to end without a browser: a table is opened through the viewer's HTTP contract, played to
// its end over the table socket (the player's seat driven by the engine too), kept in the library, reviewed, and
// rebuilt from storage in the middle of the game as a reloaded page would rebuild it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { rules } from './lib/rules.mjs';
import { lib } from './lib/mikiri.mjs';
import { LocalEngine } from '../web/src/engine/local.ts';
import { MODEL_FILES, type EngineSession } from '../web/src/engine/engine.ts';
import { LocalHost, type SocketPort } from '../web/src/host/host.ts';
import { MemoryStore } from '../web/src/host/storage.ts';
import { NO_PACE, botAction, type LiveView } from '../web/src/host/tableSession.ts';
import { rulesAction, sameJson, type Ev } from '../web/src/host/tiles.ts';
import { gameId } from '../web/src/host/digest.ts';

const PROTOCOL = 'test-protocol';
const engine = new LocalEngine(lib, key => readFileSync(new URL(`../models/${MODEL_FILES[key]}`, import.meta.url)));

/** A deterministic generator, so a failing game can be played again. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function newHost(store: MemoryStore, seed: number, stopped?: (code: string, error: unknown) => void): LocalHost {
  return new LocalHost({ rules, engine, store, protocol: PROTOCOL, version: 'test', pace: NO_PACE, random: seeded(seed), sleep: async () => undefined, stopped });
}

/** Storage that refuses to keep a game for a while: the page "dies" between a game's last step and its keeping. */
class ForgetfulStore extends MemoryStore {
  refusals = 0;

  async addGame(game: Parameters<MemoryStore['addGame']>[0]): Promise<boolean> {
    if (this.refusals > 0) {
      this.refusals -= 1;
      throw new Error('The browser refused to keep the game.');
    }
    return super.addGame(game);
  }
}

interface StateMessage {
  type: string;
  revision: number;
  submission: string;
  refusal: unknown;
  view: LiveView;
  code?: string;
}

/** The player's page, as far as the table sees it: it follows the states and answers each decision as Miai would. */
class Player {
  readonly states: StateMessage[] = [];
  readonly errors: Record<string, unknown>[] = [];
  private end: { message(data: unknown): void; closed(): void } | null = null;
  private brain: EngineSession | null = null;
  private fed = 0;
  private answered = '';
  private over: (() => void) | null = null;
  private stopAt: number | null = null;
  readonly finished: Promise<void>;
  moves = 0;

  private readonly host: LocalHost;
  private readonly code: string;
  private readonly token: string;
  private readonly seat: number;
  private readonly east: boolean;
  /** How the seat plays: as Miai would, or its own way (a win where one is offered, no calls, the last tile of its
   *  hand otherwise), so that a hand played again does not come out the same. */
  private readonly policy: 'miai' | 'own';

  constructor(host: LocalHost, code: string, token: string, seat: number, east: boolean, policy: 'miai' | 'own' = 'miai') {
    this.host = host;
    this.code = code;
    this.token = token;
    this.seat = seat;
    this.east = east;
    this.policy = policy;
    this.finished = new Promise(resolve => { this.over = resolve; });
  }

  connect(): void {
    const port: SocketPort = { send: message => { queueMicrotask(() => void this.receive(message as StateMessage)); }, close: () => undefined };
    this.end = this.host.connect(this.code, port);
    this.end.message({ type: 'hello', player_token: this.token, protocol: PROTOCOL });
  }

  /** Stop answering once `moves` moves have gone out: the page is "closed". */
  stopAfter(moves: number): void {
    this.stopAt = moves;
  }

  disconnect(): void {
    this.end?.closed();
    this.end = null;
    this.brain?.close();
    this.brain = null;
  }

  private async receive(message: StateMessage): Promise<void> {
    if (message.type === 'error') {
      this.errors.push(message as unknown as Record<string, unknown>);
      return;
    }
    if (message.type !== 'state' || this.end === null) return;
    this.states.push(message);
    const { view } = message;
    if (view.over && !view.announcing) {
      this.over?.();
      return;
    }
    if (this.stopAt !== null && this.moves >= this.stopAt) {
      this.over?.();
      return;
    }
    const key = `${view.turn}:${message.submission}`;
    if (!message.submission || key === this.answered) return;
    if (view.waiting) {
      this.answered = key;
      this.send({ next: true }, view, message.submission);
      return;
    }
    if (!view.options.length) return;
    this.answered = key;
    if (this.policy === 'own') {
      const wanted = ['hora', 'none'].map(type => view.options.findIndex(option => option.type === type)).find(index => index >= 0);
      this.send({ pick: wanted ?? view.options.map(option => option.type).lastIndexOf('dahai') }, view, message.submission);
      return;
    }
    // The seat's own engine session reads the same private events the page was sent: on a page opened mid-game,
    // the game's opening and the hand it stands in; after that, whatever is new.
    let feed: Ev[];
    if (this.brain === null) {
      this.brain = engine.openSession({ model: '4', seat: this.seat, east: this.east, bot: 'C' });
      let start = view.events.length - 1;
      while (start > 0 && view.events[start].type !== 'start_kyoku') start -= 1;
      feed = [view.events[0], ...view.events.slice(start)];
    } else {
      feed = view.events.slice(this.fed);
    }
    this.fed = view.events.length;
    const result = await this.brain.feed(feed);
    if (this.end === null) return;
    const action = botAction(result, false);
    const options = view.options;
    const reach = options.findIndex(option => option.type === 'reach');
    if (action === 72 && reach >= 0) {
      const wanted = result.top_k.find(row => row.mjai?.type === 'reach_dahai')!.mjai!;
      const discard = view.riichi_discards.findIndex(option => option.pai === wanted.pai && option.tsumogiri === wanted.tsumogiri);
      assert.ok(discard >= 0, 'the declaration discard is offered');
      this.send({ riichi: reach, discard }, view, message.submission);
      return;
    }
    const pick = options.findIndex(option => {
      try {
        return rulesAction(option) === action;
      } catch {
        return false;
      }
    });
    assert.ok(pick >= 0, `the engine's move ${JSON.stringify(result.reply)} is among the options ${JSON.stringify(options)}`);
    this.send({ pick }, view, message.submission);
  }

  private send(action: object, view: LiveView, submission: string): void {
    this.moves += 1;
    this.end!.message({ type: 'action', action, decision_key: String(view.turn), submission });
  }
}

async function open(host: LocalHost, length: 'single' | 'east' | 'south', style = 'avoid_fourth') {
  const answer = await host.handle('POST', '/api/local/rooms', {
    revision: 'r', index: 2, request: { mode: '1h-3b', east: length === 'east', single: length === 'single', style, display_name: '  Tester  ' },
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body as { room_id: string; your_seat: number; your_token: string };
}

function checkStream(states: StateMessage[]): void {
  let revision = 0;
  let events = 0;
  for (const state of states) {
    assert.ok(state.revision > revision, 'revisions rise');
    revision = state.revision;
    assert.ok(state.view.events.length >= events, 'the event stream only grows');
    // Whatever the page is offered, it can answer: an open decision always has a submission to answer under.
    if (state.view.options.length || state.view.waiting) assert.ok(state.submission, `a decision without a submission at revision ${state.revision}`);
    events = state.view.events.length;
    // The player never sees another seat's hand or draw before the hand ends.
    for (const event of state.view.events) {
      if (event.type === 'tsumo' && event.actor !== state.view.seat) assert.equal(event.pai, '?');
      if (event.type === 'start_kyoku') {
        (event.tehais as string[][]).forEach((hand, seat) => { if (seat !== state.view.seat) assert.ok(hand.every(tile => tile === '?')); });
      }
    }
  }
}

test('a single hand: opened, played, kept, reviewed', { timeout: 600_000 }, async () => {
  const store = new MemoryStore();
  const host = newHost(store, 11);
  assert.deepEqual((await host.handle('GET', '/api/human-check', undefined)).body, { site_key: null, majsoul_links: false, tenhou_dispatch: false, health: false });
  const table = await open(host, 'single');
  assert.match(table.room_id, /^[A-Z0-9]{6}$/);
  const found = await host.handle('GET', `/api/rooms/${table.room_id}`, undefined);
  assert.equal(found.status, 200);
  const meta = (found.body as { room: { seats: Record<string, { kind: string; display_name: string }>; single: boolean } }).room;
  assert.equal(meta.single, true);
  assert.equal(meta.seats[String(table.your_seat)].display_name, 'Tester');
  assert.equal(Object.values(meta.seats).filter(seat => seat.kind === 'bot' && seat.display_name === 'Miai C').length, 3);
  assert.equal((await host.handle('POST', `/api/rooms/${table.room_id}/review`, { player_token: table.your_token })).status, 409, 'no review before the game ends');
  assert.equal((await host.handle('POST', `/api/rooms/${table.room_id}/log`, { player_token: 'wrong' })).status, 403);

  const player = new Player(host, table.room_id, table.your_token, table.your_seat, false);
  player.connect();
  await player.finished;
  assert.deepEqual(player.errors, []);
  checkStream(player.states);
  const last = player.states[player.states.length - 1].view;
  assert.ok(last.over && !last.waiting);
  assert.equal(last.events[last.events.length - 1].type, 'end_game');
  assert.equal(last.results.length, 1);
  assert.equal(last.place_points.length, 4);
  assert.equal(last.names[table.your_seat], 'Tester');

  // The finished game is in the library, by the id of its log.
  const kept = await host.handle('POST', `/api/rooms/${table.room_id}/log`, { player_token: table.your_token });
  const id = (kept.body as { id: string }).id;
  const library = await host.library();
  assert.equal(library.length, 1);
  assert.equal(library[0].id, id);
  assert.equal(library[0].source, 'table');
  assert.deepEqual(library[0].scores, [...library[0].scores!].map(Number));
  const log = await host.gameLog(id);
  assert.equal(gameId(log), id);
  assert.equal(log.log.length, 1);
  assert.ok(log.name.includes('Tester'));
  assert.equal((await host.handle('POST', `/api/rooms/${table.room_id}/leave`, { player_token: table.your_token })).body.state, 'over');

  // Its review, asked from the table and again from the library's log: the same review.
  const asked = await host.handle('POST', `/api/rooms/${table.room_id}/review`, { player_token: table.your_token });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  const review = asked.body as { id: string; status: string; estimate: number };
  assert.match(review.id, /^[0-9a-f]{20}$/);
  assert.equal(review.status, 'running');
  const pending = await host.handle('GET', `/api/reviews/${review.id}`, undefined);
  assert.equal((pending.body as { status: string }).status, 'running');
  const done = await host.reviewed(review.id);
  assert.equal(done?.status, 'done', done?.error);
  const status = (await host.handle('GET', `/api/reviews/${review.id}`, undefined)).body as { status: string; reviewer: string; review: any };
  assert.equal(status.status, 'done');
  assert.equal(status.reviewer, 'miai');
  const shown = status.review;
  assert.equal(shown.format, 4);
  assert.equal(shown.bot_name, 'Miai C');
  assert.equal(shown.mode, 'avoid_fourth');
  assert.equal(shown.names[shown.seat], 'Tester');
  assert.equal(shown.miai_seats.length, 3);
  assert.ok(!shown.miai_seats.includes(shown.seat));
  assert.ok(shown.decisions.length > 0);
  assert.ok(shown.tiles.length > 0);
  assert.equal(typeof shown.summary.agreement, 'number');
  // The player's seat was played by the same model in the same mode: the review agrees with every move.
  assert.equal(shown.summary.matched, shown.summary.decisions);
  for (const decision of shown.decisions) {
    assert.ok(decision.options.length > 0);
    assert.equal(decision.options[0].classes.length, 18);
    const total = decision.options.reduce((sum: number, option: { p: number }) => sum + option.p, 0);
    assert.ok(Math.abs(total - 1) < 1e-3, `chances sum to one (${total})`);
  }
  const again = await host.handle('POST', '/api/local/reviews', { revision: 'r', index: 2, request: { log, seat: shown.seat, mode: 'avoid_fourth' } });
  assert.deepEqual(again.body, { id: review.id, status: 'done' });
  assert.deepEqual((await host.handle('GET', `/api/reviews/${review.id}/model`, undefined)).body, { legacy: false });
  const source = (await host.handle('GET', `/api/review-logs/${review.id}`, undefined)).body as { log: unknown; seat: number; mode: string };
  assert.ok(sameJson(source.log, log));
  assert.equal(source.seat, shown.seat);

  // The hand is played on from a frame of the review. Miai plays it out at every seat (a simulation, reviewed in
  // its turn), and the player takes the seat over at a table of a single hand: both from the hand's own wall.
  const stored = (await host.reviewed(review.id))!.payload!;
  const frame = stored.decisions[Math.min(3, stored.decisions.length - 1)].at + 1;
  const start = stored.events.findIndex(event => event.type === 'start_kyoku');
  assert.equal((await host.handle('POST', `/api/reviews/${review.id}/simulate`, { at: stored.events.length, belief: 'recorded-wall' })).status, 409, 'no playing on from an ended hand');
  const simulating = await host.handle('POST', `/api/reviews/${review.id}/simulate`, { at: frame, belief: 'recorded-draws' });
  assert.equal(simulating.status, 200, JSON.stringify(simulating.body));
  // The hand is played out for the page that follows the review, not for the one that asked.
  assert.deepEqual((await host.debug() as { reviews: string[] }).reviews, [], 'asking for a simulation starts nothing yet');
  assert.equal(((await host.handle('GET', `/api/reviews/${(simulating.body as { id: string }).id}`, undefined)).body as { status: string }).status, 'running');
  const simulation = await host.reviewed((simulating.body as { id: string }).id);
  assert.equal(simulation?.status, 'done', simulation?.error);
  const branched = simulation!.payload!;
  assert.deepEqual(branched.names, ['Miai C', 'Miai C', 'Miai C', 'Miai C']);
  assert.deepEqual(branched.miai_seats, [0, 1, 2, 3]);
  assert.equal(branched.seat, shown.seat);
  const branch = branched.branch as { review: string; at: number; belief: string; sources: string[] };
  assert.equal(branch.review, review.id);
  assert.ok(branch.at >= frame - start + 1, 'the branch stands at the end of the step that holds the frame');
  assert.ok(sameJson(branched.events.slice(1, branch.at), stored.events.slice(start, start + branch.at - 1)), 'the same hand up to the frame');
  assert.equal(branched.events[branched.events.length - 1].type, 'end_game');
  assert.ok(branch.sources.every(each => each === 'recorded'));
  assert.equal((await host.library()).length, 1, 'a simulated hand is not a game of the library');
  assert.deepEqual((await host.handle('POST', `/api/reviews/${review.id}/simulate`, { at: frame, belief: 'recorded-wall' })).body, { id: simulation!.id, status: 'done' });

  const taken = await host.handle('POST', `/api/reviews/${review.id}/take-over`, { at: frame, belief: 'recorded-draws' });
  assert.equal(taken.status, 200, JSON.stringify(taken.body));
  const seatTaken = taken.body as { room_id: string; your_seat: number; your_token: string };
  assert.equal(seatTaken.your_seat, shown.seat);
  const again2 = new Player(host, seatTaken.room_id, seatTaken.your_token, seatTaken.your_seat, false);
  again2.connect();
  await again2.finished;
  assert.deepEqual(again2.errors, []);
  checkStream(again2.states);
  const opened = again2.states[0].view;
  assert.ok(opened.single);
  assert.ok(sameJson(opened.events.slice(1).map(event => event.type), stored.events.slice(start, start + opened.events.length - 1).map(event => event.type)), 'the table opens on the hand as it was');
  assert.ok(again2.states[again2.states.length - 1].view.over);
  // The seat was played by the same model again, from the same wall: the hand comes out the same, move for move,
  // and the same game is one entry of the library.
  assert.deepEqual((await host.handle('POST', `/api/rooms/${seatTaken.room_id}/log`, { player_token: seatTaken.your_token })).body, { id });
  assert.equal((await host.library()).length, 1);
  // Played another way from the same frame, it is another game.
  const other2 = (await host.handle('POST', `/api/reviews/${review.id}/take-over`, { at: frame, belief: 'recorded-wall' })).body as typeof seatTaken;
  const own = new Player(host, other2.room_id, other2.your_token, other2.your_seat, false, 'own');
  own.connect();
  await own.finished;
  assert.deepEqual(own.errors, []);
  const both = await host.library();
  assert.equal(both.length, 2, 'the hand played on another way is a game of its own');
  assert.equal(both[0].length, 'single');
  assert.notEqual(both[0].id, id);
  // And that game can be played on from in its turn: it was kept with its wall and its steps, the prefix included.
  const kept2 = (await host.game(both[0].id))!;
  assert.equal(kept2.replay!.hands.length, 1);
  assert.ok(kept2.replay!.hands[0].steps.length > 0);

  // A game exported from one library goes into another, and is reviewed there from another seat by another mode.
  const exported = await host.exportGame(id);
  const other = newHost(new MemoryStore(), 5);
  assert.deepEqual(await other.importGames([{ name: 'game.json', text: JSON.stringify(exported) }, { name: 'bad.json', text: '{"log":[]}' }]),
    { added: 1, duplicates: 0, failed: ['bad.json'] });
  assert.deepEqual(await other.importGames([{ name: 'game.json', text: JSON.stringify(exported) }]), { added: 0, duplicates: 1, failed: [] });
  // A third library is given the exported game as pasted text with its review request, and takes it in.
  const third = newHost(new MemoryStore(), 6);
  assert.equal((await third.handle('POST', '/api/reviews', { log, seat: 0, mode: 'first' })).status, 422, 'a bare log of another library is refused');
  const pasted = await third.handle('POST', '/api/local/reviews', { revision: 'r', index: 0, request: { log: exported, seat: 0, mode: 'first' } });
  assert.equal(pasted.status, 200, JSON.stringify(pasted.body));
  assert.equal((await third.library()).length, 1);
  assert.equal((await third.reviewed((pasted.body as { id: string }).id))?.status, 'done');
  const elsewhere = await other.handle('POST', '/api/reviews', { log, seat: (shown.seat + 1) % 4, mode: 'human' });
  assert.equal(elsewhere.status, 200, JSON.stringify(elsewhere.body));
  const second = await other.reviewed((elsewhere.body as { id: string }).id);
  assert.equal(second?.status, 'done', second?.error);
  assert.equal(second?.payload?.bot_name, 'Miai H');
  assert.notEqual(second?.id, review.id);
  // What the app cannot do offline is refused in the page's own terms.
  assert.equal(((await other.handle('POST', '/api/logs', { link: 'https://tenhou.net/0/?log=x' })).body as any).detail.code, 'log_fetch_failed');
  assert.equal((await other.handle('GET', '/api/reviews/00000000000000000000', undefined)).status, 404);

  // Positions kept from the review: in folders, under the folder's next number unless named, moved and removed.
  const seen = { bakaze: 'E', kyoku: 1, honba: 0, hand: ['1m'], drawn: null };
  const mistakes = await host.createFolder('  错题  ');
  assert.equal(mistakes.name, '错题');
  const one = await host.savePosition({ folder: mistakes.id, name: '', review: review.id, step: 7, shown: seen });
  const named = await host.savePosition({ folder: mistakes.id, name: ' 何切 ', review: review.id, step: 9, shown: seen });
  const two = await host.savePosition({ folder: mistakes.id, name: '', review: review.id, step: 11, shown: seen });
  assert.deepEqual([one.name, named.name, two.name], ['1', '何切', '2']);
  assert.deepEqual({ game: one.game, seat: one.seat, mode: one.mode, review: one.review, step: one.step }, { game: id, seat: shown.seat, mode: 'avoid_fourth', review: review.id, step: 7 });
  const later = await host.createFolder('以后再看');
  await host.movePosition(two.id, later.id);
  await host.renamePosition(one.id, '第一题');
  await host.renameFolder(later.id, '以后');
  let favorites = await host.favorites();
  assert.deepEqual(favorites.folders.map(folder => folder.name), ['错题', '以后']);
  assert.deepEqual(favorites.positions.map(position => [position.name, position.folder === mistakes.id]), [['第一题', true], ['何切', true], ['2', false]]);
  assert.equal((await host.savePosition({ folder: later.id, name: '', review: review.id, step: 13, shown: seen })).name, '3', 'the next number is the folder\'s own');
  await assert.rejects(host.savePosition({ folder: 'nowhere', name: '', review: review.id, step: 1, shown: seen }));
  await assert.rejects(host.savePosition({ folder: mistakes.id, name: '', review: simulation!.id, step: 1, shown: seen }), 'a hand Miai played out is not kept from');
  // A game taken out of the library while positions are of it only leaves the list; and with its reviews cleared,
  // a position still opens: its review is made again.
  const listed = (await host.library()).length;
  await host.deleteGame(id);
  assert.equal((await host.library()).length, listed - 1);
  assert.ok(await host.game(id) !== null, 'the game is kept for its positions');
  await store.clearReviews();
  const reopened = await host.openPosition(one.id);
  assert.deepEqual(reopened, { review: review.id, step: 7 });
  assert.equal((await host.reviewed(review.id))?.status, 'done');
  // Brought in again, the game is back in the list; taken out again, it goes with the last position of it.
  assert.deepEqual(await host.importGames([{ name: 'game.json', text: JSON.stringify(exported) }]), { added: 1, duplicates: 0, failed: [] });
  assert.equal((await host.library()).length, listed);
  await host.deleteGame(id);
  await host.deletePosition(one.id);
  await host.deleteFolder(later.id);
  assert.ok(await host.game(id) !== null, 'one position of it is left');
  await host.deletePosition(named.id);
  assert.equal(await host.game(id), null, 'the game goes with the last position of it');
  favorites = await host.favorites();
  assert.deepEqual([favorites.folders.map(folder => folder.name), favorites.positions.length], [['错题'], 0]);
});

test('an East game: left in the middle and rebuilt from storage', { timeout: 1_200_000 }, async () => {
  const store = new MemoryStore();
  const first = newHost(store, 23);
  const table = await open(first, 'east', 'balanced');
  const before = new Player(first, table.room_id, table.your_token, table.your_seat, true);
  before.stopAfter(14);
  before.connect();
  await before.finished;
  before.disconnect();
  assert.deepEqual(before.errors, []);
  const seen = before.states[before.states.length - 1].view;
  assert.ok(!seen.over);

  // A new page: another host over the same storage finds the table that was left, to offer its player the way back,
  // and rebuilds it from its journal.
  const second = newHost(store, 99);
  const left = await second.unfinished();
  assert.ok(left !== null, 'the table left in the middle is found');
  assert.deepEqual({ code: left.code, token: left.token, seat: left.seat, length: left.length, bot: left.bot, branch: left.branch },
    { code: table.room_id, token: table.your_token, seat: table.your_seat, length: 'east', bot: 'B', branch: false });
  const after = new Player(second, table.room_id, table.your_token, table.your_seat, true);
  after.connect();
  await after.finished;
  assert.deepEqual(after.errors, []);
  checkStream(after.states);
  const resumed = after.states[0].view;
  // The rebuilt table stands where the first left it, or further if the table had moved on without the page.
  assert.ok(resumed.events.length >= seen.events.length);
  assert.ok(sameJson(resumed.events.slice(0, seen.events.length), seen.events), 'the rebuilt table has the same history');
  const last = after.states[after.states.length - 1].view;
  assert.ok(last.over);
  assert.ok(last.results.length >= 4, 'an East game plays at least four hands');
  const library = await second.library();
  assert.equal(library.length, 1);
  assert.equal(library[0].length, 'east');
  assert.equal(library[0].table?.mode, 'balanced');
  // A stale move is refused, and a table that is over takes none.
  const leave = await second.handle('POST', `/api/rooms/${table.room_id}/leave`, { player_token: table.your_token });
  assert.equal((leave.body as { state: string }).state, 'over');
  assert.equal(await second.unfinished(), null, 'a finished table is not one to go back to');
  // A table given up is closed for good.
  const other = await open(second, 'single');
  assert.equal((await second.unfinished())?.code, other.room_id);
  await second.abandon(other.room_id);
  assert.equal(await second.unfinished(), null);
  assert.equal(await store.getRoom(other.room_id), null);
});

test('a game whose last step was written but which was never kept is kept when its table is rebuilt', { timeout: 600_000 }, async () => {
  const store = new ForgetfulStore();
  store.refusals = 1;
  let stopped: (() => void) | null = null;
  const halted = new Promise<void>(resolve => { stopped = resolve; });
  const first = newHost(store, 31, () => stopped?.());
  const table = await open(first, 'single');
  const before = new Player(first, table.room_id, table.your_token, table.your_seat, false);
  before.connect();
  await halted;
  before.disconnect();
  assert.equal((await first.library()).length, 0, 'the game was not kept');
  assert.equal((await store.getRoom(table.room_id))?.state, 'active');
  assert.equal((await first.handle('POST', `/api/rooms/${table.room_id}/log`, { player_token: table.your_token })).status, 409);

  // The page opens again: the journal holds the whole game, and the rebuilt table keeps it and shows its end.
  const second = newHost(store, 32);
  const after = new Player(second, table.room_id, table.your_token, table.your_seat, false);
  after.connect();
  await after.finished;
  assert.deepEqual(after.errors, []);
  const last = after.states[after.states.length - 1].view;
  assert.ok(last.over);
  assert.equal(last.events[last.events.length - 1].type, 'end_game');
  const library = await second.library();
  assert.equal(library.length, 1);
  // The table's own record follows its last frame into storage.
  for (let tries = 0; (await store.getRoom(table.room_id))?.state !== 'over' && tries < 100; tries += 1) await new Promise(resolve => { setTimeout(resolve, 10); });
  assert.equal((await store.getRoom(table.room_id))?.state, 'over');
  assert.ok((await store.getRoom(table.room_id))?.view?.over, 'with the view it ended on');
  const kept = await second.handle('POST', `/api/rooms/${table.room_id}/log`, { player_token: table.your_token });
  assert.deepEqual(kept.body, { id: library[0].id });
  assert.ok((await second.game(library[0].id))!.replay!.hands[0].steps.length > 0, 'with its wall and steps');

  // A simulation asked of one page and followed from another is the same simulation, its origin kept.
  const asked = (await second.handle('POST', `/api/rooms/${table.room_id}/review`, { player_token: table.your_token })).body as { id: string };
  const review = (await second.reviewed(asked.id))!;
  assert.equal(review.status, 'done', review.error);
  const frame = review.payload!.decisions[1].at + 1;
  const simulating = (await second.handle('POST', `/api/reviews/${asked.id}/simulate`, { at: frame, belief: 'recorded-draws' })).body as { id: string; status: string };
  assert.equal(simulating.status, 'running');
  const third = newHost(store, 33);
  // The page that asked only promised it: the page that follows it plays the hand out.
  const followed = await third.handle('GET', `/api/reviews/${simulating.id}`, undefined);
  assert.equal(followed.status, 200, JSON.stringify(followed.body));
  assert.equal((followed.body as { status: string }).status, 'running');
  const resumed = (await third.reviewed(simulating.id))!;
  assert.equal(resumed.status, 'done', resumed.error);
  assert.equal((resumed.payload!.branch as { review: string }).review, asked.id, 'the simulation still names the review it came from');
  assert.deepEqual(resumed.payload!.miai_seats, [0, 1, 2, 3]);
  await second.reviewed(simulating.id);

  // A review the engine gave out under (a phone takes a worker's memory; a page is replaced in the middle) is
  // unfinished, not refused: the page it failed on says so, and the next page makes it.
  const weak = Object.create(engine, { reviewHand: { value: () => Promise.reject(new Error('The engine worker failed: it ran out of memory')) } }) as typeof engine;
  const fourth = new LocalHost({ rules, engine: weak, store, protocol: PROTOCOL, version: 'test', pace: NO_PACE, random: seeded(34), sleep: async () => undefined });
  const seat = (review.seat + 1) % 4;
  const lost = await fourth.askReview(library[0].id, seat, review.mode) as { id: string; status: string };
  assert.equal(lost.status, 'running');
  assert.equal((await fourth.reviewed(lost.id))?.status, 'running', 'nothing final is written of it');
  assert.deepEqual((await fourth.handle('GET', `/api/reviews/${lost.id}`, undefined)).body, { id: lost.id, status: 'failed', error: 'review_failed' });
  const fifth = newHost(store, 35);
  assert.equal(((await fifth.handle('GET', `/api/reviews/${lost.id}`, undefined)).body as { status: string }).status, 'running');
  const made = (await fifth.reviewed(lost.id))!;
  assert.equal(made.status, 'done', made.error);
  assert.equal(made.payload!.seat, seat);

  // An engine that gives out once (a file that would not load as the app came back) costs the review nothing its
  // player sees: the same page makes it once more.
  let failures = 1;
  const shaky = Object.create(engine, { reviewHand: { value: (request: Parameters<typeof engine.reviewHand>[0]) => {
    if (failures > 0) {
      failures -= 1;
      return Promise.reject(new Error('Load failed'));
    }
    return engine.reviewHand(request);
  } } }) as typeof engine;
  const sixth = new LocalHost({ rules, engine: shaky, store, protocol: PROTOCOL, version: 'test', pace: NO_PACE, random: seeded(36), sleep: async () => undefined });
  const again = await sixth.askReview(library[0].id, (review.seat + 2) % 4, review.mode) as { id: string; status: string };
  const recovered = (await sixth.reviewed(again.id))!;
  assert.equal(recovered.status, 'done', recovered.error);
  assert.equal(failures, 0, 'the engine did give out once');
});
