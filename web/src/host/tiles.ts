// MJAI tile names and events against the shared 37 tile ids and rules action slots.
//
// A port of Miai Riichi Viewer's `riichi_runtime/game/mjai_tiles.py` and the Mahjax action
// table it uses (`riichi_runtime/mahjax/red_mahjong/action.py`, Apache-2.0).

/** An MJAI event or reaction: an open object with a `type`. */
export type Ev = { type: string; [key: string]: any };

export const TILE_NAMES: readonly string[] = [
  ...['m', 'p', 's'].flatMap(suit => Array.from({ length: 9 }, (_, n) => `${n + 1}${suit}`)),
  'E', 'S', 'W', 'N', 'P', 'F', 'C', '5mr', '5pr', '5sr',
];
export const NUM_TILES = TILE_NAMES.length; // 37
export const WINDS = 'ESWN';
export const RED_OF_TYPE: Readonly<Record<number, number>> = { 4: 34, 13: 35, 22: 36 };
export const TYPE_OF_RED: Readonly<Record<number, number>> = { 34: 4, 35: 13, 36: 22 };
export const KAN_BASE = NUM_TILES; // closed and added kans are actions 37..70, by tile type

export const Action = {
  TSUMOGIRI: 71,
  RIICHI: 72,
  TSUMO: 73,
  RON: 74,
  PON: 75,
  PON_RED: 76,
  OPEN_KAN: 77,
  CHI_L: 78,
  CHI_L_RED: 79,
  CHI_M: 80,
  CHI_M_RED: 81,
  CHI_R: 82,
  CHI_R_RED: 83,
  PASS: 84,
  KYUUSHU: 85,
  DUMMY: 86,
  NUM_ACTION: 87,
} as const;

/** A chi, a pon or their red variants: the calls a review reads a discard ahead of. */
export const AHEAD_CALLS: ReadonlySet<number> = new Set([
  Action.PON, Action.PON_RED, Action.CHI_L, Action.CHI_L_RED, Action.CHI_M, Action.CHI_M_RED, Action.CHI_R, Action.CHI_R_RED,
]);

const TILE_IDS: ReadonlyMap<string, number> = new Map(TILE_NAMES.map((name, tile) => [name, tile]));

export class MahjongInputError extends Error {
  readonly reason: string | undefined;
  constructor(message: string, reason?: string) {
    super(message);
    this.name = 'MahjongInputError';
    this.reason = reason;
  }
}

/** The id of a face-up MJAI tile; `?` and unknown names are errors. */
export function tileId(name: string): number {
  const tile = TILE_IDS.get(name);
  if (tile === undefined) throw new MahjongInputError(`Not a face-up MJAI tile: ${JSON.stringify(name)}.`);
  return tile;
}

export function tileType(tile: number): number {
  return TYPE_OF_RED[tile] ?? tile;
}

/** The closed or added kan of `tile`'s type; the seat's pon decides which. */
export function kanAction(tile: number): number {
  return KAN_BASE + tileType(tile);
}

/** The claim a `chi`, `pon` or `daiminkan` event commits. The red variants are the ones whose tiles from the hand
 *  include a red five; a red called tile is carried by the claim window, not by the action. */
export function callAction(kind: string, called: number, consumed: readonly number[]): number {
  const tiles = [called, ...consumed].map(tileType).sort((a, b) => a - b);
  if (kind === 'pon' || kind === 'daiminkan') {
    const count = kind === 'daiminkan' ? 4 : 3;
    if (tiles.length !== count || new Set(tiles).size !== 1) {
      throw new MahjongInputError('A repeated-tile meld must name exactly its actual tiles.');
    }
  } else if (kind === 'chi' && (tiles.length !== 3 || tiles[0] >= 27 || Math.floor(tiles[0] / 9) !== Math.floor(tiles[2] / 9)
      || tiles[1] !== tiles[0] + 1 || tiles[2] !== tiles[0] + 2)) {
    throw new MahjongInputError('A sequence meld must name exactly its three consecutive suited tiles.');
  }
  const red = consumed.some(tile => tile in TYPE_OF_RED);
  if (kind === 'daiminkan') return Action.OPEN_KAN;
  if (kind === 'pon') return red ? Action.PON_RED : Action.PON;
  if (kind !== 'chi' || consumed.length !== 2) throw new MahjongInputError(`Not a call: ${kind} with ${JSON.stringify(consumed)}.`);
  // Where the called tile stands in the run: lowest, middle or highest.
  const offset = tileType(called) - Math.min(...consumed.map(tileType));
  const position = ({ [-1]: 0, 1: 1, 2: 2 } as Record<number, number>)[offset];
  if (position === undefined) throw new MahjongInputError(`Tiles ${JSON.stringify(consumed)} do not make a run with ${called}.`);
  return Action.CHI_L + 2 * position + Number(red);
}

const sortedNames = (names: readonly string[]): string[] => [...names].sort();

/** Whether an option's event is the event the log played. */
export function sameEvent(option: Ev, event: Ev): boolean {
  if (option.type !== event.type || (option.actor ?? null) !== (event.actor ?? null)) return false;
  const kind = option.type;
  if (kind === 'dahai') return option.pai === event.pai && option.tsumogiri === event.tsumogiri;
  if (kind === 'chi' || kind === 'pon' || kind === 'daiminkan') {
    return option.pai === event.pai && option.target === event.target
      && sortedNames(option.consumed).join() === sortedNames(event.consumed).join();
  }
  if (kind === 'ankan') return sortedNames(option.consumed).join() === sortedNames(event.consumed).join();
  if (kind === 'kakan') return option.pai === event.pai;
  if (kind === 'hora') return option.target === event.target;
  return true;
}

export function byTileId(names: readonly string[]): string[] {
  return [...names].sort((a, b) => tileId(a) - tileId(b));
}

/** Match the table's reaction shape and closed-kan order. */
export function tableReaction(event: Ev): Ev {
  if (event.type === 'ankan') return { ...event, consumed: byTileId(event.consumed) };
  if (event.type === 'ryukyoku') return { type: 'ryukyoku', actor: event.actor };
  return event;
}

/** Translate the selected MJAI play into the rules vocabulary. */
export function rulesAction(event: Ev): number {
  const kind = event.type;
  if (kind === 'dahai') return event.tsumogiri ? Action.TSUMOGIRI : tileId(event.pai);
  if (kind === 'pon' || kind === 'chi' || kind === 'daiminkan') {
    return callAction(kind, tileId(event.pai), (event.consumed as string[]).map(tileId));
  }
  if (kind === 'ankan' || kind === 'kakan') return kanAction(tileId(kind === 'ankan' ? event.consumed[0] : event.pai));
  if (kind === 'hora') return event.target === event.actor ? Action.TSUMO : Action.RON;
  const direct: Record<string, number> = { reach: Action.RIICHI, kita: Action.NUM_ACTION, none: Action.PASS, ryukyoku: Action.KYUUSHU };
  if (!(kind in direct)) throw new MahjongInputError(`Not a play: ${JSON.stringify(event)}.`);
  return direct[kind];
}

/** Structural equality of two JSON values, whatever the order of an object's keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((value, index) => sameJson(value, other[index]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left).filter(key => left[key] !== undefined);
  if (keys.length !== Object.keys(right).filter(key => right[key] !== undefined).length) return false;
  return keys.every(key => sameJson(left[key], right[key]));
}

export function clone<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;
}
