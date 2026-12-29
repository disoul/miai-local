// Four-player Riichi table geometry, shared by records, MJAI and play.
// A port of the four-player half of Miai Riichi Viewer's `riichi_runtime/game/table_rules.py`.

export const PLAYERS = 4;
export const SEATS: readonly number[] = [0, 1, 2, 3];
export const WALL_SIZE = 136;
/** Where the first hand starts in the wall layout: the 52 dealt tiles lie above it. */
export const FIRST_HAND = WALL_SIZE - 13 * PLAYERS; // 84
export const REPLACEMENTS = 4;
export const DORA_INDEX = 9;
export const STARTING_POINTS = 25000;
export const ENCODING = 'riichi-4p-2612';

/** The physical identities of a full wall: four copies of each of the 34 tile types. */
export const IDENTITIES: readonly number[] = Array.from({ length: WALL_SIZE }, (_, identity) => identity);

/** How many of each of the 37 tile kinds a wall holds: three plain fives and one red in each suit. */
export function inventory(): number[] {
  const counts = new Array<number>(37).fill(0);
  for (let kind = 0; kind < 34; kind += 1) counts[kind] = 4;
  for (const [suit, five] of [4, 13, 22].entries()) {
    counts[five] -= 1;
    counts[34 + suit] = 1;
  }
  return counts;
}

/** A complete wall in kind order (each kind repeated by its count): what a shuffle permutes. */
export function sortedWall(): number[] {
  return inventory().flatMap((count, kind) => new Array<number>(count).fill(kind));
}

/** The dora an indicator of tile type `indicator` names. */
export function dora(indicator: number): number {
  if (indicator < 27) {
    const start = Math.floor(indicator / 9) * 9;
    return indicator + 1 < start + 9 ? indicator + 1 : start;
  }
  const [start, stop] = indicator < 31 ? [27, 31] : [31, 34];
  return indicator + 1 < stop ? indicator + 1 : start;
}

export type GameLength = 'single' | 'east' | 'south';

export function recordRule(east: boolean): { disp: string; aka: number } {
  return { disp: east ? '東喰赤' : '南喰赤', aka: 1 };
}
