// Positions a player keeps from the reviews: a frame of a reviewed game, put in a folder under a name, to come back
// to and be asked again what to play there.
//
// A position names its game, the seat and mode it was reviewed from, and the step of that review it stands at; the
// review itself is made again from the game whenever it is no longer kept. What the list shows of it (the round and
// the hand held) is kept with it, so a list is drawn without reading any review. Folders and positions together are
// one small value in the store.

export interface Folder {
  id: string;
  name: string;
  created: number;
}

/** What a list shows of a position without opening it: its round, and the tiles its seat holds. */
export interface PositionShown {
  bakaze: string;
  kyoku: number;
  honba: number;
  hand: string[];
  drawn: string | null;
}

export interface Position {
  id: string;
  folder: string;
  name: string;
  created: number;
  game: string;
  seat: number;
  mode: string;
  /** The review it was kept from, as last asked for: a later model release makes the same review under another id. */
  review: string;
  /** The step of the review's replay it stands at. */
  step: number;
  shown: PositionShown;
}

export interface Favorites {
  folders: Folder[];
  positions: Position[];
}

export const FAVORITES_KEY = 'favorites';

/** The name a position gets when its player gives none: the number after the largest that names one in its folder. */
export function nextName(positions: readonly Position[], folder: string): string {
  let largest = 0;
  for (const position of positions) {
    if (position.folder === folder && /^\d{1,9}$/.test(position.name)) largest = Math.max(largest, Number(position.name));
  }
  return String(largest + 1);
}
