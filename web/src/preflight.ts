// The check before the network goes away: is everything the app needs really on this device?
//
// A flight is a bad place to find out that a model was never saved or that the browser kept nothing. Each step
// here does the real thing rather than read a flag: the service worker counts the files it holds, both models are
// loaded and asked for a move, and the storage is written to and read back.

import { appleMobile } from './engine/pool';
import { localweb, standalone } from './host/install';
import { offlineStatus, packaged } from './offline';

export type CheckKey = 'window' | 'files' | 'engine' | 'storage' | 'persistence';

export interface CheckResult {
  key: CheckKey;
  /** `pass`, `fail` (the app would not work offline), or `warn` (it works, with a risk worth knowing). */
  state: 'pass' | 'fail' | 'warn';
  /** What was measured, for the row's value: counts, milliseconds, megabytes. */
  figures: Record<string, number | string>;
}

const HAND = ['1m', '2m', '3m', '4m', '5mr', '6m', '7m', '8m', '9m', '1p', '2p', '3p', 'E'];
const UNSEEN = HAND.map(() => '?');

/** One model, loaded as a table loads it and asked for the first move of a hand; the time the move took. */
async function firstMove(model: '4' | '4H', bot: string): Promise<number> {
  const session = localweb.engine.openSession({ model, seat: 0, east: false, bot });
  try {
    await session.feed([{ type: 'start_game', names: ['a', 'b', 'c', 'd'], id: 0 }]);
    const began = performance.now();
    const answer = await session.feed([
      {
        type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, kyotaku: 0, oya: 0, dora_marker: '5s',
        scores: [25000, 25000, 25000, 25000], tehais: [HAND, UNSEEN, UNSEEN, UNSEEN],
      },
      { type: 'tsumo', actor: 0, pai: 'S' },
    ]);
    if (!answer.acted || answer.reply === null) throw new Error('The engine made no move.');
    return performance.now() - began;
  } finally {
    session.close();
  }
}

/** Run every check in order, reporting each as it finishes. */
export async function runPreflight(report: (result: CheckResult) => void): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const done = (key: CheckKey, state: CheckResult['state'], figures: CheckResult['figures'] = {}) => {
    const result = { key, state, figures };
    results.push(result);
    report(result);
  };

  // On an iPhone or iPad the Home Screen app keeps its own files and data, apart from Safari's: a check run in a
  // Safari tab says nothing of the app on the Home Screen, and a tab's data is cleared after a week unused.
  if (!packaged()) done('window', appleMobile() && !standalone() ? 'fail' : 'pass', { standalone: String(standalone()) });

  if (packaged()) {
    done('files', 'pass', { packaged: 'yes' });
  } else {
    const status = await offlineStatus().catch(() => null);
    if (status === null) done('files', 'fail', { kept: 0, total: 0 });
    else done('files', status.kept === status.total ? 'pass' : 'fail', { kept: status.kept, total: status.total });
  }

  try {
    const standard = await firstMove('4', 'C');
    const human = await firstMove('4H', 'H');
    done('engine', 'pass', { ms: Math.round(Math.max(standard, human)) });
  } catch (error) {
    done('engine', 'fail', { error: error instanceof Error ? error.message : String(error) });
  }

  try {
    const stamp = Date.now();
    await localweb.store.setValue('preflight', stamp);
    const read = await localweb.store.getValue<number>('preflight');
    const games = (await (await localweb.hostReady).counts()).games;
    done('storage', read === stamp ? 'pass' : 'fail', { games });
  } catch (error) {
    done('storage', 'fail', { error: error instanceof Error ? error.message : String(error) });
  }

  if (!packaged()) {
    // Storage the browser has promised not to clear on its own. Without the promise the app still works; the
    // browser may clear it when the device runs short of space.
    let persisted = false;
    let megabytes = 0;
    try {
      persisted = await navigator.storage?.persisted?.() ?? false;
      if (!persisted) persisted = await navigator.storage?.persist?.() ?? false;
      megabytes = Math.round(((await navigator.storage?.estimate?.())?.usage ?? 0) / 2 ** 20);
    } catch {
      // a browser without the Storage API: nothing is promised
    }
    done('persistence', persisted ? 'pass' : 'warn', { megabytes });
  }
  return results;
}
