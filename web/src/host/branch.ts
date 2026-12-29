// A kept game played on from a point inside one of its hands.
//
// The viewer's server rebuilds such a hand from what a record shows and a belief about what it never shows. A game
// played in this app is kept with more than a record: the wall of every hand and the rules actions of every step.
// So the hand is simply dealt again from its own wall and its own steps are played again up to the point, on the
// same rules core. Both of the viewer's beliefs ("recorded-draws", "recorded-wall") are this one real wall here.
//
// The counterpart of Miai Riichi Viewer's `riichi_runtime/game/branch.py` and `miai/riichi/frames.py`.

import type { RulesModule } from './adapter.ts';
import { LiveTable } from './liveTable.ts';
import type { GameRecord } from './storage.ts';
import { PlayerError } from './tableSession.ts';
import { WINDS, sameJson, type Ev } from './tiles.ts';

const BOUNDARIES: ReadonlySet<string> = new Set(['start_kyoku', 'hora', 'ryukyoku', 'end_kyoku']);

export interface BranchPoint {
  /** The table, standing at the end of the step that holds the point. The caller frees it. */
  table: LiveTable;
  /** The game's opening and the hand's events up to there. */
  history: Ev[];
  /** The hand's wall, and what it was dealt at. */
  wall: number[];
  scores: number[];
  round: number;
  honba: number;
  kyotaku: number;
  /** The hand's steps before the point, in the log's seats. */
  prefix: Record<number, number>[];
}

function unavailable(message: string): PlayerError {
  return new PlayerError('branch_unavailable', message);
}

/** The game at the end of the table step that holds review point `at` (`at` of the game's events have happened).
 *  `names` are the names its opening carries. */
export function branchPoint(rules: RulesModule, game: GameRecord, at: number, names: readonly string[]): BranchPoint {
  const { events, replay } = game;
  if (replay === undefined) throw unavailable('This game was kept without its walls: it cannot be played on.');
  if (!Number.isInteger(at) || at <= 1 || at > events.length || events[0]?.type !== 'start_game') {
    throw unavailable('The frame must lie inside a recorded hand.');
  }
  let first = -1;
  for (let index = at - 1; index > 0; index -= 1) {
    if (BOUNDARIES.has(events[index].type)) {
      first = index;
      break;
    }
  }
  if (first < 0 || events[first].type !== 'start_kyoku') throw unavailable('The frame must lie inside an unfinished hand.');
  const hand = replay.hands[events.slice(0, first).filter(event => event.type === 'start_kyoku').length];
  if (hand === undefined) throw unavailable('The game has no wall for this hand.');
  const start = events[first];
  const round = 4 * WINDS.indexOf(start.bakaze) + start.kyoku - 1;
  const table = LiveTable.fromWall(rules, hand.wall, { scores: start.scores, length: 'single', round, honba: start.honba, kyotaku: start.kyotaku });
  try {
    const history = table.opening(names);
    const prefix: Record<number, number>[] = [];
    // The point inside the hand: that many of its events have happened, its start_kyoku the first.
    const point = at - first;
    for (const actions of hand.steps) {
      if (history.length - 1 >= point) break;
      const played = table.play(actions);
      history.push(...played.events);
      prefix.push(actions);
      if (played.over) throw unavailable('The frame must lie inside an unfinished hand.');
    }
    if (history.length - 1 < point) throw unavailable('The game stops before this frame.');
    if (!sameJson(history.slice(1), events.slice(first, first + history.length - 1))) {
      throw unavailable('The game cannot be played again from its walls.');
    }
    return { table, history, wall: hand.wall, scores: start.scores, round, honba: start.honba, kyotaku: start.kyotaku, prefix };
  } catch (error) {
    table.free();
    if (error instanceof PlayerError) throw error;
    throw unavailable(error instanceof Error ? error.message : String(error));
  }
}
