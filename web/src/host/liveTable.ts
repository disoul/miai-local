// The authoritative table and its seats' MJAI stream.
//
// The unchanged RiichiEnv core supplies legality, events, settlement and match progression. Every hand is dealt
// from a complete wall the caller gives. The core deals its own next hand in the step that ends a hand; the table
// keeps that hand's place in the match (dealer, round, counters and scores), sets its deal aside and waits for
// `deal`. A completed hand is replayed in the core's single-hand mode to retain its result objects; its emitted
// hand and payments must equal the authoritative run exactly.
//
// A port of Miai Riichi Viewer's `riichi_runtime/game/live_table.py`.

import { TILE_NAMES, WINDS, byTileId, clone, sameJson, tileId, tileType, type Ev } from './tiles.ts';
import { PLAYERS, SEATS, STARTING_POINTS, WALL_SIZE, dora, recordRule, type GameLength } from './rules.ts';
import {
  SeatRotation, actionChoices, gameMode, physicalWall, readView, tileKind,
  type ActionChoice, type NativeAction, type NativeTable, type NativeView, type RulesModule,
} from './adapter.ts';

const REASONS: Readonly<Record<string, string>> = {
  exhaustive_draw: 'exhaustive', nagashimangan: 'nagashi', kyushu_kyuhai: 'kyuushu',
  sufuurenta: 'four_winds', suucha_riichi: 'four_riichis', suukansanra: 'four_kans',
  sanchaho: 'three_rons',
};

export const TENHOU_YAKU: readonly string[] = [
  '門前清自摸和', '立直', '一発', '槍槓', '嶺上開花', '海底摸月', '河底撈魚', '平和', '断幺九', '一盃口',
  '自風 東', '自風 南', '自風 西', '自風 北', '場風 東', '場風 南', '場風 西', '場風 北',
  '役牌 白', '役牌 發', '役牌 中', '両立直', '七対子', '混全帯幺九', '一気通貫', '三色同順', '三色同刻',
  '三槓子', '対々和', '三暗刻', '小三元', '混老頭', '二盃口', '純全帯幺九', '混一色', '清一色', '人和',
  '天和', '地和', '大三元', '四暗刻', '四暗刻単騎', '字一色', '緑一色', '清老頭', '九蓮宝燈', '純正九蓮宝燈',
  '国士無双', '国士無双１３面', '大四喜', '小四喜', '四槓子', 'ドラ', '裏ドラ', '赤ドラ',
];
const LIMITS: Readonly<Record<number, string>> = { 2000: '満貫', 3000: '跳満', 4000: '倍満', 6000: '三倍満', 8000: '数え役満' };
// The core's own yaku ids, distinct from the renderer's Tenhou indices.
const NATIVE_SEAT_WIND_YAKU = 10;
const NATIVE_ROUND_WIND_YAKU = 11;
const TENHOU_ONE_HAN_CONTEXT: ReadonlySet<number> = new Set(['一発', '槍槓', '嶺上開花', '海底摸月', '河底撈魚'].map(name => TENHOU_YAKU.indexOf(name)));
const TENHOU_DOUBLE_RIICHI = TENHOU_YAKU.indexOf('両立直');
const TENHOU_DORA = TENHOU_YAKU.indexOf('ドラ');
const TENHOU_URA = TENHOU_YAKU.indexOf('裏ドラ');
const TENHOU_RED = TENHOU_YAKU.indexOf('赤ドラ');
// Han of each Tenhou yaku in an open and in a closed hand (the host rules' static table).
const FAN: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 0, 2, 2, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [1, 1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
];
/** The seed of deals the core makes on its own; the table always replaces them with the caller's walls. */
const CORE_SEED = 0;

function handNames(hand: readonly number[]): string[] {
  return hand.map(tileKind).sort((a, b) => a - b).map(kind => TILE_NAMES[kind]);
}

function logFrom(table: NativeTable, at: number): Ev[] {
  return JSON.parse(table.log_from(at)) as Ev[];
}

interface Hand {
  /** The hand's wall in the core's reset order (physical identities). */
  wall: number[];
  start: Ev;
  events: Ev[];
  actions: Record<number, NativeAction>[];
}

function copiedHand(hand: Hand): Hand {
  return { wall: [...hand.wall], start: clone(hand.start), events: clone(hand.events), actions: clone(hand.actions) };
}

/** One table's complete reversible rules and stream position, without its bots. */
export interface TableCheckpoint {
  env: NativeTable;
  hand: Hand;
  at: number;
  scores: number[];
  dora: Ev[];
  next: Ev | null;
}

/** A complete table, adopting a real environment immediately after its deal.
 *
 *  `play` commits one core step. That step can include a discard and the next draw, or a hand's end. Its complete
 *  event batch is authoritative; there is no synthetic intermediate rules position. After a hand that leaves the
 *  match going, `dealing` holds until `deal` gives the next hand its wall. */
export class LiveTable {
  readonly rules: RulesModule;
  readonly rotation: SeatRotation;
  readonly length: GameLength;
  env: NativeTable;
  private at: number;
  private dora: Ev[] = [];
  /** The core's start_kyoku for a hand that waits for its wall. */
  private next: Ev | null = null;
  private hand: Hand;
  private scores: number[];
  private opened: Ev[];

  constructor(rules: RulesModule, env: NativeTable, options: { length: GameLength; firstDealer: number }) {
    if (readView(env).game_mode !== gameMode(options.length)) throw new Error("The environment's game mode and table length disagree.");
    this.rules = rules;
    this.env = env;
    this.rotation = new SeatRotation(options.firstDealer);
    this.length = options.length;
    this.at = env.log_len();
    this.hand = this.captureHand();
    this.scores = [...this.hand.start.scores];
    this.opened = this.render(this.hand.events, null);
  }

  /** A table playing one hand, East only, or East and South, its first hand dealt from `wall` (a complete wall in
   *  our wall layout and 37 kinds) by `firstDealer`. Native seat zero still begins East 1. */
  static dealt(rules: RulesModule, wall: readonly number[], options: { firstDealer: number; length: GameLength }): LiveTable {
    const env = rules.newTable(gameMode(options.length), CORE_SEED);
    env.reset(0, Uint8Array.from(physicalWall(wall, 0)), 0, Int32Array.from(SEATS.map(() => STARTING_POINTS)), 0, 0);
    return new LiveTable(rules, env, options);
  }

  /** Deal the caller's complete wall at a given hand of a match. */
  static fromWall(rules: RulesModule, wall: readonly number[], options: {
    scores: readonly number[]; length: GameLength; round?: number; honba?: number; kyotaku?: number;
  }): LiveTable {
    const { scores, length, round = 0, honba = 0, kyotaku = 0 } = options;
    if (scores.length !== PLAYERS || scores.some(score => !Number.isInteger(score) || score % 100 !== 0)) {
      throw new Error('A table requires one opening score per seat in whole hundreds of points.');
    }
    const env = rules.newTable(gameMode(length), CORE_SEED);
    const oya = round % PLAYERS;
    env.reset(oya, Uint8Array.from(physicalWall(wall, oya)), Math.floor(round / PLAYERS), Int32Array.from(scores), honba, kyotaku);
    return new LiveTable(rules, env, { length, firstDealer: 0 });
  }

  get over(): boolean {
    return this.env.done();
  }

  /** A hand has ended, the match goes on, and the next hand waits for `deal`. */
  get dealing(): boolean {
    return this.next !== null;
  }

  opening(names: readonly string[]): Ev[] {
    if (names.length !== PLAYERS || !names.every(name => typeof name === 'string')) throw new Error('A game names each player.');
    const start: Ev = { type: 'start_game', names: [...names], aka_flag: true, num_players: PLAYERS, rule: recordRule(this.length === 'east') };
    return [start, ...clone(this.opened).map(event => this.rotation.publicEvent(event))];
  }

  deciding(): number[] {
    if (this.over) throw new Error('The game is over.');
    if (this.dealing) throw new Error('The next hand waits for its wall.');
    return readView(this.env).active_players.map(this.rotation.publicSeat).sort((a, b) => a - b);
  }

  private choices(seat: number): ActionChoice[] {
    if (!this.deciding().includes(seat)) throw new Error(`Seat ${seat} does not decide this step.`);
    return actionChoices(this.rules, this.env, this.rotation.nativeSeat(seat))
      .map(choice => ({ ...choice, event: this.rotation.publicEvent(choice.event) }));
  }

  options(seat: number): Ev[] {
    return this.choices(seat).map(choice => choice.event);
  }

  /** The seat's legal rules action ids, in order. */
  actionIds(seat: number): number[] {
    return this.choices(seat).map(choice => choice.actionId);
  }

  actionOf(seat: number, reaction: Ev): number {
    for (const choice of this.choices(seat)) {
      if (sameJson(choice.event, reaction)) return choice.actionId;
    }
    throw new Error(`Seat ${seat} cannot play ${JSON.stringify(reaction)} now.`);
  }

  riichiDiscards(seat: number): Ev[] {
    const choice = this.choices(seat).find(each => each.actionId === 72);
    if (choice === undefined) return [];
    const preview = this.env.fork();
    try {
      const native = this.rotation.nativeSeat(seat);
      preview.step(JSON.stringify({ [native]: choice.action }));
      return actionChoices(this.rules, preview, native).map(each => this.rotation.publicEvent(each.event));
    } finally {
      preview.free();
    }
  }

  declaring(seat: number): boolean {
    return Boolean(readView(this.env).riichi_stage[this.rotation.nativeSeat(seat)]);
  }

  checkpoint(): TableCheckpoint {
    return { env: this.env.fork(), hand: copiedHand(this.hand), at: this.at, scores: [...this.scores], dora: clone(this.dora), next: clone(this.next) };
  }

  restore(checkpoint: TableCheckpoint): void {
    this.env.free();
    this.env = checkpoint.env.fork();
    this.hand = copiedHand(checkpoint.hand);
    this.at = checkpoint.at;
    this.scores = [...checkpoint.scores];
    this.dora = clone(checkpoint.dora);
    this.next = clone(checkpoint.next);
  }

  /** Commit one step: `actions` names a rules action id for exactly the deciding seats. */
  play(actions: Readonly<Record<number, number>>): { events: Ev[]; over: boolean } {
    const deciding = this.deciding();
    const named = Object.keys(actions).map(Number).sort((a, b) => a - b);
    if (!sameJson(named, deciding)) throw new Error(`Seats ${deciding} decide this step; actions name ${named}.`);
    const native: Record<number, NativeAction> = {};
    for (const seat of named) {
      const choice = this.choices(seat).find(each => each.actionId === actions[seat]);
      if (choice === undefined) throw new Error(`Seat ${seat} cannot play rules action ${actions[seat]} now.`);
      native[this.rotation.nativeSeat(seat)] = choice.action;
    }
    const pendingKanDoras = readView(this.env).pending_kan_dora_count;
    this.env.step(JSON.stringify(native));
    let raw = logFrom(this.env, this.at);
    this.at += raw.length;
    if (!raw.length) throw new Error('A table decision produced no MJAI events.');
    this.hand.actions.push(native);
    for (const event of raw) {
      if (event.type === 'start_kyoku' || event.type === 'end_game') break;
      this.hand.events.push(event);
    }
    const ended = raw.some(event => event.type === 'hora' || event.type === 'ryukyoku');
    const result = ended ? this.settlement() : null;
    try {
      const start = raw.findIndex(event => event.type === 'start_kyoku');
      if (start >= 0) {
        // The core's own deal of the next hand is set aside: `deal` deals that hand from the caller's wall.
        this.next = clone(raw[start]);
        raw = raw.slice(0, start);
      }
      const events = this.wire(this.render(raw, result), pendingKanDoras);
      return { events: events.map(event => this.rotation.publicEvent(event)), over: this.over };
    } finally {
      result?.free();
    }
  }

  /** Deal the hand the match goes on to from `wall`, and return its `start_kyoku` and first draw. */
  deal(wall: readonly number[]): Ev[] {
    if (this.next === null) throw new Error('No hand waits for its wall.');
    const start = this.next;
    if (wall.length !== WALL_SIZE) throw new Error(`A wall must contain the complete ${WALL_SIZE}-tile inventory.`);
    const env = this.rules.newTable(gameMode(this.length), CORE_SEED);
    env.reset(start.oya, Uint8Array.from(physicalWall(wall, start.oya)), WINDS.indexOf(start.bakaze),
      Int32Array.from(start.scores), start.honba, start.kyotaku);
    this.env.free();
    this.env = env;
    this.at = env.log_len();
    this.next = null;
    this.hand = this.captureHand();
    return this.render(this.hand.events, null).map(event => this.rotation.publicEvent(event));
  }

  free(): void {
    this.env.free();
  }

  private captureHand(): Hand {
    const raw = logFrom(this.env, Math.max(0, this.env.log_len() - 2));
    if (raw.length !== 2 || raw[0].type !== 'start_kyoku' || raw[1].type !== 'tsumo') {
      throw new Error('Adopt a table immediately after its deal, then replay through play().');
    }
    const view = readView(this.env);
    const hands = view.hands.map(hand => [...hand]);
    const drawn = view.drawn_tile!;
    const own = hands[view.current_player];
    own.splice(own.indexOf(drawn), 1);
    const wall: number[] = [];
    for (const [start, count] of [[0, 4], [4, 4], [8, 4], [12, 1]]) {
      for (const offset of SEATS) {
        const seat = (raw[0].oya + offset) % PLAYERS;
        wall.push(...hands[seat].slice(start, start + count));
      }
    }
    wall.push(drawn, ...[...view.wall].reverse());
    if (!sameJson([...wall].sort((a, b) => a - b), Array.from({ length: WALL_SIZE }, (_, index) => index))) {
      throw new Error('A dealt table does not contain the full physical inventory.');
    }
    return { wall, start: clone(raw[0]), events: clone(raw), actions: [] };
  }

  private replayHand(length: GameLength): NativeTable {
    const start = this.hand.start;
    const result = this.rules.newTable(gameMode(length), CORE_SEED);
    try {
      result.reset(start.oya, Uint8Array.from(this.hand.wall), WINDS.indexOf(start.bakaze), Int32Array.from(start.scores), start.honba, start.kyotaku);
      for (const actions of this.hand.actions) result.step(JSON.stringify(actions));
      const replayed = logFrom(result, 0).filter(event => event.type !== 'start_game' && event.type !== 'end_game');
      if (!sameJson(replayed, this.hand.events)) {
        throw new Error(`The replay differs from the authoritative hand: ${JSON.stringify(replayed)} != ${JSON.stringify(this.hand.events)}.`);
      }
      return result;
    } catch (error) {
      result.free();
      throw error;
    }
  }

  private settlement(): NativeTable {
    const result = this.replayHand('single');
    try {
      if (!result.done()) throw new Error('The single-hand result replay did not end.');
      const scores = [...this.hand.start.scores] as number[];
      for (const event of this.hand.events) {
        if (event.type === 'reach_accepted') scores[event.actor] -= 1000;
        else if (event.type === 'hora' || event.type === 'ryukyoku') (event.deltas as number[]).forEach((delta, seat) => { scores[seat] += delta; });
      }
      const settled = readView(result);
      if (!sameJson(scores, settled.scores)) throw new Error("The result replay's payments do not equal the authoritative hand's score change.");
      const final = [...scores];
      const live = readView(this.env);
      if (this.over && this.length !== 'single') final[live.ranks.indexOf(1)] += 1000 * settled.riichi_sticks;
      if (!sameJson(final, live.scores)) throw new Error("The result replay's hand scores and leftover deposits disagree with the match.");
      return result;
    } catch (error) {
      result.free();
      throw error;
    }
  }

  private render(raw: readonly Ev[], result: NativeTable | null): Ev[] {
    const events: Ev[] = [];
    const settled = result === null ? null : readView(result);
    for (let event of raw) {
      const kind = event.type;
      if (kind === 'start_kyoku') {
        this.scores = [...event.scores];
        event = { ...event, tehais: (event.tehais as string[][]).map(byTileId) };
      } else if (kind === 'reach_accepted') {
        this.scores[event.actor] -= 1000;
        event = { ...event, scores: [...this.scores] };
      } else if (kind === 'hora') {
        event = this.win(event, result!, settled!);
        this.scores = [...event.scores];
      } else if (kind === 'ryukyoku') {
        event = this.draw(event, result!, settled!);
        this.scores = [...event.scores];
      } else if (kind === 'ankan') {
        const { pai: _pai, ...rest } = event;
        event = { ...rest, consumed: byTileId(event.consumed) } as Ev;
      } else if (kind === 'end_game') {
        const live = readView(this.env);
        event = { ...event, scores: live.scores, kyotaku: live.riichi_sticks };
      }
      events.push(event);
    }
    return events;
  }

  private win(event: Ev, _result: NativeTable, settled: NativeView): Ev {
    const seat: number = event.actor;
    const win = settled.win_results[String(seat)];
    const tsumo = seat === event.target;
    const won = tsumo ? settled.drawn_tile! : settled.last_discard![1];
    const hand = [...settled.hands[seat]];
    if (tsumo) hand.splice(hand.indexOf(won), 1);
    const melds = settled.melds[seat];
    const closed = !melds.some(meld => meld.opened);
    const fullHand = [...hand, won, ...melds.flatMap(meld => meld.tiles)];
    const counts = new Array<number>(34).fill(0);
    for (const tile of fullHand) counts[tile >> 2] += 1;
    const bonuses: Record<number, number> = {
      [TENHOU_DORA]: settled.dora_indicators.reduce((sum, marker) => sum + counts[dora(marker >> 2)], 0),
      [TENHOU_URA]: (event.ura_markers as string[]).reduce((sum, marker) => sum + counts[dora(tileType(tileId(marker)))], 0),
      [TENHOU_RED]: fullHand.filter(tile => tileKind(tile) >= 34).length,
    };
    if (!win.yakuman) {
      const stated = new Set(win.yaku.filter(entry => entry.tenhou_id in bonuses).map(entry => entry.tenhou_id));
      const counted = new Set(Object.keys(bonuses).map(Number).filter(index => bonuses[index]));
      if (stated.size !== counted.size || [...stated].some(index => !counted.has(index))) {
        throw new Error("The core's bonus yaku and the physical tile counts disagree.");
      }
    }
    const yaku = new Map<number, number>();
    for (const entry of win.yaku) {
      let index = entry.tenhou_id;
      if (entry.id === NATIVE_SEAT_WIND_YAKU) index += (((seat - this.hand.start.oya) % PLAYERS) + PLAYERS) % PLAYERS;
      else if (entry.id === NATIVE_ROUND_WIND_YAKU) index += WINDS.indexOf(this.hand.start.bakaze);
      let han: number;
      if (index in bonuses) han = bonuses[index];
      else if (TENHOU_ONE_HAN_CONTEXT.has(index)) han = 1;
      else if (index === TENHOU_DOUBLE_RIICHI) han = 2;
      else han = FAN[Number(closed)][index];
      yaku.set(index, (yaku.get(index) ?? 0) + han);
    }
    if (!win.yakuman && [...yaku.values()].reduce((sum, han) => sum + han, 0) !== win.han) {
      throw new Error(`The rendered yaku ${JSON.stringify([...yaku])} do not sum to the core's ${win.han} han.`);
    }
    // Only the first winner in claim order collects the hand's honba.
    const first = this.hand.events.find(play => play.type === 'hora')!.actor;
    const honba = seat === first ? this.hand.start.honba : 0;
    return {
      type: 'hora', actor: seat, target: event.target, pai: TILE_NAMES[tileKind(won)],
      tehai: handNames(hand), deltas: [...event.deltas], scores: [...settled.scores],
      ura_markers: [...event.ura_markers], fu: win.yakuman ? null : win.fu, han: win.yakuman ? null : win.han,
      yaku: [...yaku.keys()].sort((a, b) => a - b).map(index => [TENHOU_YAKU[index], win.yakuman ? null : yaku.get(index)!]),
      points: this.points(win, { honba, tsumo, dealer: seat === this.hand.start.oya }),
      pao: win.pao_payer ?? null,
    };
  }

  private points(win: NativeView['win_results'][string], context: { honba: number; tsumo: boolean; dealer: boolean }): string {
    const { honba, tsumo, dealer } = context;
    let value: string;
    let basic: number;
    if (tsumo) {
      const ko = win.tsumo_agari_ko - 100 * honba;
      const oya = win.tsumo_agari_oya - 100 * honba;
      value = dealer ? `${ko}点∀` : `${ko}-${oya}点`;
      basic = Math.floor((dealer ? ko : oya) / 2);
    } else {
      const ron = win.ron_agari - 100 * (PLAYERS - 1) * honba;
      value = `${ron}点`;
      basic = Math.floor(ron / (dealer ? 6 : 4));
    }
    if (win.yakuman) return `役満${value}`;
    if (basic >= 2000) return `${LIMITS[basic]}${value}`;
    return `${win.fu}符${win.han}飜${value}`;
  }

  private draw(event: Ev, result: NativeTable, settled: NativeView): Ev {
    const reason = REASONS[event.reason];
    if (reason === undefined) throw new Error(`Unknown draw reason ${JSON.stringify(event.reason)}.`);
    let shown: boolean[] = SEATS.map(() => false);
    const deltas = event.deltas as number[];
    if (reason === 'kyuushu') {
      const last = this.hand.actions[this.hand.actions.length - 1];
      const seat = Object.keys(last).map(Number).find(each => last[each].action_type === 'KyushuKyuhai')!;
      shown[seat] = true;
    } else if (reason === 'four_riichis') {
      shown = SEATS.map(() => true);
    } else if (reason === 'exhaustive' && deltas.some(delta => delta !== 0)) {
      shown = deltas.map(delta => delta > 0);
    } else if (reason === 'exhaustive' || reason === 'nagashi' || reason === 'three_rons') {
      shown = SEATS.map(seat => result.is_tenpai(seat));
      if (reason === 'three_rons') shown[settled.last_discard![0]] = false;
    }
    return {
      type: 'ryukyoku', reason, deltas: [...deltas], scores: [...settled.scores],
      tehais: settled.hands.map((hand, seat) => (shown[seat] ? handNames(hand) : null)),
    };
  }

  /** Tenhou/mahjax kan-indicator order, keeping every other event in place.
   *
   *  A prior open/added kan's indicator crosses a following kakan's rob window, or is dropped if robbed. Before a
   *  following ankan it precedes the declaration; that closed kan's own indicator still follows it. */
  private wire(events: readonly Ev[], pendingKanDoras: number): Ev[] {
    const ordered: Ev[] = [];
    let at = 0;
    while (at < events.length) {
      const event = events[at];
      if (event.type === 'ankan' && pendingKanDoras) {
        const previous = events.slice(at + 1, at + 1 + pendingKanDoras);
        if (previous.length !== pendingKanDoras || previous.some(each => each.type !== 'dora')) {
          throw new Error("A prior kan's pending indicators do not immediately follow the closed kan.");
        }
        ordered.push(...previous, event);
        at += pendingKanDoras + 1;
      } else {
        ordered.push(event);
        at += 1;
      }
    }
    const emitted: Ev[] = [];
    if (this.dora.length) {
      const robbed = ordered.some(event => event.type === 'hora' || (event.type === 'ryukyoku' && event.reason === 'three_rons'));
      if (!robbed) emitted.push(...this.dora);
      this.dora = [];
    }
    let kakan = false;
    for (const event of ordered) {
      const kind = event.type;
      if (kind === 'kakan') {
        kakan = true;
      } else if (kind === 'dora' && kakan) {
        this.dora.push(event);
        continue;
      } else if ((kind === 'tsumo' || kind === 'ryukyoku') && kakan) {
        emitted.push(...this.dora);
        this.dora = [];
        kakan = false;
      } else if (kind === 'hora' && kakan) {
        this.dora = [];
        kakan = false;
      }
      emitted.push(event);
    }
    return emitted;
  }
}

/** Advance the table and award its final deposits in first-dealer order (the riichi sticks left on the table go to
 *  the top seat). */
export function playTable(table: LiveTable, actions: Readonly<Record<number, number>>): { events: Ev[]; over: boolean } {
  const { events, over } = table.play(actions);
  if (over) {
    const end = events[events.length - 1];
    const native = table.rotation.nativeValues(end.scores as number[]);
    let top = 0;
    for (let seat = 1; seat < native.length; seat += 1) if (native[seat] > native[top]) top = seat;
    native[top] += 1000 * end.kyotaku;
    events[events.length - 1] = { ...end, scores: table.rotation.publicValues(native), kyotaku: 0 };
  }
  return { events, over };
}
