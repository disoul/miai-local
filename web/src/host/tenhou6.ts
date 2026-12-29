// Writing a game's complete MJAI events as tenhou.net/6 results and a tenhou.net/6 log.
// A port of the writing half of Miai Riichi Viewer's `riichi_runtime/game/tenhou6.py`.

import { WINDS, type Ev } from './tiles.ts';
import { PLAYERS, SEATS, recordRule } from './rules.ts';

/** Tenhou numbers winds and meld directions on four wire slots. */
const SLOTS = 4;
const TSUMOGIRI = 60;
/** A daiminkan's discard slot: it discards after its replacement draw. */
const KAN_PLACEHOLDER = 0;
export const WIN = '和了';

const NAMES = new Map<number, string>();
for (const suit of [1, 2, 3]) for (let number = 1; number <= 9; number += 1) NAMES.set(10 * suit + number, `${number}${'mps'[suit - 1]}`);
[...'ESWNPFC'].forEach((name, index) => NAMES.set(41 + index, name));
NAMES.set(51, '5mr');
NAMES.set(52, '5pr');
NAMES.set(53, '5sr');
const CODES = new Map<string, number>([...NAMES].map(([code, name]) => [name, code]));

const HEADS: Readonly<Record<string, string>> = {
  nagashi: '流し満貫', kyuushu: '九種九牌', four_winds: '四風連打', four_riichis: '四家立直',
  three_rons: '三家和了', four_kans: '四槓散了',
};
// A call's letter stands where the called tile lies in the meld, which says whom it came from
// (seats after the caller: 3 is the left seat, 2 across, 1 the right).
const SOURCE: Readonly<Record<string, Readonly<Record<number, number>>>> = { c: { 0: 3 }, p: { 0: 3, 1: 2, 2: 1 }, m: { 0: 3, 1: 2, 3: 1 } };
// Where a call's letter stands, by the seat the tile came from: the inverse of SOURCE.
const PLACE: Record<string, Record<number, number>> = {};
for (const [letter, places] of Object.entries(SOURCE)) {
  PLACE[letter] = {};
  for (const [place, source] of Object.entries(places)) PLACE[letter][source] = Number(place);
}

/** A tenhou.net/6 result entry or log value. */
export type ResultEntry = unknown[];
export interface TenhouLog {
  title?: string[];
  name: string[];
  rule: { disp: string; aka: number };
  log: unknown[][];
  [key: string]: unknown;
}

/** The scores a game ends on: the riichi sticks left on the table go to the top, ties to the seat nearer the first
 *  dealer (seat 0 of a log). */
export function finalScores(scores: readonly number[], kyotaku: number): number[] {
  const final = [...scores];
  let top = 0;
  for (let seat = 1; seat < scores.length; seat += 1) if (scores[seat] > scores[top]) top = seat;
  final[top] += 1000 * kyotaku;
  return final;
}

function code(name: string): number {
  const value = CODES.get(name);
  if (value === undefined) throw new Error(`Not a face-up tile: ${JSON.stringify(name)}.`);
  return value;
}

/** Where a tile stands among a meld's own tiles: in tile order, a red five (51, 52, 53) after its suit's plain five. */
function meldOrder(value: number): number {
  return value === 51 || value === 52 || value === 53 ? 10 * (value - 50) + 5.5 : value;
}

/** A meld's own tiles as Tenhou writes them (`p252552`, not `p255225`). */
function ownDigits(names: readonly string[]): string[] {
  return names.map(code).sort((a, b) => meldOrder(a) - meldOrder(b)).map(String);
}

/** `[deltas, [winner, from, pao, points, *yaku]]` of one complete `hora`. */
function winEntry(event: Ev): unknown[] {
  const winner: number = event.actor;
  const texts = (event.yaku as [string, number | null][]).map(([name, han]) => (han !== null ? `${name}(${han}飜)` : `${name}(役満)`));
  const pao = event.pao === null || event.pao === undefined ? winner : event.pao;
  return [[...event.deltas], [winner, event.target, pao, event.points, ...texts]];
}

/** The result entry of one complete `ryukyoku`, headed as Tenhou heads it. */
function drawEntry(event: Ev): unknown[] {
  const reason: string = event.reason;
  const deltas: number[] = [...event.deltas];
  if (reason === 'exhaustive') {
    const tenpai = (event.tehais as (string[] | null)[]).filter(hand => hand !== null).length;
    const head = tenpai === deltas.length ? '全員聴牌' : tenpai === 0 ? '全員不聴' : '流局';
    return [head, deltas];
  }
  if (reason === 'nagashi') return [HEADS[reason], deltas];
  if (deltas.some(delta => delta !== 0)) throw new Error(`An abortive draw (${reason}) moves points: ${JSON.stringify(deltas)}.`);
  return [HEADS[reason]];
}

/** The tenhou.net/6 result entry of every hand `events` finish, in the events' own seats.
 *
 *  `events` are complete MJAI events (the live table's, with each win's `yaku`, `points`, `pao` and each draw's
 *  `reason`, `deltas` and `tehais`), from `start_game` to anywhere: a hand counts once its `end_kyoku` is in them. */
export function handResults(events: readonly Ev[]): ResultEntry[] {
  const results: ResultEntry[] = [];
  let wins: unknown[] = [];
  let draw: unknown[] | null = null;
  for (const event of events) {
    const kind = event.type;
    if (kind === 'start_kyoku') {
      wins = [];
      draw = null;
    } else if (kind === 'hora') {
      wins.push(...winEntry(event));
    } else if (kind === 'ryukyoku') {
      draw = drawEntry(event);
    } else if (kind === 'end_kyoku') {
      if ((wins.length > 0) === (draw !== null)) throw new Error('A hand ends with exactly one of wins or a draw.');
      results.push(wins.length ? [WIN, ...wins] : draw!);
    }
  }
  return results;
}

/** One hand's tenhou.net/6 entry, written from its complete events in the log's seats. */
class HandWriter {
  private readonly first: number;
  private readonly head: unknown[];
  private uras: number[] = [];
  private readonly dealt: number[][];
  private readonly takes: unknown[][] = SEATS.map(() => []);
  private readonly moves: unknown[][] = SEATS.map(() => []);
  private readonly declared: boolean[] = SEATS.map(() => false);
  private readonly pons: Map<string, { place: number; parts: string[] }>[] = SEATS.map(() => new Map());

  constructor(start: Ev, first: number) {
    this.first = first;
    const rounds = WINDS.indexOf(start.bakaze) * SLOTS + start.kyoku - 1;
    if (this.seat(start.oya) !== rounds % SLOTS) throw new Error(`The dealer of ${start.bakaze}${start.kyoku} is not seat ${start.oya}.`);
    this.head = [[rounds, start.honba, start.kyotaku], this.ledger(start.scores), [code(start.dora_marker)]];
    this.dealt = this.seated((start.tehais as string[][]).map(hand => hand.map(code)));
  }

  seat(seat: number): number {
    return (((seat - this.first) % PLAYERS) + PLAYERS) % PLAYERS;
  }

  private seated<T>(values: readonly T[]): T[] {
    return SEATS.map(seat => values[(this.first + seat) % PLAYERS]);
  }

  private ledger(values: readonly number[]): number[] {
    return [...this.seated(values), ...new Array<number>(SLOTS - PLAYERS).fill(0)];
  }

  private call(event: Ev, letter: string): string {
    const actor = this.seat(event.actor);
    const source = this.seat(event.target);
    const place = PLACE[letter][(((source - actor) % SLOTS) + SLOTS) % SLOTS];
    if (place === undefined) throw new Error(`A ${event.type} by seat ${event.actor} on seat ${event.target}'s tile.`);
    const parts = ownDigits(event.consumed);
    parts.splice(place, 0, `${letter}${code(event.pai)}`);
    if (letter === 'p') this.pons[actor].set((event.pai as string).replace(/r$/, ''), { place, parts });
    return parts.join('');
  }

  write(event: Ev): void {
    const kind = event.type;
    const actor = 'actor' in event ? this.seat(event.actor) : -1;
    if (kind === 'tsumo') {
      this.takes[actor].push(code(event.pai));
    } else if (kind === 'reach') {
      this.declared[actor] = true;
    } else if (kind === 'dahai') {
      let move: number | string = event.tsumogiri ? TSUMOGIRI : code(event.pai);
      if (this.declared[actor]) {
        move = `r${move}`;
        this.declared[actor] = false;
      }
      this.moves[actor].push(move);
    } else if (kind === 'chi' || kind === 'pon' || kind === 'daiminkan') {
      this.takes[actor].push(this.call(event, { chi: 'c', pon: 'p', daiminkan: 'm' }[kind as 'chi' | 'pon' | 'daiminkan']));
      if (kind === 'daiminkan') this.moves[actor].push(KAN_PLACEHOLDER);
    } else if (kind === 'ankan') {
      const digits = ownDigits(event.consumed);
      const last = digits.pop()!;
      this.moves[actor].push(`${digits.join('')}a${last}`);
    } else if (kind === 'kakan') {
      // The added tile goes beside the called one, the letter turned from p to k.
      const key = (event.pai as string).replace(/r$/, '');
      const pon = this.pons[actor].get(key)!;
      this.pons[actor].delete(key);
      const parts = [...pon.parts];
      parts[pon.place] = `k${code(event.pai)}${parts[pon.place].slice(1)}`;
      this.moves[actor].push(parts.join(''));
    } else if (kind === 'dora') {
      (this.head[2] as number[]).push(code(event.dora_marker));
    } else if (kind === 'hora' && Array.isArray(event.ura_markers) && event.ura_markers.length) {
      this.uras = (event.ura_markers as string[]).map(code);
    }
  }

  /** Rotate a live table settlement into log seats. */
  seatedResult(result: ResultEntry): ResultEntry {
    if (result[0] === WIN) {
      const body: unknown[] = [];
      for (let at = 1; at < result.length; at += 2) {
        const deltas = result[at] as number[];
        const [winner, source, pao, ...texts] = result[at + 1] as [number, number, number, ...string[]];
        body.push(this.ledger(deltas), [this.seat(winner), this.seat(source), this.seat(pao), ...texts]);
      }
      return [WIN, ...body];
    }
    if (result.length > 1) return [result[0], this.ledger(result[1] as number[])];
    return result;
  }

  /** The hand's 17 fields, ending with the result in log seats. */
  entry(result: ResultEntry): unknown[] {
    const seats: unknown[] = SEATS.flatMap(seat => [this.dealt[seat], this.takes[seat], this.moves[seat]]);
    for (let slot = 0; slot < 3 * (SLOTS - PLAYERS); slot += 1) seats.push([]);
    return [...this.head, this.uras, ...seats, result];
  }
}

/** The first dealer of a game's events: the first hand's dealer less the hands dealt before it in the rotation. */
export function firstDealer(events: readonly Ev[]): number {
  const start = events.find(event => event.type === 'start_kyoku');
  if (start === undefined) throw new Error('A game plays at least one hand.');
  return (((start.oya - (start.kyoku - 1)) % PLAYERS) + PLAYERS) % PLAYERS;
}

/** A complete game's MJAI events (the live table's) as a tenhou.net/6 log.
 *
 *  Seat 0 of the log is the first dealer, as Tenhou seats a game: table seat `s` is log seat
 *  `(s - first dealer) % players`, and `names` (by table seat) follow their seats. */
export function tenhou6Log(events: readonly Ev[], names: readonly string[], east: boolean): TenhouLog {
  const results = handResults(events);
  if (!events.length || events[0].type !== 'start_game' || events[events.length - 1].type !== 'end_game') {
    throw new Error("A game's events run from start_game to end_game.");
  }
  const starts = events.filter(event => event.type === 'start_kyoku');
  if (!starts.length) throw new Error('A game plays at least one hand.');
  if (names.length !== PLAYERS) throw new Error('A game names each player.');
  const first = firstDealer(events);
  if (results.length !== starts.length) throw new Error(`${starts.length} hands start, ${results.length} end.`);
  const log: unknown[][] = [];
  let writer: HandWriter | null = null;
  for (const event of events.slice(1, -1)) {
    if (event.type === 'start_kyoku') {
      writer = new HandWriter(event, first);
    } else if (event.type === 'end_kyoku') {
      log.push(writer!.entry(writer!.seatedResult(results[log.length])));
      writer = null;
    } else {
      writer!.write(event);
    }
  }
  const labels = SEATS.map(seat => String(names[(first + seat) % PLAYERS]));
  return { name: [...labels, ...new Array<string>(SLOTS - PLAYERS).fill('')], rule: recordRule(east), log };
}
