// One tile, wall and action boundary for the RiichiEnv rules core.
//
// Our action ids describe tile kinds (including three red fives). RiichiEnv's actions name
// physical copies. Equivalent copies share one choice here, while discarding the drawn copy
// remains distinct from discarding a held copy.
//
// A port of Miai Riichi Viewer's `riichi_runtime/game/riichienv_adapter.py`.

import { Action, TILE_NAMES, byTileId, callAction, kanAction, sameJson, type Ev } from './tiles.ts';
import { DORA_INDEX, FIRST_HAND, PLAYERS, REPLACEMENTS, SEATS, WALL_SIZE, IDENTITIES, inventory, type GameLength } from './rules.ts';

/** A rules-core action, as it crosses the WebAssembly boundary. */
export interface NativeAction {
  action_type: 'Discard' | 'Chi' | 'Pon' | 'Daiminkan' | 'Ron' | 'Riichi' | 'Tsumo' | 'Pass' | 'Ankan' | 'Kakan' | 'KyushuKyuhai' | 'Kita';
  tile: number | null;
  consume_tiles: number[];
  actor: number | null;
  target?: number | null;
}

export interface NativeMeld {
  meld_type: string;
  tiles: number[];
  opened: boolean;
  from_who: number;
  called_tile: number | null;
}

export interface NativeWin {
  yakuman: boolean;
  han: number;
  fu: number;
  ron_agari: number;
  tsumo_agari_oya: number;
  tsumo_agari_ko: number;
  pao_payer: number | null;
  yaku: { id: number; tenhou_id: number }[];
}

/** What `Table.view()` answers. */
export interface NativeView {
  done: boolean;
  game_mode: number;
  current_player: number;
  active_players: number[];
  hands: number[][];
  melds: NativeMeld[][];
  wall: number[];
  dora_indicators: number[];
  pending_kan_dora_count: number;
  drawn_tile: number | null;
  last_discard: [number, number] | null;
  scores: number[];
  ranks: number[];
  riichi_sticks: number;
  riichi_stage: boolean[];
  riichi_declared: boolean[];
  oya: number;
  honba: number;
  round_wind: number;
  win_results: Record<string, NativeWin>;
}

/** The rules core's table (rules/src/lib.rs). */
export interface NativeTable {
  reset(oya: number, wall: Uint8Array, round_wind: number, scores: Int32Array, honba: number, kyotaku: number): void;
  fork(): NativeTable;
  legal_actions(seat: number): string;
  step(actions: string): void;
  log_len(): number;
  log_from(at: number): string;
  done(): boolean;
  is_tenpai(seat: number): boolean;
  view(): string;
  free(): void;
}

/** The loaded rules module. */
export interface RulesModule {
  newTable(gameMode: number, seed: number): NativeTable;
  actionMjai(action: string): string;
}

const MODES: Readonly<Record<GameLength, number>> = { single: 0, east: 1, south: 2 };

export function gameMode(length: GameLength): number {
  if (!(length in MODES)) throw new Error(`Unknown game length ${JSON.stringify(length)}.`);
  return MODES[length];
}

export function readView(table: NativeTable): NativeView {
  return JSON.parse(table.view()) as NativeView;
}

export function legalActions(table: NativeTable, seat: number): NativeAction[] {
  return JSON.parse(table.legal_actions(seat)) as NativeAction[];
}

const RED_IDENTITIES: Readonly<Record<number, number>> = { 16: 34, 52: 35, 88: 36 };
const DIRECT_ACTIONS: Readonly<Record<string, number>> = {
  Riichi: Action.RIICHI, Tsumo: Action.TSUMO, Ron: Action.RON, Pass: Action.PASS, KyushuKyuhai: Action.KYUUSHU,
};
const CALLS: Readonly<Record<string, string>> = { Chi: 'chi', Pon: 'pon', Daiminkan: 'daiminkan' };

/** The fresh game's first dealer is native seat zero, with East 1 unchanged. */
export class SeatRotation {
  readonly firstDealer: number;

  constructor(firstDealer: number) {
    if (!SEATS.includes(firstDealer)) throw new Error(`Not a first dealer: ${firstDealer}.`);
    this.firstDealer = firstDealer;
  }

  nativeSeat = (seat: number): number => (((seat - this.firstDealer) % PLAYERS) + PLAYERS) % PLAYERS;

  publicSeat = (seat: number): number => (seat + this.firstDealer) % PLAYERS;

  nativeValues = <T>(values: readonly T[]): T[] => {
    if (values.length !== PLAYERS) throw new Error('A seat array must have one entry per player.');
    return SEATS.map(seat => values[this.publicSeat(seat)]);
  };

  publicValues = <T>(values: readonly T[]): T[] => {
    if (values.length !== PLAYERS) throw new Error('A seat array must have one entry per player.');
    return SEATS.map(seat => values[this.nativeSeat(seat)]);
  };

  nativeEvent(event: Ev): Ev {
    return SeatRotation.rotated(event, this.nativeSeat, this.nativeValues);
  }

  publicEvent(event: Ev): Ev {
    return SeatRotation.rotated(event, this.publicSeat, this.publicValues);
  }

  private static rotated(source: Ev, seat: (seat: number) => number, values: <T>(values: readonly T[]) => T[]): Ev {
    const event: Ev = { ...source };
    for (const field of ['actor', 'target', 'oya', 'id', 'pao']) {
      if (field in event && event[field] !== null && event[field] !== undefined) event[field] = seat(event[field]);
    }
    for (const field of ['scores', 'deltas', 'tehais', 'names']) {
      if (field in event) event[field] = values(event[field]);
    }
    return event;
  }
}

/** One of the core's 136 physical identities as our 37 tile kinds. */
export function tileKind(identity: number): number {
  if (!Number.isInteger(identity) || identity < 0 || identity >= 136) throw new Error(`Not a physical Riichi tile: ${identity}.`);
  return RED_IDENTITIES[identity] ?? identity >> 2;
}

/** Internal slots cached as dora and ura by reset, before any front removals. */
export function indicatorSlots(): number[] {
  return Array.from({ length: DORA_INDEX + 1 }, (_, index) => REPLACEMENTS + index);
}

/** Our source index at each position of the core's internal wall.
 *
 *  Live draws pop from the end; replacement draws remove index zero. `reset(wall)` consumes the reverse of this
 *  internal order. */
export function wallIndices(dealer: number): number[] {
  if (!SEATS.includes(dealer)) throw new Error(`Not a dealer seat: ${dealer}.`);
  const indices = Array.from({ length: WALL_SIZE }, (_, index) => index);
  // The core pre-extracts indicators after its replacement area. Mahjax puts them at 9..0, followed by the
  // replacements at 10 and up.
  const markers = indicatorSlots();
  const stop = markers[markers.length - 1] + 1;
  for (let index = 0; index < markers[0]; index += 1) indices[index] = DORA_INDEX + 1 + index;
  for (let index = markers[0]; index < stop; index += 1) indices[index] = DORA_INDEX - (index - markers[0]);
  const dealt = SEATS.map(seat => Array.from({ length: 13 }, (_, index) => FIRST_HAND + 13 * seat + index));
  let at = WALL_SIZE - 1;
  for (const count of [4, 4, 4, 1]) {
    for (const offset of SEATS) {
      const seat = (dealer + offset) % PLAYERS;
      for (let taken = 0; taken < count; taken += 1) {
        indices[at] = dealt[seat].shift()!;
        at -= 1;
      }
    }
  }
  return indices;
}

/** A full wall in our layout and 37-kind ids, as the core's reset input.
 *
 *  Deals occupy the high end in seat order. Live draws descend from immediately below them, replacements ascend
 *  from 10, dora/ura from 9/8. */
export function physicalWall(wall: readonly number[], dealer: number): number[] {
  if (wall.length !== WALL_SIZE) throw new Error('A wall needs a complete 136-tile inventory.');
  const counts = new Array<number>(37).fill(0);
  for (const kind of wall) counts[kind] += 1;
  if (!sameJson(counts, inventory())) throw new Error(`A wall must contain the complete ${WALL_SIZE}-tile inventory.`);
  const copies: number[][] = Array.from({ length: 37 }, () => []);
  for (const identity of IDENTITIES) copies[tileKind(identity)].push(identity);
  const internal = wallIndices(dealer).map(index => copies[wall[index]].pop()!);
  return internal.reverse();
}

/** A native choice as the app's MJAI reaction, with public context filled in. */
export function actionEvent(rules: RulesModule, view: NativeView, seat: number, action: NativeAction): Ev {
  const event = JSON.parse(rules.actionMjai(JSON.stringify(action))) as Ev;
  const kind = event.type;
  if (kind === 'none') return { type: 'none' };
  event.actor = seat;
  if (kind === 'dahai') {
    event.tsumogiri = action.tile === view.drawn_tile;
  } else if (kind === 'hora') {
    const tsumo = action.action_type === 'Tsumo';
    event.target = tsumo ? seat : view.last_discard![0];
    event.pai = TILE_NAMES[tileKind(tsumo ? view.drawn_tile! : view.last_discard![1])];
  } else if (kind === 'chi' || kind === 'pon' || kind === 'daiminkan') {
    event.target = view.last_discard![0];
  } else if (kind === 'ankan') {
    delete event.pai;
    event.consumed = byTileId(event.consumed);
  } else if (kind === 'ryukyoku') {
    return { type: 'ryukyoku', actor: seat };
  }
  return event;
}

/** A complete native legal action as a rules action id. */
export function actionId(action: NativeAction, drawnTile: number | null): number {
  const kind = action.action_type;
  if (kind in DIRECT_ACTIONS) return DIRECT_ACTIONS[kind];
  if (kind === 'Kita' && action.tile !== null) return Action.NUM_ACTION;
  if (kind === 'Discard') return action.tile === drawnTile ? Action.TSUMOGIRI : tileKind(action.tile!);
  if (kind === 'Ankan' || kind === 'Kakan') return kanAction(tileKind(action.tile!));
  if (kind in CALLS) return callAction(CALLS[kind], tileKind(action.tile!), action.consume_tiles.map(tileKind));
  throw new Error(`Expected a four-player rules action: ${JSON.stringify(action)}.`);
}

export interface ActionChoice {
  actionId: number;
  action: NativeAction;
  event: Ev;
}

/** One native representative per legal rules id, in rules-id order. */
export function actionChoices(rules: RulesModule, table: NativeTable, seat: number, view: NativeView = readView(table)): ActionChoice[] {
  const choices = new Map<number, ActionChoice>();
  for (const action of legalActions(table, seat)) {
    const index = actionId(action, view.drawn_tile);
    const event = actionEvent(rules, view, seat, action);
    const held = choices.get(index);
    if (held !== undefined) {
      if (!sameJson(held.event, event)) {
        throw new Error(`Native actions for rules id ${index} disagree: ${JSON.stringify(held.event)}, ${JSON.stringify(event)}.`);
      }
    } else {
      choices.set(index, { actionId: index, action, event });
    }
  }
  return [...choices.values()].sort((a, b) => a.actionId - b.actionId);
}
